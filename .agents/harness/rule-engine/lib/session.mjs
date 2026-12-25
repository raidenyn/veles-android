// Generated from modules/rule-engine/src/rule-engine/lib/session.mts by scripts/build.mts. Do not edit.
// The session file (design D5): one `session.json` in the Git-common session directory, so every agent
// context of a session, in every worktree of the repository, and the main context's turn end share it.
// It holds the turn end's stop records and one slot per plug-in. It takes the ledger's lock primitive
// in the same directory, so a write is guarded and serialized the same way a ledger write is; a broken
// file reads as empty and is replaced. The delivery ledgers stay checkout-local.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { holdLock } from './ledger.mjs';
import { writeJsonAtomic } from './state.mjs';
import { commonGitDir } from './git-layout.mjs';

export const SESSION_FILE = 'session.json';
export const STOP_CAP = 40; // records kept per stop

const empty = () => ({ version: 1, stops: [], plugins: {} });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v !== '';

// How the shared state names a session, identical to the runtime's `sessions/<host>-<session>`:
// every character outside the safe set becomes `_`, and an empty or all-dot name gains a leading `_`.
const clean = (id) => {
  const s = String(id ?? '').replace(/[^A-Za-z0-9._-]/g, '_');
  return s === '' || /^\.+$/.test(s) ? `_${s}` : s;
};

/**
 * The Git-common session directory, `<common git dir>/agent-harness/rule-engine/sessions/
 * <host>-<session>`, which holds `session.json` and its lock. It is read from the filesystem, never
 * by running git, and follows the session across the repository's worktrees; the per-agent delivery
 * ledgers stay in the runtime's checkout-local state directory.
 */
export function sessionDir({ repoRoot, host, sessionId }) {
  const common = commonGitDir(repoRoot);
  if (common === null) throw new Error(`cannot find the git common directory of ${repoRoot}`);
  return join(common, 'agent-harness', 'rule-engine', 'sessions', `${clean(host)}-${clean(sessionId)}`);
}

// A stop record, or null when the stored value is not one. A file holding an unreadable record is
// corrupt rather than partly trusted, since the turn end writes the records as one list.
function readStop(value) {
  if (!isObject(value)) return null;
  const { stop, key, id } = value;
  return isText(stop) && isText(key) && isText(id) ? { stop, key, id } : null;
}

function readStops(value) {
  if (!Array.isArray(value)) return null;
  const stops = [];
  for (const item of value) {
    const record = readStop(item);
    if (record === null) return null;
    stops.push(record);
  }
  return stops;
}

// The session text, or null when it is not this version's JSON with this version's shape.
function parseSession(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value) || value.version !== 1) return null;
  const stops = readStops(value.stops);
  if (stops === null || !isObject(value.plugins)) return null;
  return { version: 1, stops, plugins: value.plugins };
}

/** The newest `STOP_CAP` records of each stop, in their order. */
export function capStops(stops) {
  const kept = new Map();
  const newest = [...stops].reverse().filter((record) => {
    const count = (kept.get(record.stop) ?? 0) + 1;
    kept.set(record.stop, count);
    return count <= STOP_CAP;
  });
  return newest.reverse();
}

/** The slot of one plug-in in a session file; `broken` when the plug-in cannot parse what is stored. */
export function readSlot(part, file, tool) {
  if (!Object.hasOwn(file.plugins, tool)) return { state: part.empty(), broken: false };
  const state = part.parse(file.plugins[tool]);
  return state === null ? { state: part.empty(), broken: true } : { state, broken: false };
}

export const withSlot = (file, tool, state) => ({
  ...file,
  plugins: { ...file.plugins, [tool]: state },
});

/** The slot a `PluginContext` carries; `dir` is read only when the slot is used. */
export function slotOf(options) {
  const { dir, part, tool, useSession } = options;
  return {
    read: () => readSlot(part, readSession(dir()).state, tool).state,
    update: (fn, updateOptions) =>
      useSession(
        dir(),
        (file, owned) => {
          const { state } = readSlot(part, file, tool);
          const result = fn(state, owned);
          if (result === null) return null;
          const next = result.state === state ? file : withSlot(file, tool, result.state);
          return { state: next, value: result.value };
        },
        { ...options.lock, live: updateOptions?.live ?? options.live },
      ),
  };
}

/**
 * The session at its directory. A missing file is empty and not corrupt; a broken file is empty and
 * corrupt, so the caller repairs it under the lock even when the event records nothing.
 */
export function readSession(dir) {
  let text;
  try {
    text = readFileSync(join(dir, SESSION_FILE), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { state: empty(), corrupt: false };
    throw error;
  }
  const state = parseSession(text);
  return state === null ? { state: empty(), corrupt: true } : { state, corrupt: false };
}

/** Write the session atomically. Only a caller that owns the session lock may call it. */
export function writeSession(dir, state) {
  writeJsonAtomic(join(dir, SESSION_FILE), state);
}

/** The session lock's failure text, shared by the handler so every path reports it identically. */
export const SESSION_LOST = 'the session lock could not be won in time';

/**
 * Run fn on the session under its lock, and write the session fn returns.
 *
 * Callers in one process are serialized per session directory before the lock is tried, and the lock
 * orders separate processes. When the lock is lost fn still runs, with `locked: false`: a callback
 * that returns null writes nothing and resolves null, while one that returns a state writes nothing
 * and rejects with `SESSION_LOST`, so a caller never reports a value whose state was not written.
 * Ownership is also read again at the write, after the read and the callback: a lock another
 * dispatch took over writes nothing and rejects with `SESSION_LOST`. `live()` is read once more
 * immediately before the write; when it is false nothing is written and the call resolves null, so a
 * release that missed its own window keeps the record. A broken file is replaced by the next locked
 * write, even when fn returns the state it was given. A caller must not take the ledger lock before
 * this one: the lock order is session, then ledger, so a turn end that takes only the session lock
 * cannot deadlock with a moment.
 */
export async function withSession(dir, fn, options = {}) {
  const live = options.live ?? (() => true);
  const held = await holdLock(dir, options);
  try {
    const { state, corrupt } = readSession(dir);
    const result = fn(state, held.owned());
    if (result === null) return null;
    // The last ownership read, then liveness immediately before the write: a lock lost after
    // acquisition rejects, while a caller whose own window has passed writes nothing and resolves
    // null. Liveness is the final check so a slow ownership read cannot let a late release through.
    if (!held.owned()) throw new Error(SESSION_LOST);
    if (result.state === state && !corrupt) return result.value;
    if (!held.owned()) throw new Error(SESSION_LOST);
    if (!live()) return null;
    writeSession(dir, result.state);
    return result.value;
  } finally {
    await held.release();
  }
}
