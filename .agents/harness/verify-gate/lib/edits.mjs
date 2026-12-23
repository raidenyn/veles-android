// Generated from modules/verify-gate/src/verify-gate/lib/edits.mts by scripts/build.mts. Do not edit.
// Edit tracking. An agent that changed a file gets an `edited` marker in its state folder; the gate
// blocks a failing turn end only for a session where some agent edited. A worktree fingerprint taken
// before and after a tool call tells whether the call changed anything.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const EDITED_FILE = 'edited';

export const isEdited = (stateDir) => existsSync(join(stateDir, EDITED_FILE));

export function markEdited(stateDir) {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, EDITED_FILE), '');
}

// Any agent folder next to `stateDir` (itself included) with a marker.
export function sessionEdited(stateDir) {
  try {
    return readdirSync(dirname(stateDir)).some((name) => isEdited(join(dirname(stateDir), name)));
  } catch {
    return false;
  }
}

export function fingerprintFile(stateDir, callId) {
  return join(stateDir, 'calls', `${String(callId).replace(/[^A-Za-z0-9._-]/g, '_')}.fp`);
}

export function pendingFingerprints(stateDir) {
  const dir = join(stateDir, 'calls');
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith('.fp'))
      .sort()
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

// With `-z --no-renames` each record is `XY path`.
const statusPaths = (stdout) =>
  stdout
    .split('\0')
    .filter((record) => record.length > 3)
    .map((record) => record.slice(3));

function statLine(repoRoot, path) {
  try {
    const st = lstatSync(join(repoRoot, path));
    return `${path}\t${st.size}\t${st.mtimeMs}\t${st.ctimeMs}`;
  } catch {
    return `${path}\tmissing`;
  }
}

// sha256 of HEAD, the porcelain status and the size and times of each listed path; null on any error.
export async function worktreeFingerprint(o) {
  const opts = { cwd: o.repoRoot, env: { GIT_OPTIONAL_LOCKS: '0' }, signal: o.signal };
  try {
    const head = await o.spawn(['git', 'rev-parse', '-q', '--verify', 'HEAD'], opts);
    const status = await o.spawn(
      ['git', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'],
      opts,
    );
    const unborn = head.code === 1 && head.stdout === '';
    if (o.signal?.aborted || status.code !== 0 || (head.code !== 0 && !unborn)) return null;
    const hash = createHash('sha256').update(head.stdout).update('\n').update(status.stdout).update('\n');
    for (const path of statusPaths(status.stdout)) hash.update(`${statLine(o.repoRoot, path)}\n`);
    return hash.digest('hex');
  } catch {
    return null;
  }
}
