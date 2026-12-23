// Generated from modules/execution/src/conductor-guards/lib/run-mark.mts by scripts/build.mts. Do not edit.
// The conductor run mark (spec "Conductor phase stop", design D1, D2): the phase and hand-off a
// `task-run` thread records at `<git dir>/agent-harness/conductor-run.json`, where the git dir is the
// event checkout's own `.git` directory or the `gitdir:` target of its `.git` file. Only that one
// checkout is read: the mark belongs to exactly one worktree, so a session in a sibling worktree is
// never held by it. The layout and the mark are read from disk, never by running git, because the
// handler may not spawn a process. An absent mark is no mark; anything damaged or invalid is a
// `StopError`, which the turn end treats as a handler failure and fails open.
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { checkoutRoot, readLayout, StopError } from './git-layout.mjs';

export const RUN_MARK = ['agent-harness', 'conductor-run.json'];
export const RUN_OWNER = ['agent-harness', 'conductor-run.owner.json'];
const MARK_LIMIT = 65536; // bytes read from the mark or owner record; JSON of this contract is far smaller
const GITDIR = /^gitdir:\s*(.+?)\s*$/m;
const HANDOFFS = [
  'plan-reported',
  'waiting',
  'pr-armed',
  'item-closed',
  'step-done',
  'step-question',
  'step-waiting',
  'step-stopped',
];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (v, key) => Object.hasOwn(v, key);
const nonEmpty = (v) => typeof v === 'string' && v !== '';
const absent = (error) => {
  const code = error.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};
const invalid = (path, why) => new StopError(`invalid run mark ${path}: ${why}`);
const failure = (path, cause) =>
  new StopError(`cannot read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`);

// A small file's text and its identity from the same `fstat`, or absent when there is no file. Opened
// non-blocking and checked with fstat, so a FIFO or a directory at the path is unreadable state rather
// than an empty file. One byte past the limit is read, and a fatal decoder is used, so an oversized or
// non-UTF-8 file is invalid instead of silently truncated or replaced.
function readSmall(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (absent(error)) return { kind: 'absent' };
    throw failure(path, error);
  }
  let size = 0;
  try {
    const buffer = Buffer.allocUnsafe(MARK_LIMIT + 1);
    const info = fstatSync(fd);
    if (!info.isFile()) throw new StopError(`cannot read ${path}: not a regular file`);
    const id = { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size };
    for (;;) {
      const read = readSync(fd, buffer, size, MARK_LIMIT + 1 - size, null);
      if (read === 0) break;
      size += read;
    }
    if (size > MARK_LIMIT) throw new StopError(`cannot read ${path}: larger than ${MARK_LIMIT} bytes`);
    return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)), id };
  } catch (error) {
    throw error instanceof StopError ? error : failure(path, error);
  } finally {
    try {
      closeSync(fd);
    } catch {}
  }
}

// The hand-off of a parsed mark: present (the key is required), null or one of the known values.
function markHandoff(value, path) {
  if (!hasOwn(value, 'handoff')) throw invalid(path, 'handoff is missing');
  const handoff = value.handoff;
  if (handoff === null) return null;
  if (typeof handoff !== 'string' || !HANDOFFS.includes(handoff)) {
    throw invalid(path, `handoff is not null, ${HANDOFFS.join(', ')}`);
  }
  return handoff;
}

// The predicate fields of a mark's text; every other field is left to `task-run`.
function parseMark(path, text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid(path, 'not JSON');
  }
  if (!isObject(value)) throw invalid(path, 'not an object');
  const launchKey = value.launchKey;
  if (typeof launchKey !== 'string' || launchKey === '') throw invalid(path, 'launchKey is not a non-empty string');
  const phase = value.phase;
  if (phase !== 'plan' && phase !== 'implement') throw invalid(path, 'phase is not plan or implement');
  return { launchKey, phase, handoff: markHandoff(value, path) };
}

// The git directory a checkout's `.git` names: the directory itself for a main checkout, the `gitdir:`
// target for a linked worktree or a submodule. The target is resolved against the checkout, which
// `checkoutRoot` has already canonicalised, and `commondir` is never followed: the mark belongs to the
// worktree, not the repository.
function gitDirOf(root) {
  const dotGit = join(root, '.git');
  let info;
  try {
    info = statSync(dotGit);
  } catch {
    return null;
  }
  if (info.isDirectory()) return dotGit;
  const file = readLayout(dotGit);
  if (file.kind === 'absent') return null;
  const match = GITDIR.exec(file.text);
  if (match === null || match[1] === '') return null;
  return resolve(root, match[1]);
}

