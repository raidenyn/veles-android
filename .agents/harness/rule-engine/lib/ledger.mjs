// Generated from modules/rule-engine/src/rule-engine/lib/ledger.mts by scripts/build.mts. Do not edit.
// The per-context delivery ledger (design D5): one JSON file per agent context, and a compaction log
// whose line count is the effective generation. In a hook worker the write is guarded by the lock the
// supervisor owns through `context.lock`; the supervisor tracks it per worker generation and releases
// it when that generation retires, so a terminated worker cannot leave the ledger locked. A busy
// supervisor lock is retried every 20 ms for up to 1 s, the caller's deadline or its live window. In
// process (tests) one lock file, `ledger.lock`, guards the write instead, and also stops retrying once
// the caller is no longer live. Its acquisition publishes the lock atomically: the owner token is
// written to a temp file and hard-linked to `ledger.lock`, so a lock never exists without its full
// owner record and a missing or unreadable owner can only be a crash artifact. A dead holder (its pid
// is gone) is taken over by renaming the lock to a unique name and
// verifying the moved token is the dead one we checked; a displaced artifact is discarded, never put
// back, so a restored spent lock can never block later calls. Ownership is re-read from the canonical
// path immediately before every write and on release, so a dispatch whose lock a takeover replaced
// writes nothing. Only regular files are ever read as owner records, so a stray FIFO cannot block the
// event loop. Calls in one process are serialized per state directory before the lock is even tried;
// the lock orders separate processes and worker threads.
//
// `holdLock` is that primitive for any state file in a directory: the session file takes it in the
// session directory, and the ledger's `withLedger` is built on it, so both files are guarded and
// serialized the same way.
//
// `compactions.log` is append-only: a compaction appends one small line and never rewrites the
// ledger, so no writer, however late, can lower the effective generation or revive an entry a
// compaction voided. `ledger.json`'s `generation` is kept for readability and ignored on read.
import {
  appendFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { writeJsonAtomic } from './state.mjs';

export const LEDGER_FILE = 'ledger.json';
export const LOCK_FILE = 'ledger.lock';
export const COMPACTIONS_FILE = 'compactions.log';
export const WAIT_MS = 1000; // how long to wait for the lock
const RETRY_MS = 20; // the retry interval

const emptyLedger = () => ({ version: 1, generation: 0, entries: {}, reported: [] });

// The real clock, built per call so a test that replaces Date.now or the timer functions is seen.
const realClock = () => ({ now: Date.now, setTimer: setTimeout, clearTimer: clearTimeout });

const sleep = (ms, clock) => new Promise((resolve) => clock.setTimer(resolve, Math.max(0, ms)));

let nameCounter = 0;
const uniqueName = (prefix) => `${prefix}.${process.pid}-${nameCounter++}-${Math.random().toString(36).slice(2)}`;
const newToken = () => uniqueName('lock');

// The lock file's owner record, or null when it is gone, not a regular file, unreadable or not this
// version's JSON. A present lock always carries a complete record, so null is a crash artifact,
// never a half-created lock a contender could race. A non-regular artifact is never read: reading a
// writerless FIFO would block the event loop.
function readOwner(path) {
  let info;
  try {
    info = lstatSync(path);
  } catch (error) {
    const code = error.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
  if (!info.isFile()) return null;
  let value;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const code = error.code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || error instanceof SyntaxError) return null;
    throw error;
  }
  return value !== null && typeof value === 'object' ? value : null;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

// A lock is stale only when its recorded owner is dead, or the path is not a lock file this version
// wrote (a legacy directory or a stray path). A live pid keeps the lock, however old it is. An
// absent path is not a lock at all.
function lockState(path) {
  let info;
  try {
    info = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return { kind: 'absent' };
    throw error;
  }
  if (!info.isFile()) return { kind: 'dead', token: null };
  const owner = readOwner(path);
  if (owner === null || !pidAlive(owner.pid)) {
    return { kind: 'dead', token: typeof owner?.token === 'string' ? owner.token : null };
  }
  return { kind: 'live' };
}

function makeLock(path, token) {
  const owned = () => {
    try {
      const owner = readOwner(path); // the canonical path, never a copy inside a moved handle
      return owner !== null && owner.token === token;
    } catch {
      return false; // an unreadable owner proves no ownership; the call fails open
    }
  };
  return {
    path,
    token,
    owned,
    release() {
      try {
        if (owned()) unlinkSync(path);
      } catch {}
    },
  };
}

// Rename whatever holds the canonical path to a unique name and inspect only that artifact. A
// regular file carrying the dead token we checked is removed and the acquisition retries. Anything
// else — a lock another dispatch published meanwhile, or a non-file crash artifact — is discarded
// with an unlink, never restored, and this dispatch gives up writing nothing. Restoring a displaced
// lock can resurrect a lock its holder has already released; discarding cannot.
function takeOver(path, deadToken) {
  const claimed = uniqueName(`${path}.stale`);
  try {
    renameSync(path, claimed);
  } catch (error) {
    if (error.code === 'ENOENT') return 'retry';
    throw error;
  }
  let moved = null;
  try {
    moved = readOwner(claimed); // lstat first: a stray FIFO is never read
  } finally {
    rmSync(claimed, { recursive: true, force: true });
  }
  const movedToken = typeof moved?.token === 'string' ? moved.token : null;
  return movedToken === deadToken ? 'retry' : 'give-up';
}

/**
 * The context's ledger lock, or null after the wait. Acquisition links a complete owner record into
 * place, so no contender can observe an ownerless lock. A dead holder's lock is renamed away and
 * re-created; a live holder keeps it and the call fails open once the wait expires. A takeover that
 * displaced a lock it did not check discards it and gives up rather than restore it.
 */
export async function acquireLedgerLock(dir, hooks = {}, clock = realClock()) {
  const { live = () => true } = hooks;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, LOCK_FILE);
  const end = clock.now() + WAIT_MS;
  for (;;) {
    const lock = await retryLock(dir, path, end, live, hooks, clock);
    if (lock !== 'retry') return lock;
  }
}

