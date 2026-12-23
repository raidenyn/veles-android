// Generated from modules/rule-engine/api/lib/git-layout.mts by scripts/build.mts. Do not edit.
// The git layout read from disk, never by running git, because a handler may not spawn a process:
// the checkout holding a directory, the Git-common directory its worktrees share and the checkouts to
// search for a change's receipts. Every file is opened non-blocking and checked to be a regular file,
// so a FIFO at a git metadata path can neither hold the hook nor read as empty.
import { closeSync, constants, fstatSync, openSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const LAYOUT_LIMIT = 65536; // bytes read from one git metadata file; git writes far less
const WORKTREE_LIMIT = 32; // linked worktrees visited, in `gitdir` file-name order

/** Unreadable state: a receipt or git link the predicate could not read. The caller fails open. */
export class StopError extends Error {
  name = 'StopError';
}

export const failure = (path, cause) =>
  new StopError(`cannot read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`);
export const absent = (error) => {
  const code = error.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

// A git metadata file's text: the repository config, a `commondir` or a worktree's `gitdir` link.
// Opened non-blocking and checked with fstat, so a FIFO at the path neither holds the event loop nor
// reads as empty; that is unreadable state. One byte past the limit is read, so a file over it is
// unreadable state rather than a truncated layout that could drop a `bare` assignment or a link. An
// absent file is absent, so each caller can fall back.
export function readLayout(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (absent(error)) return { kind: 'absent' };
    throw failure(path, error);
  }
  let size = 0;
  try {
    const buffer = Buffer.allocUnsafe(LAYOUT_LIMIT + 1);
    if (!fstatSync(fd).isFile()) throw new StopError(`cannot read ${path}: not a regular file`);
    for (;;) {
      const read = readSync(fd, buffer, size, LAYOUT_LIMIT + 1 - size, null);
      if (read === 0) break;
      size += read;
      if (size > LAYOUT_LIMIT) throw new StopError(`cannot read ${path}: larger than ${LAYOUT_LIMIT} bytes`);
    }
    return { kind: 'text', text: buffer.toString('utf8', 0, size) };
  } catch (error) {
    throw error instanceof StopError ? error : failure(path, error);
  } finally {
    try {
      closeSync(fd);
    } catch {}
  }
}

// Whether `bare` is true in the repository config's exact `[core]` section. Only the one value is
// skimmed: true, yes, on or 1, or the key with no value at all. `[core "subsection"]` is a different
// key, and git keeps the last assignment of a scalar setting, so the last `bare` in `[core]` wins. An
// absent config counts as not bare, which can only add a main tree that the root list then skips if
// it is not a directory.
function coreBare(path) {
  const file = readLayout(path);
  if (file.kind === 'absent') return false;
  let core = false;
  let bare = null;
  for (const line of file.text.split('\n')) {
    const stripped = line.trim();
    if (stripped.startsWith('[') && stripped.includes(']')) {
      core = /^"?core"?$/.test(stripped.slice(1, stripped.indexOf(']')).trim().toLowerCase());
      continue;
    }
    if (!core) continue;
    const equals = stripped.indexOf('=');
    const key = (equals === -1 ? stripped : stripped.slice(0, equals)).trim().toLowerCase();
    if (key !== 'bare') continue;
    if (equals === -1) {
      bare = true;
      continue;
    }
    const value = stripped
      .slice(equals + 1)
      .split(/[#;]/)[0]
      .trim()
      .replace(/^"|"$/g, '')
      .toLowerCase();
    bare = value === 'true' || value === 'yes' || value === 'on' || value === '1';
  }
  return bare ?? false;
}

// The common directory a checkout's `.git` points at: the directory itself for a main checkout, the
// `gitdir` target for a linked worktree or a submodule. Both links are resolved against the checkout
// that holds them, which the caller has already canonicalised, because `worktree.useRelativePaths`
// writes them relative to that directory. A layout that cannot be read gives null, so the checkout is
// searched alone: a missing root can only leave a reminder unblocked, never block on a wrong tree.
function commonDir(repoRoot) {
  const dotGit = join(repoRoot, '.git');
  let info;
  try {
    info = statSync(dotGit);
  } catch {
    return null;
  }
  if (info.isDirectory()) return dotGit;
  const file = readLayout(dotGit);
  if (file.kind === 'absent') return null;
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(file.text);
  if (match === null || match[1] === '') return null;
  const gitdir = resolve(repoRoot, match[1]);
  const common = readLayout(join(gitdir, 'commondir'));
  if (common.kind === 'absent') return gitdir; // a submodule has no commondir: its gitdir is the common directory
  const target = common.text.trim();
  return target === '' ? gitdir : resolve(gitdir, target);
}

// The checkout that holds `repoRoot`: the directory itself when it has a `.git` directory or regular
// file, otherwise its nearest ancestor that does. Anything else at `.git` (a FIFO, socket or device)
// is skipped and the walk continues, so a stray path cannot shadow the enclosing checkout. Claude
// Code keeps a nested `CLAUDE_PROJECT_DIR` as given, so an agent's project can be a subdirectory of
// the repository; the session and the predicate still need the actual checkout.
export function checkoutRoot(repoRoot) {
  let dir;
  try {
    dir = realpathSync(repoRoot);
  } catch {
    return null;
  }
  for (;;) {
    let info = null;
    try {
      info = statSync(join(dir, '.git'));
    } catch {}
    if (info !== null && (info.isDirectory() || info.isFile())) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The Git-common directory of a checkout, read from the filesystem alone: the directory every
 * worktree of its repository shares. A main checkout answers its `.git`; a linked worktree resolves
 * `gitdir:` and then the `commondir` link; a submodule answers its own gitdir. `repoRoot` may be a
 * subdirectory of the checkout: the nearest ancestor with a `.git` link names it. Null when no
 * checkout is found, so a caller can fall back. Exported for the session path, which must not run a
 * process either.
 */
export function commonGitDir(repoRoot) {
  const root = checkoutRoot(repoRoot);
  return root === null ? null : commonDir(root);
}

// The main working tree that shares `common`: the parent of a non-bare repository's `.git` directory.
// A bare repository's common directory is the repository itself, and a submodule's `.git/modules/x`
// has no main tree of its own.
function mainWorkingTree(common) {
  const normalised = resolve(common);
  if (basename(normalised) !== '.git') return null;
  if (coreBare(join(normalised, 'config'))) return null;
  return dirname(normalised);
}

// The linked worktrees of `common`, in `gitdir` file-name order, at most 32. Git writes the path of a
// worktree's `.git` file to `<common>/worktrees/<name>/gitdir`, relative to that directory when the
// repository uses relative worktrees; the checkout is the directory that holds it. An entry that is
// not a directory, or has no readable non-empty link, is not a worktree and does not count against the
// limit, so thirty-two stray entries cannot hide the only linked checkout.
function linkedWorktrees(common) {
  const directory = join(common, 'worktrees');
  let names;
  try {
    names = readdirSync(directory);
  } catch (error) {
    if (absent(error)) return [];
    throw failure(directory, error);
  }
  names.sort();
  const roots = [];
  for (const name of names) {
    const entry = join(directory, name);
    try {
      if (!statSync(entry).isDirectory()) continue;
    } catch {
      continue;
    }
    const link = readLayout(join(entry, 'gitdir'));
    if (link.kind === 'absent') continue;
    const target = link.text.trim();
    if (target === '') continue;
    roots.push(dirname(resolve(entry, target)));
    if (roots.length === WORKTREE_LIMIT) break;
  }
  return roots;
}

/**
 * The checkouts to search for a change's receipts, in visit order: the event's checkout, then its
 * repository's main working tree when it has one, then the linked worktrees in `gitdir` file-name
 * order. The event's root may be a subdirectory of the checkout, so the nearest ancestor with a `.git`
 * link is searched instead. It is canonicalised before its git layout is read, so a checkout reached
 * through a symlink resolves relative links from the real directory that holds them. Candidates are
 * returned as real paths, skipping one that is not an existing directory, with one real path visited
 * once however many names reach it.
 */
export function changeRoots(repoRoot) {
  let root;
  try {
    root = checkoutRoot(repoRoot) ?? realpathSync(repoRoot);
  } catch {
    return [];
  }
  const candidates = [root];
  const common = commonDir(root);
  if (common !== null) {
    const main = mainWorkingTree(common);
    if (main !== null) candidates.push(main);
    candidates.push(...linkedWorktrees(common));
  }
  const roots = [];
  const seen = new Set();
  for (const candidate of candidates) {
    if (candidate === '') continue;
    let real;
    try {
      real = realpathSync(candidate);
      if (!statSync(real).isDirectory()) continue;
    } catch {
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    roots.push(real);
  }
  return roots;
}