/**
 * The git directory of the checkout that holds `repoRoot`: `.git` itself when it is a directory, else
 * the `gitdir:` target of the `.git` file resolved against the checkout, never the `commondir`.
 * `repoRoot` may be a subdirectory of the checkout. Null when no checkout is found.
 */
export function checkoutGitDir(repoRoot) {
  const root = checkoutRoot(repoRoot);
  return root === null ? null : gitDirOf(root);
}

/**
 * The run mark of the checkout that holds `repoRoot`, with its file identity and git directory; null
 * when there is no checkout or no mark. The mark must be an object with a non-empty string
 * `launchKey`, a `phase` of `plan` or `implement` and a present `handoff` of null or one of
 * `plan-reported`, `waiting`, `pr-armed`, `item-closed`, `step-done`, `step-question`, `step-waiting`,
 * `step-stopped`; any other JSON, a damaged file or an unreadable
 * path is a `StopError`, so the turn end fails open.
 */
export function readRunMarkWithId(repoRoot) {
  const gitDir = checkoutGitDir(repoRoot);
  if (gitDir === null) return null;
  const path = join(gitDir, ...RUN_MARK);
  const file = readSmall(path);
  return file.kind === 'absent' ? null : { mark: parseMark(path, file.text), id: file.id, gitDir };
}

/**
 * The run mark of the checkout that holds `repoRoot`, or null when there is no checkout or no mark.
 * Behaves exactly as `readRunMarkWithId`, whose mark it returns.
 */
export function readRunMark(repoRoot) {
  return readRunMarkWithId(repoRoot)?.mark ?? null;
}

// Whether `value` is a mark identity: an object of three finite numbers.
function isMarkId(value) {
  if (!isObject(value)) return false;
  return [value.ino, value.mtimeMs, value.size].every(
    (number) => typeof number === 'number' && Number.isFinite(number),
  );
}

// Whether `value` is a valid owner record: non-empty `launchKey`, `host` and `sessionId`, a `phase` of
// `plan` or `implement`, and a mark identity of three finite numbers.
function isOwner(value) {
  if (!isObject(value)) return false;
  if (!nonEmpty(value.launchKey) || !nonEmpty(value.host) || !nonEmpty(value.sessionId)) return false;
  if (value.phase !== 'plan' && value.phase !== 'implement') return false;
  return isMarkId(value.mark);
}

/**
 * The run owner record in `gitDir`, or null when it is absent, unreadable, not a JSON object, or not a
 * valid record. It never throws: an unreadable or invalid record counts as no owner.
 */
export function readRunOwner(gitDir) {
  try {
    const file = readSmall(join(gitDir, ...RUN_OWNER));
    if (file.kind === 'absent') return null;
    const value = JSON.parse(file.text);
    return isOwner(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Whether `owner` names the exact run mark `read`: its `launchKey`, its `phase` and all three of the
 * mark's identity numbers. A null owner matches nothing.
 */
export function ownerMatches(owner, read) {
  if (owner === null) return false;
  return (
    owner.launchKey === read.mark.launchKey &&
    owner.phase === read.mark.phase &&
    owner.mark.ino === read.id.ino &&
    owner.mark.mtimeMs === read.id.mtimeMs &&
    owner.mark.size === read.id.size
  );
}

/**
 * Write `owner` as the run owner record in `gitDir`, through a temp file in the same directory and a
 * rename, so a reader never sees a partial record. Throws on failure, after removing the temp file.
 */
export function writeRunOwner(gitDir, owner) {
  const directory = join(gitDir, ...RUN_OWNER.slice(0, -1));
  const path = join(gitDir, ...RUN_OWNER);
  const tmp = join(directory, `${RUN_OWNER[RUN_OWNER.length - 1]}.${process.pid}-${randomUUID()}.tmp`);
  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(tmp, JSON.stringify(owner));
    renameSync(tmp, path);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {}
    throw error;
  }
}

/**
 * Whether the run mark is owned by another host or session: the owner record matches this mark and
 * names someone else. A missing, unreadable, invalid or stale record matches no mark and is no owner,
 * so the run is checked as the caller's own. It never throws.
 */
export function ownedElsewhere(read, ctx) {
  const owner = readRunOwner(read.gitDir);
  if (owner === null || !ownerMatches(owner, read)) return false;
  return owner.host !== ctx.host || owner.sessionId !== ctx.sessionId;
}