// One acquisition attempt: a complete owner record is written to a temp file and hard-linked into
// place, so no contender can observe an ownerless lock.
async function attemptLock(dir, path, token, hooks) {
  const tmp = uniqueName(join(dir, '.ledger-lock'));
  let created = false;
  try {
    writeFileSync(tmp, JSON.stringify({ token, pid: process.pid, at: Date.now() }));
    await hooks.beforeLink?.();
    try {
      linkSync(tmp, path);
      created = true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  } finally {
    try {
      unlinkSync(tmp);
    } catch {}
  }
  return created ? makeLock(path, token) : null;
}

// Take over a dead holder's lock. A paused contender must not displace a lock another takeover
// created meanwhile, and the rename is verified against the token we saw, so even a contender that
// was not paused here cannot become a second writer: a mismatched artifact is discarded and this
// dispatch gives up instead of claiming it.
async function staleLock(path, state, hooks) {
  await hooks.beforeTakeOver?.();
  const recheck = lockState(path);
  if (recheck.kind !== 'dead' || recheck.token !== state.token) return 'retry';
  await hooks.beforeRename?.();
  return takeOver(path, state.token);
}

// One retry iteration: the lock, null when the wait is over, or 'retry' for an immediate new attempt
// after a dead holder's lock was taken over.
async function retryLock(dir, path, end, live, hooks, clock) {
  if (!live()) return null;
  const token = newToken();
  const lock = await attemptLock(dir, path, token, hooks);
  if (lock !== null) return lock;
  if (clock.now() >= end || !live()) return null;
  const state = lockState(path);
  if (state.kind !== 'dead') {
    await sleep(RETRY_MS, clock);
    return 'retry';
  }
  return (await staleLock(path, state, hooks)) === 'retry' ? 'retry' : null;
}

function readEntry(value) {
  if (typeof value !== 'object' || value === null) return null;
  const item = value;
  const strings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
  if (typeof item.sha256 !== 'string') return null;
  if (typeof item.generation !== 'number' || !Number.isInteger(item.generation) || item.generation < 0) return null;
  if (item.state !== 'delivered' && item.state !== 'pending') return null;
  if (!strings(item.patterns) || !strings(item.triggers)) return null;
  return {
    sha256: item.sha256,
    generation: item.generation,
    state: item.state,
    patterns: item.patterns,
    triggers: item.triggers,
  };
}

// The ledger text, or null when it is not this version's JSON. An unreadable entry is dropped, which
// delivers again rather than blocking.
function parseLedger(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const raw = value;
  if (raw.version !== 1) return null;
  const generation = raw.generation;
  if (typeof generation !== 'number' || !Number.isInteger(generation) || generation < 0) return null;
  const entries = {};
  if (typeof raw.entries === 'object' && raw.entries !== null && !Array.isArray(raw.entries)) {
    for (const [name, item] of Object.entries(raw.entries)) {
      const entry = readEntry(item);
      if (entry !== null) entries[name] = entry; // an unreadable entry is dropped, which delivers again
    }
  }
  const reported = Array.isArray(raw.reported) ? raw.reported.filter((key) => typeof key === 'string') : [];
  return { version: 1, generation, entries, reported };
}

// The effective generation: the number of compactions logged. Only ever grows, and a late writer
// cannot lower it.
function effectiveGeneration(dir) {
  let text;
  try {
    text = readFileSync(join(dir, COMPACTIONS_FILE), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
  return text.split('\n').filter((line) => line.trim() !== '').length;
}

// A missing file is a fresh ledger; a broken one is a fresh ledger that the next locked, live write
// replaces. The stored generation is ignored: the effective generation comes from the log. Any other
// read failure is an operational failure and is surfaced, not hidden.
export function readLedgerState(dir) {
  const generation = effectiveGeneration(dir);
  let text;
  try {
    text = readFileSync(join(dir, LEDGER_FILE), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { ledger: { ...emptyLedger(), generation }, corrupt: false };
    throw error;
  }
  const stored = parseLedger(text);
  if (stored === null) return { ledger: { ...emptyLedger(), generation }, corrupt: true };
  return { ledger: { ...stored, generation }, corrupt: false };
}

/** The ledger at dir's ledger.json at the effective generation; a missing or broken file is a fresh ledger. */
export function readLedger(dir) {
  return readLedgerState(dir).ledger;
}

// In-process serialization per directory. Concurrent calls in one process run one at a time, so an
// exactly-once guarantee never depends on the timing of the cross-process file lock. Every lock holder
// joins this queue before it tries its file or runtime lock, and leaves it on release, so the queue
// turn spans the whole operation: a second caller waits its turn instead of meeting the file lock's
// retry. acquireLedgerLock itself stays outside the queue because a paused acquisition is how a
// takeover race is observed.
const processLocks = new Map();

// Join the queue for dir: `turn` settles when every earlier holder has left, and `leave` hands the
// turn on. The turn is left however this call's acquisition ended, so a lost lock never blocks the
// queue, and it is left only after the caller's write, so earlier queued writes are visible to it.
function enqueue(dir) {
  const key = resolve(dir);
  const previous = processLocks.get(key) ?? Promise.resolve();
  let done = () => {};
  const gate = new Promise((resolveGate) => {
    done = resolveGate;
  });
  const tail = previous
    .then(() => gate)
    .then(
      () => undefined,
      () => undefined,
    );
  processLocks.set(key, tail);
  void tail.then(() => {
    if (processLocks.get(key) === tail) processLocks.delete(key);
  });
  return { turn: previous, leave: () => done() };
}

// Wait for this call's queue turn, bounded by the same 1 s as a lock acquisition and by `live()`.
// False means the turn could not start in time; the caller gives its queue slot back rather than
// waiting behind a holder that outlasts its own window.
async function waitForTurn(turn, live, clock) {
  const end = clock.now() + WAIT_MS;
  const ready = turn.then(() => true);
  for (;;) {
    if (!live() || clock.now() >= end) return false;
    const started = await Promise.race([ready, sleep(Math.min(RETRY_MS, end - clock.now()), clock).then(() => false)]);
    if (started) return true;
  }
}

// Race one supervisor acquire against the caller's 1 s/liveness bound. When the acquire lands after
// the bound, release the late handle as soon as it arrives, so a delayed reply never leaves a lock
// held, and report `late` so the caller gives up without waiting for it.
async function raceRuntimeAcquire(pending, end, live, clock) {
  const ready = pending.then((value) => ({ kind: 'value', value }));
  // `ready` is a separate promise from the release chain below; when the window is already closed it
  // is never raced, so its rejection must still be observed.
  void ready.catch(() => {});
  for (;;) {
    if (!live() || clock.now() >= end) {
      void pending.then((handle) => handle?.release()).catch(() => {});
      return { kind: 'late' };
    }
    const raced = await Promise.race([ready, sleep(Math.min(RETRY_MS, end - clock.now()), clock).then(() => null)]);
    if (raced !== null) return raced;
  }
}

async function acquireRuntimeLock(runtimeLock, dir, live, clock) {
  const end = clock.now() + WAIT_MS;
  for (;;) {
    // A window that closed during the retry sleep must not send one more acquire it would only
    // release: check the absolute end here, not only `live()`.
    if (!live() || clock.now() >= end) return null;
    const raced = await raceRuntimeAcquire(runtimeLock.acquire(dir), end, live, clock);
    if (raced.kind === 'late') return null;
    if (raced.value !== null) return raced.value;
    if (clock.now() >= end || !live()) return null;
    await sleep(RETRY_MS, clock);
  }
}

// The lock a holder owns: the worker's supervisor-owned handle, or the local file lock.

// Take the lock without joining the queue: the caller already holds its turn. In a worker the lock is
// the supervisor's: it survives this call only while the generation does, and `retire()` releases it.
// A busy supervisor lock is retried like the local file lock, for the same wait or until the caller is
// no longer live, so a sibling call cannot silently drop a gate. In process the local file lock
// records the host pid and retries on its own, and also stops waiting once `live()` is false.
async function acquireLock(dir, { live = () => true, lock: runtimeLock = null, clock = realClock() } = {}) {
  if (runtimeLock) {
    const runtime = await acquireRuntimeLock(runtimeLock, dir, live, clock);
    return runtime === null ? null : { runtime, lock: null };
  }
  const lock = await acquireLedgerLock(dir, { live }, clock);
  return lock === null ? null : { runtime: null, lock };
}

// The handle for an acquisition, on a queue turn the caller already holds. A lost lock gives the turn
// straight back and returns a no-op release: the queue is already free for the next caller.
function heldLock(acquired, leave) {
  if (acquired === null) {
    leave();
    return { locked: false, owned: () => false, release: async () => {} };
  }
  const { runtime, lock } = acquired;
  let released = false;
  return {
    locked: true,
    owned() {
      if (released) return false;
      return runtime !== null ? true : (lock?.owned() ?? false);
    },
    async release() {
      if (released) return;
      released = true;
      try {
        if (runtime !== null) await runtime.release();
        else lock?.release();
      } catch {
        // A runtime lock the supervisor already retired needs no release here.
      } finally {
        leave();
      }
    },
  };
}

/**
 * Take the lock for dir: the runtime lock in a worker, the local file lock in process, with the same
 * wait as the ledger. The call first joins the per-directory queue and waits for its turn, bounded by
 * the same 1 s and by `live()`, so calls in one process are serialized before the cross-process lock
 * is even tried, and leaves the queue on release. A queue turn that cannot start in time, or a
 * `live` that turns false while waiting, gives the turn straight back without trying to acquire, so a
 * release cannot outlive its own window.
 *
 * The returned `locked` is false when the lock was not won; then nothing may be written and `release`
 * is a no-op, because a failed acquisition has already given up the queue turn.
 */
export async function holdLock(dir, options = {}) {
  const { live = () => true, clock = realClock() } = options;
  const { turn, leave } = enqueue(dir);
  try {
    if (!(await waitForTurn(turn, live, clock))) return heldLock(null, leave);
    if (!live()) return heldLock(null, leave);
    return heldLock(await acquireLock(dir, options), leave);
  } catch (error) {
    leave();
    throw error;
  }
}

// Run fn on the ledger under a lock the caller has already won, and write the ledger fn returns.
async function runLedger(dir, fn, live, held, hooks) {
  try {
    const owned = held.owned();
    const { ledger, corrupt } = readLedgerState(dir);
    const result = fn(ledger, owned);
    // The test seam runs between the read and the ownership and liveness checks, where a takeover can
    // land, so a test can prove the write is refused without racing the process.
    hooks?.afterRead?.();
    if (result === null) return null;
    if (!owned) return result.value;
    if (result.ledger === ledger && !corrupt) return result.value;
    // The last read before the write, then ownership and liveness at that same point: a dispatch
    // whose lock a takeover replaced, or whose call has expired, records nothing and fails open.
    const generation = Math.max(result.ledger.generation, effectiveGeneration(dir));
    const next = { version: 1, generation, entries: result.ledger.entries, reported: result.ledger.reported };
    if (!live()) return null;
    if (!held.owned()) return null;
    writeJsonAtomic(join(dir, LEDGER_FILE), next);
    return result.value;
  } finally {
    await held.release();
  }
}

/**
 * Run fn on the context's ledger under its lock, and write the ledger fn returns.
 *
 * Callers in one process are serialized per directory before the lock is tried. A worker passes its
 * supervisor-owned `lock`; in process the local file lock is used. Without either lock fn still runs,
 * with `locked: false`, and nothing is written. A broken ledger file is replaced by the next locked,
 * live write, even when the event records nothing. The payload is built before the final read; the
 * write then happens only while this dispatch still owns the lock and `live()` holds. Otherwise
 * nothing is written and the call fails open. Read, match and write failures reject, so the runtime
 * shows its manual notice and the host's call still passes.
 *
 * The `skip` peek runs on this call's queue turn, so it sees every earlier queued write, and a
 * skipping event gives the turn back without ever trying the file lock. A queue turn that cannot
 * start within the wait or before `live()` turns false runs fn unlocked, as a lost lock does.
 */
export async function withLedger(dir, fn, options = {}) {
  const { live = () => true, lock: runtimeLock, skip, hooks, clock = realClock() } = options;
  const { turn, leave } = enqueue(dir);
  let held = null;
  try {
    if (!(await waitForTurn(turn, live, clock))) {
      held = heldLock(null, leave);
      return await runLedger(dir, fn, live, held, hooks);
    }
    if (skip !== undefined) {
      // Only an intact ledger can prove that nothing changes: a corrupt one is repaired under the lock.
      const peek = readLedgerState(dir);
      if (!peek.corrupt && skip(peek.ledger, peek.corrupt)) return null;
    }
    held = heldLock(await acquireLock(dir, { live, lock: runtimeLock, clock }), leave);
    return await runLedger(dir, fn, live, held, hooks);
  } finally {
    // The handle leaves the turn on release; a skip, a failed acquisition or a throw leaves it here.
    if (held === null) leave();
  }
}

/**
 * Append one compaction to the log. The log is append-only, so a completed compaction can never be
 * rolled back by a dispatch holding a stale ledger, and each appended line raises the effective
 * generation that makes earlier entries not live. The timestamp written is sampled before the final
 * check and reused, so no time-dependent payload is read after the deadline has passed; the check is
 * the last thing before the append. It appends without the ledger queue or lock, so a compaction never
 * waits behind a ledger operation: O_APPEND gives it its own atomic line.
 */
export async function bump(dir, { signal, deadline, clock = realClock() } = {}) {
  if (signal?.aborted || (deadline !== undefined && clock.now() >= deadline)) return;
  mkdirSync(dir, { recursive: true });
  const at = Date.now();
  if (signal?.aborted || (deadline !== undefined && clock.now() >= deadline)) return;
  appendFileSync(join(dir, COMPACTIONS_FILE), `${at}\n`);
}
