// Generated from modules/instruction-files/src/instruction-files/lib/required-link.mts by scripts/build.mts. Do not edit.
// One required symlink's judgement (design D8), porting veles's `_check_required_link` and
// `_link_standin`: the index decides a tracked entry, the worktree decides the rest.

const LINK_MODE = '120000';
const STAND_IN =
  'is not a symlink in this checkout; set `core.symlinks=true` and enable Developer Mode on Windows so git checks the link out';

function error(path, message) {
  return { severity: 'error', path, message };
}

/** A regular-file stand-in for a committed link: an error, or a Windows warning. */
function standIn(snap, path) {
  const severity = snap.platform === 'win32' ? 'warning' : 'error';
  return { severity, path, message: STAND_IN };
}

function pointsTo(path, actual, expected) {
  return error(path, `points to \`${actual}\`; expected \`${expected}\``);
}

/**
 * The target when the worktree holds a symlink there, null when it holds anything else. `readlink`
 * is the worktree check: `snap.links` also holds a committed link that is not checked out and a
 * stand-in, which are not symlinks on disk.
 */
function worktreeTarget(snap, path) {
  return snap.readlink(path);
}

/** No index entry: a worktree link, a real directory, a regular file (stand-in) or nothing. */
function untracked(snap, path, expected) {
  const actual = worktreeTarget(snap, path);
  if (actual !== null) return actual === expected ? [] : [pointsTo(path, actual, expected)];
  if (snap.isDir(path)) return [error(path, `is a real directory, not a symlink to \`${expected}\``)];
  if (snap.lexists(path)) return [standIn(snap, path)];
  return [error(path, `is missing; expected a symlink to \`${expected}\``)];
}

/** The index records the path: it must be a link, pointing at `expected` in the worktree or blob. */
function tracked(snap, path, entry, expected) {
  if (entry.mode !== LINK_MODE) {
    return [error(path, `is committed as a regular file, not a symlink to \`${expected}\``)];
  }
  const actual = worktreeTarget(snap, path);
  if (actual !== null) return actual === expected ? [] : [pointsTo(path, actual, expected)];
  if (!snap.lexists(path)) {
    return [error(path, `is missing from the worktree; expected a symlink to \`${expected}\``)];
  }
  const findings = [standIn(snap, path)];
  const committed = snap.blob(entry.sha);
  if (committed !== expected) findings.push(pointsTo(path, committed, expected));
  return findings;
}

/** The findings for one required symlink: `path` must be a link to `expected`. */
export function requiredLink(snap, path, expected) {
  const entry = snap.index.get(path);
  return entry === undefined ? untracked(snap, path, expected) : tracked(snap, path, entry, expected);
}
