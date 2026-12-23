// Generated from modules/superspec-guards/src/superspec-guards/lib/finalize.mts by scripts/build.mts. Do not edit.
// The finalize-pending stop predicate (spec "Finalize-pending predicate", "Searched checkouts"): a
// change has an apply receipt and no finalize receipt, so the turn end may block until the agent runs
// verify and finalize. Receipts are plain files under `openspec/changes/<name>/`; the checkouts to
// search are read from the git layout on disk, never by running git, because the handler may not spawn
// a process. Every failure to read a receipt is a `StopError`, which the turn end treats as a handler
// failure and fails open: a reminder is never worth blocking on a damaged checkout. A receipt over
// 65,536 bytes is not a failure but makes only its own change not pending. Every file is opened
// non-blocking and checked to be a regular file, so a FIFO at a receipt or git metadata path can
// neither hold the hook nor read as empty.
import { closeSync, constants, fstatSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { absent, failure, StopError } from './git-layout.mjs';

const CHANGES = ['openspec', 'changes'];
const RECEIPT_LIMIT = 65536; // bytes read from one receipt
const NAME_FULL = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ARCHIVE_PREFIX = /^\d{4}-\d{2}-\d{2}-/;
const ITERATION_RE = /^\*\*Iteration\*\*:\s*`?(\d+)`?/m;
const FAIL_TICKED_RE = /^- \[[xX]\] ❌ FAIL/m;
// The warning sign is U+26A0 with an optional variation selector before the space.
const PASS_TICKED_RE = /^- \[[xX]\] (✅ PASS|⚠\ufe0f? PASS WITH WARNINGS)/m;

/** The stop line naming the change: the reminder's first line. */
export const STOP_LINE = (change) =>
  `Change \`${change}\` has an apply receipt and no finalize receipt. Run verify if it has not run, then finalize now. If a rule requires you to ask the user, or the user told you to stop, say which and end your turn; the next stop is not blocked.`;

// A receipt's text, absent when there is no file, and oversized past the limit. One non-blocking read
// at most; a descriptor that is not a regular file is unreadable state, so a directory or a FIFO in a
// change directory is never mistaken for an empty receipt. Any other open, read or decode failure is
// unreadable state too.

function readReceipt(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (absent(error)) return { kind: 'absent' };
    throw failure(path, error);
  }
  let size = 0;
  try {
    const buffer = Buffer.allocUnsafe(RECEIPT_LIMIT + 1);
    if (!fstatSync(fd).isFile()) throw new StopError(`cannot read the receipt ${path}: not a regular file`);
    for (;;) {
      const read = readSync(fd, buffer, size, RECEIPT_LIMIT + 1 - size, null);
      if (read === 0) break;
      size += read;
      if (size > RECEIPT_LIMIT) return { kind: 'oversized' };
    }
    // A fatal decoder: invalid UTF-8 is a damaged receipt, not replacement characters to parse.
    return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)) };
  } catch (error) {
    throw error instanceof StopError ? error : failure(path, error);
  } finally {
    try {
      closeSync(fd);
    } catch {}
  }
}

// The `**Iteration**` number of a receipt; 0 when the line is missing or its digits are unparsable.
function iteration(text) {
  const match = ITERATION_RE.exec(text);
  if (match === null) return 0;
  const value = Number.parseInt(match[1], 10);
  return Number.isFinite(value) ? value : 0;
}

// Whether `root` holds the directory `openspec/changes/archive/<YYYY-MM-DD>-<name>/`. The name after
// the date must be exactly `name`, so archiving `hook-add-x` does not clear `add-x`. Only existence
// matters: an entry that is not a directory, or that cannot be stat'ed, is not an archived copy.
function archived(root, name) {
  const directory = join(root, ...CHANGES, 'archive');
  let entries;
  try {
    entries = readdirSync(directory);
  } catch (error) {
    if (absent(error)) return false;
    throw failure(directory, error);
  }
  for (const entry of entries) {
    const prefix = ARCHIVE_PREFIX.exec(entry);
    if (prefix === null || entry.slice(prefix[0].length) !== name) continue;
    try {
      if (statSync(join(directory, entry)).isDirectory()) return true;
    } catch {}
  }
  return false;
}

// Whether `path` exists. A finalize receipt only has to exist to clear its change: its contents are
// never read, so even a directory or an oversized file is a finalize receipt.
function present(path) {
  try {
    statSync(path);
    return true;
  } catch (error) {
    if (absent(error)) return false;
    throw failure(path, error);
  }
}

// The PendingChange for one change, or null when it is not pending. Every root is searched because a
// finalize receipt or an archived copy anywhere clears the change: the checkout may not see a change
// another worktree finalized. The newest apply receipt is the highest iteration, the first root on a
// tie, and only the verify.md beside it decides whether that iteration failed.
function changePending(roots, name) {
  let newest = null;
  for (const root of roots) {
    if (archived(root, name)) return null;
    const directory = join(root, ...CHANGES, name);
    if (present(join(directory, 'finalize.md'))) return null;
    const apply = readReceipt(join(directory, 'apply.md'));
    if (apply.kind === 'absent') continue;
    if (apply.kind === 'oversized') return null; // an oversized receipt makes its change not pending
    const at = iteration(apply.text);
    if (newest === null || at > newest.iteration) newest = { iteration: at, root };
  }
  if (newest === null) return null;
  const verify = readReceipt(join(newest.root, ...CHANGES, name, 'verify.md'));
  if (verify.kind === 'oversized') return null;
  let state = 'none';
  if (verify.kind === 'text' && iteration(verify.text) === newest.iteration) {
    if (FAIL_TICKED_RE.test(verify.text)) return null;
    if (PASS_TICKED_RE.test(verify.text)) state = 'pass';
  }
  return { name, iteration: newest.iteration, verify: state };
}

/**
 * The changes that need finalize, as PendingChanges sorted by name.
 *
 * `roots` is a `changeRoots` list and `changes` the session change set. A change is pending when some
 * copy in some root has `apply.md`, no copy has `finalize.md`, no root has an archived copy, and the
 * `verify.md` beside the newest `apply.md` is missing, records another iteration, or has no FAIL box
 * ticked. A receipt over the limit makes only its own change not pending; a name that is not a valid
 * change name is skipped. A StopError propagates, so the turn end fails open.
 */
export function finalizePending(roots, changes) {
  const pending = [];
  for (const name of changes) {
    if (!NAME_FULL.test(name)) continue;
    const found = changePending(roots, name);
    if (found !== null) pending.push(found);
  }
  return pending.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
