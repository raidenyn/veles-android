// Generated from modules/hook-runtime/src/hook-runtime/lib/supervisor.mts by scripts/build.mts. Do not edit.
// The supervisor (design D3): each handler runs in worker_threads Workers (a pool of up to 4 per
// handler). The supervisor owns everything that outlives JavaScript: it spawns processes in their own
// groups and holds gate locks on a worker's behalf, and when a worker generation ends it kills that
// generation's groups (SIGTERM, then SIGKILL, until empty) and only then releases its locks.
import { spawn as spawnChild, spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { basename, delimiter, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { Worker } from 'node:worker_threads';
import { acquireGateLock, staleGroups, writeJsonAtomic } from './state.mjs';

// From source the worker entry is `worker-entry.mts`; in the built tool it is `.mjs`.
const ENTRY = fileURLToPath(new URL(`./worker-entry${extname(fileURLToPath(import.meta.url))}`, import.meta.url));
export const POOL_SIZE = 4;
export const KILL_AFTER_MS = 5000;
export const REAP_MAX_AGE_MS = 86_400_000;
const POLL_MS = 25;
const CONFIRM_MS = 5000;

// The barrier (design D1): the child's shell starts with an empty environment and waits on fd 3, so
// nothing the caller passes can run before the supervisor records the pgid in every held gate lock.
// After `go` it reads quoted `export` lines from stdin and restores the whole environment, then
// `exec` replaces the shell with the command itself: loader variables apply to the command only and
// a name containing `=` runs through the shell's normal search. EOF, or anything but `go`, exits
// 125 without running anything.
export const SPAWN_BARRIER =
  'IFS= read -r _agent_harness_go <&3 || exit 125\ncase $_agent_harness_go in go) ;; *) exit 125 ;; esac\neval "$(/bin/cat)"\nexec 3>&- "$@"\n';
const DEFAULT_PATH = '/bin:/usr/bin';
let defaultPath;

// The default PATH of the C library (design D2): when the caller's environment has no PATH, that is
// where the shell's own `exec` search lands, so the preflight must search the same places. Queried
// once and trimmed, because `getconf` ends its answer with a newline; the fallback only covers a
// host where `getconf` cannot answer.
function libraryPath() {
  if (defaultPath === undefined) {
    const out = spawnSync('/usr/bin/getconf', ['PATH'], { encoding: 'utf8', env: process.env, timeout: 2000 });
    const text = String(out.stdout ?? '').trim();
    defaultPath = out.status === 0 && text !== '' ? text : DEFAULT_PATH;
  }
  return defaultPath;
}

// bash treats the first eight as readonly, so exporting them again fails, and a failed assignment in
// POSIX mode ends the shell; `EXECIGNORE` changes how bash searches PATH. The command recomputes its
// own values for all of them (design D1).
const RESTORE_SKIP = new Set([
  'UID',
  'EUID',
  'PPID',
  'GROUPS',
  'BASHOPTS',
  'SHELLOPTS',
  'BASH_VERSINFO',
  'BASH_VERSION',
  'EXECIGNORE',
]);
const POSIX_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

// The barrier's stdin script (design D1): the shell starts empty, so every caller environment entry
// is exported again after `go`. Names that are not shell identifiers cannot be exported by `sh`
// (that includes `BASH_FUNC_*`), and the `RESTORE_SKIP` names would abort or mislead bash. When the
// caller has no PATH, the C library default is exported so lookup and execution agree with a direct
// spawn. A NUL in a value is rejected here, as a direct spawn rejects it.
function restoreEnv(env) {
  const lines = [];
  let hasPath = false;
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (typeof value === 'string' && value.includes('\0')) {
      throw new Error("The argument 'env' must be a string without null bytes");
    }
    if (name === 'PATH') hasPath = true;
    if (RESTORE_SKIP.has(name) || !POSIX_NAME.test(name)) continue;
    lines.push(`export ${name}=${shellQuote(typeof value === 'string' ? value : String(value))}`);
  }
  if (!hasPath) lines.push(`export PATH=${shellQuote(libraryPath())}`);
  return lines.length ? `${lines.join('\n')}\n` : '';
}

// Resolve the command the way execvp would (design D2): `onSpawn` runs this before it spawns, so a
// command that would fail gets a `spawn <file> ENOENT|EACCES` error naming what the handler asked
// for. Resolution only decides the error; the barrier still execs `argv[0]` itself.
function argumentError(file) {
  if (typeof file !== 'string') {
    return `The argument 'file' must be of type string. Received ${inspect(file)}`;
  }
  if (!file) return "The argument 'file' cannot be empty. Received ''";
  if (file.includes('\0')) {
    return `The argument 'file' must be a string without null bytes. Received ${inspect(file)}`;
  }
  return null;
}

function candidatePaths(file, base, env) {
  if (isAbsolute(file)) return [file];
  if (file.includes('/')) return [`${base}/${file}`];
  return (env.PATH ?? libraryPath())
    .split(delimiter)
    .map((entry) => (isAbsolute(entry) ? `${entry}/${file}` : `${base}/${entry}/${file}`));
}

function probe(candidates) {
  let eacces = false;
  for (const candidate of candidates) {
    let stats;
    try {
      stats = statSync(candidate);
    } catch (err) {
      if (err.code === 'EACCES') eacces = true;
      continue;
    }
    if (!stats.isFile()) {
      eacces = true;
      continue;
    }
    try {
      accessSync(candidate, constants.X_OK);
      return { found: true, eacces };
    } catch {
      eacces = true;
    }
  }
  return { found: false, eacces };
}

export function resolveCommand(file, cwd, env) {
  const invalid = argumentError(file);
  if (invalid !== null) return { ok: false, error: invalid };
  // Any other non-string cwd is left to spawnChild to reject, as it did before the barrier.
  const cwdValue = cwd;
  if (cwdValue != null && typeof cwdValue !== 'string') return { ok: true };
  if (file.startsWith('-')) return { ok: false, error: `spawn ${file} ENOENT` };
  // The raw cwd, not `resolve(cwd)`: the filesystem follows symlinks before `..`, as a direct spawn
  // does, while `resolve()` would collapse `..` lexically and miss a cwd such as `link/..`.
  const base = typeof cwdValue === 'string' ? cwdValue : process.cwd();
  // Keep `entry` and `file` verbatim after the raw base: the filesystem resolves symlinks before
  // `..`, as a direct spawn does. An absolute entry and an absolute file are probed as they are.
  const result = probe(candidatePaths(file, base, env));
  if (result.found) return { ok: true };
  return { ok: false, error: `spawn ${file} ${result.eacces ? 'EACCES' : 'ENOENT'}` };
}

let genCounter = 0;
let idCounter = 0;
const generations = new Map();

const errText = (err) => (err instanceof Error ? err.message : String(err));
// The real clock, built per call so a test that replaces Date.now or the timer functions is seen.
const realClock = () => ({ now: Date.now, setTimer: setTimeout, clearTimer: clearTimeout });
const sleep = (ms, clock) => new Promise((r) => clock.setTimer(r, Math.max(0, ms)));

// Record a group in a lock the supervisor holds (design D3). The record must still be ours: a lock
// file that cannot be read is an error, because replacing it with `{ pgids }` would drop `pid` and
// `at` and the next supervisor could no longer reap the holder's groups. Kept local because
// `state.mts` is shared with hooked-rules and verify-gate.
function recordGatePgids(handle, pgids) {
  let body;
  try {
    const parsed = JSON.parse(readFileSync(handle.path, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not a lock record');
    body = parsed;
  } catch (err) {
    throw new Error(`could not read the gate lock (${errText(err)})`);
  }
  if (body.pid !== process.pid || typeof body.at !== 'number' || body.released === true) {
    throw new Error('the gate lock is not ours');
  }
  writeJsonAtomic(handle.path, { ...body, pgids });
}

export function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function signalGroup(pgid, sig) {
  try {
    process.kill(-pgid, sig);
  } catch {}
}

// SIGTERM, then SIGKILL after min(5 s, cleanupDeadline - now - 1 s); resolves once every group is
// empty, independent of the leaders' exits. With confirmUntil the wait ends at that time and
// SIGKILL is always sent before returning, because the caller cannot wait for the confirmation
// window (the reap at lock acquisition).
export async function killGroups(pgids, { cleanupDeadline, confirmUntil, clock = realClock() } = {}) {
  let live = pgids.filter(groupAlive);
  if (!live.length) return;
  for (const p of live) signalGroup(p, 'SIGTERM');
  const room = Number.isFinite(cleanupDeadline) ? cleanupDeadline - clock.now() - 1000 : KILL_AFTER_MS;
  const killAt = clock.now() + Math.max(0, Math.min(KILL_AFTER_MS, room));
  const confirm = Number.isFinite(confirmUntil) ? confirmUntil : undefined;
  const end = confirm ?? killAt + CONFIRM_MS;
  let killed = false;
  while (live.length && clock.now() < end) {
    await sleep(POLL_MS, clock);
    if (!killed && clock.now() >= killAt) {
      for (const p of live) signalGroup(p, 'SIGKILL');
      killed = true;
    }
    live = live.filter(groupAlive);
  }
  if (confirm !== undefined && !killed) {
    live = live.filter(groupAlive);
    for (const p of live) signalGroup(p, 'SIGKILL');
  }
}

// Resolves with the promise, or rejects once `signal` aborts. Checks `aborted` before listening,
// because a listener added to an already aborted signal never fires.
function untilAborted(promise, signal, message) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new Error(message));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new Error(message));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

function contextData(ctx) {
  const { repoRoot, host, sessionId, agentId, deadline, stateDir, config, receivedAt, hostCreatedAt } = ctx;
  const data = { repoRoot, host, sessionId, agentId, deadline, stateDir, config, receivedAt };
  // Left out when the host gave no creation time, as handlerContext leaves the key out (design D6).
  if (hostCreatedAt !== undefined) data.hostCreatedAt = hostCreatedAt;
  return data;
}

class WorkerRecord {
  constructor(pool, budgetMs) {
    this.pool = pool;
    this.clock = pool.clock;
    this.gen = ++genCounter;
    this.loaded = false;
    this.dead = false;
    this.busy = null; // requestId of the running event, 'reserved', or null
    this.pending = new Map(); // key -> {requestId, kind, ctx, resolve, reject}
    this.groups = new Map(); // pgid -> requestId
    this.locks = new Map(); // lockId -> {handle, requestId, pgids}
    this.children = new Map(); // callId -> pgid
    generations.set(this.gen, this);
    this.worker = pool.createWorker(this.gen);
    // Handler output must never reach the host's stdout (Claude Code reads hook JSON there).
    const toStderr = (d) => {
      try {
        process.stderr.write(d);
      } catch {}
    };
    this.worker.stdout.on('data', toStderr);
    this.worker.stderr.on('data', toStderr);
    this.ready = new Promise((resolve, reject) => {
      const t = this.clock.setTimer(
        () => {
          reject(new Error(`still loading after ${budgetMs} ms`));
          this.retire('load timeout');
        },
        Math.max(0, budgetMs),
      );
      this.onLoad = (err, meta) => {
        this.clock.clearTimer(t);
        this.onLoad = null;
        if (err) {
          reject(err);
          this.retire('load failed');
        } else {
          this.loaded = true;
          resolve(meta);
        }
      };
    });
    this.ready.catch(() => {});
    this.worker.on('message', (msg) => this.onMessage(msg));
    this.worker.on('error', (err) => this.crash(err));
    this.worker.on('exit', (code) => this.crash(new Error(`worker exited (code ${code})`)));
  }

  post(msg) {
    if (this.dead) return;
    try {
      this.worker.postMessage({ workerGen: this.gen, ...msg });
    } catch {}
  }

  refresh() {
    if (this.dead) return;
    if (this.pending.size || this.busy !== null || !this.loaded) this.worker.ref();
    else this.worker.unref();
  }

  isActive(requestId) {
    if (this.dead) return false;
    for (const p of this.pending.values()) if (p.requestId === requestId) return true;
    return false;
  }

  request(kind, requestId, ctx, msg) {
    return new Promise((resolve, reject) => {
      this.pending.set(`${kind}:${requestId}`, { requestId, kind, ctx, resolve, reject });
      this.refresh();
      if (this.dead) return;
      try {
        this.worker.postMessage({ workerGen: this.gen, ...msg, requestId });
      } catch (err) {
        this.pending.delete(`${kind}:${requestId}`);
        this.refresh();
        reject(new Error(`could not be sent to the worker (${errText(err)})`));
      }
    });
  }

  finish(kind, requestId) {
    const key = `${kind}:${requestId}`;
    const p = this.pending.get(key);
    this.pending.delete(key);
    const owns =
      [...this.locks.values()].some((l) => l.requestId === requestId) || [...this.groups.values()].includes(requestId);
    if (!this.isActive(requestId) && owns) {
      this.cleanup({ requestId }).catch(() => {});
    }
    return p;
  }

  onMessage(msg) {
    if (!msg || msg.workerGen !== this.gen || this.dead) return; // foreign or late
    const { type, requestId, callId } = msg;
    switch (type) {
      case 'loaded':
        return this.onLoad?.(null, msg.meta);
      case 'load-error':
        return this.onLoad?.(new Error(msg.error));
      case 'result':
        return this.onResult(msg);
      case 'proof.result':
      case 'acked':
      case 'released':
      case 'settled':
        return this.onCallbackDone(type, requestId, msg);
      case 'trace':
        return this.onHandlerSignal('trace', requestId, msg);
      case 'report':
        return this.onHandlerSignal('report', requestId, msg);
      case 'fail-closed':
        return this.onHandlerSignal('fail-closed', requestId, msg);
      case 'proof.request':
        return this.onProofRequest(msg);
      case 'spawn':
        return this.onSpawn(msg);
      case 'spawn.kill':
        return this.onKill(callId);
      case 'lock.acquire':
        return this.onLockAcquire(msg);
      case 'lock.release':
        return this.onLockRelease(msg);
      default:
    }
  }

  onResult(msg) {
    const { requestId } = msg;
    if (this.busy !== requestId) return;
    const p = this.finish('event', requestId);
    this.busy = null;
    this.refresh();
    this.pool.wake();
    if (!p) return;
    if (!msg.ok) return p.reject(new Error(msg.error));
    const result = msg.result;
    if (result && typeof result === 'object') {
      if (msg.hasAck) result.ack = () => this.blockCallback('ack', requestId);
      if (msg.hasRelease) result.release = () => this.blockCallback('release', requestId);
      // A release-only block has no handler-visible ack, so confirmed delivery settles its worker
      // callback instead: the callback is discarded without invoking release.
      if (msg.hasRelease && !msg.hasAck) result.settle = () => this.blockCallback('settle', requestId);
    }
    return p.resolve(result);
  }

  onCallbackDone(type, requestId, msg) {
    const kind =
      type === 'proof.result' ? 'proof' : type === 'acked' ? 'ack' : type === 'settled' ? 'settle' : 'release';
    const p = this.finish(kind, requestId);
    this.refresh();
    if (!p) return;
    return msg.ok ? p.resolve(msg.value ?? null) : p.reject(new Error(msg.error));
  }

  onHandlerSignal(kind, requestId, msg) {
    const p = this.pending.get(`event:${requestId}`);
    if (!p || this.busy !== requestId) return;
    if (kind === 'trace') p.ctx.trace?.(msg.outcome);
    else if (kind === 'report') p.ctx.report?.(msg.records);
    else p.ctx.failClosed?.(msg.text);
  }

  onKill(callId) {
    const pgid = this.children.get(callId);
    if (pgid) killGroups([pgid]).catch(() => {});
  }

  onProofRequest({ requestId, callId, name }) {
    const reply = (value) => this.post({ type: 'proof.response', requestId, callId, value });
    const p = [...this.pending.values()].find((x) => x.requestId === requestId && x.ctx?.proof);
    if (!p) return reply(`proof ${name} was requested after its event ended`);
    Promise.resolve()
      .then(() => p.ctx.proof(name))
      .then(
        (v) => reply(v ?? null),
        (err) => reply(`proof ${name} failed: ${errText(err)}`),
      );
  }

  onSpawn({ requestId, callId, argv, cwd, env, timeoutMs }) {
    const reply = (m) => this.post({ type: 'spawn.exit', requestId, callId, ...m });
    if (!this.isActive(requestId)) return reply({ error: 'the event has ended' });
    const spawnEnv = { ...process.env, ...env };
    let child;
    try {
      const resolved = resolveCommand(argv[0], cwd, spawnEnv);
      if (!resolved.ok) return reply({ error: resolved.error });
      // The barrier `sh` starts empty (design D1), so nothing the caller passes can run before `go`;
      // the quoted exports on its stdin restore the whole environment after the release, and `exec`
      // then replaces the shell with the command itself.
      const restore = restoreEnv(spawnEnv);
      // The barrier `sh` waits on fd 3 before it execs the command: the pgid recorded below is the
      // command's own, and the command cannot run before it is in every held lock.
      child = spawnChild('/bin/sh', ['-p', '-c', SPAWN_BARRIER, 'agent-harness-spawn', ...argv], {
        cwd,
        env: {},
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      });
      // A failed spawn is reported here; otherwise the barrier `eval`s these exports after `go`.
      child.stdin?.on('error', () => {});
      child.stdin?.end(restore);
    } catch (err) {
      return reply({ error: errText(err) });
    }
    const pgid = child.pid;
    let timedOut = false;
    let timeout;
    let recordError;
    let done = false;
    const end = (m) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      this.children.delete(callId);
      if (pgid && !groupAlive(pgid)) this.groups.delete(pgid);
      reply(m);
    };
    // Under descriptor pressure a spawn can return a child without stdio and a pending EMFILE error,
    // so the listeners go on before anything touches a stream, and every access stays guarded. The
    // barrier may also exit before the release is written, so the release stream swallows its error
    // rather than crash the supervisor.
    const gate = child.stdio?.[3];
    gate?.on('error', () => {});
    child.stdout?.on('data', (chunk) =>
      this.post({ type: 'spawn.data', requestId, callId, stream: 'stdout', chunk: new Uint8Array(chunk) }),
    );
    child.stderr?.on('data', (chunk) =>
      this.post({ type: 'spawn.data', requestId, callId, stream: 'stderr', chunk: new Uint8Array(chunk) }),
    );
    // Every error of this child names `/bin/sh`, so it is rewritten to name the command the handler
    // asked for (design D4). That is how an invalid cwd reaches the handler as before. A failed
    // record keeps its own error, because the command was never released.
    child.on('error', (err) => {
      if (recordError) return end({ error: recordError, pgid });
      const code = err.code;
      end({ error: code ? `spawn ${argv[0]} ${code}` : errText(err), pgid });
    });
    child.on('close', (code, signal) =>
      end(recordError ? { error: recordError, pgid } : { code, signal, pgid, timedOut }),
    );
    if (pgid) {
      this.groups.set(pgid, requestId);
      this.children.set(callId, pgid);
      for (const lock of this.locks.values()) {
        lock.pgids.push(pgid);
        try {
          recordGatePgids(lock.handle, lock.pgids);
        } catch (err) {
          // A group whose pgid is not in every held lock can outlive a SIGKILL of the holder
          // (design D3), so the command is never released: kill the barrier `sh` and reply from
          // `close`, once the group is gone.
          recordError = `could not record the process group: ${errText(err)}`;
          break;
        }
      }
      if (recordError) {
        signalGroup(pgid, 'SIGKILL');
        // A denied kill must not park the barrier: the closed release side reads as EOF, so the
        // barrier exits 125 without running the command.
        try {
          gate?.end();
        } catch {}
      } else {
        gate?.write('go\n');
        if (timeoutMs > 0) {
          timeout = setTimeout(() => {
            timedOut = true;
            killGroups([pgid]).catch(() => {});
          }, timeoutMs);
        }
      }
    }
  }

  // Reap the groups a dead holder recorded before taking the gate lock (design D3): SIGTERM, then
  // SIGKILL by this event's deadline. The reply is asynchronous, so an ended event is checked again
  // after the reap; every throw is replied, because onMessage does not catch this promise.
  async onLockAcquire({ requestId, callId, dir }) {
    const reply = (m) => this.post({ type: 'lock.response', requestId, callId, ...m });
    try {
      if (!this.isActive(requestId)) return reply({ error: 'the event has ended' });
      const stale = staleGroups(dir, { maxAgeMs: REAP_MAX_AGE_MS }).filter((pgid) => {
        try {
          process.kill(-pgid, 0);
          return true;
        } catch {
          return false; // gone (ESRCH) or not ours (EPERM)
        }
      });
      if (stale.length) {
        const holder = [...this.pending.values()].find((p) => p.requestId === requestId && p.ctx);
        const deadline = holder?.ctx?.deadline;
        const cleanupDeadline = Number.isFinite(deadline) ? deadline : this.clock.now() + 2000;
        await killGroups(stale, { cleanupDeadline, confirmUntil: cleanupDeadline, clock: this.clock });
        if (this.dead || !this.isActive(requestId)) return reply({ error: 'the event has ended' });
        if (stale.some(groupAlive)) return reply({ lockId: null });
      }
      let handle;
      try {
        handle = acquireGateLock(dir);
      } catch (err) {
        return reply({ error: errText(err) });
      }
      if (!handle) return reply({ lockId: null });
      const lockId = ++idCounter;
      this.locks.set(lockId, { handle, requestId, pgids: [] });
      return reply({ lockId });
    } catch (err) {
      return reply({ error: errText(err) });
    }
  }

  onLockRelease({ requestId, callId, lockId }) {
    const lock = this.locks.get(lockId);
    this.locks.delete(lockId);
    let error;
    try {
      lock?.handle.release();
    } catch (err) {
      error = errText(err);
    }
    this.post({ type: 'lock.released', requestId, callId, error });
  }

  blockCallback(kind, requestId) {
    if (this.dead) return Promise.resolve(false);
    return this.request(kind, requestId, null, { type: kind }).then(
      () => true,
      () => false,
    );
  }

  // Kill the groups this generation started (optionally one request's), then release its locks.
  async cleanup({ requestId, cleanupDeadline } = {}) {
    const mine = (r) => requestId === undefined || r === requestId;
    const pgids = [...this.groups].filter(([, r]) => mine(r)).map(([p]) => p);
    await killGroups(pgids, { cleanupDeadline, clock: this.clock });
    const survivors = new Set(pgids.filter(groupAlive));
    for (const p of pgids) if (!survivors.has(p)) this.groups.delete(p);
    for (const [id, lock] of this.locks) {
      if (!mine(lock.requestId)) continue;
      // A group that survived SIGKILL (a process stuck in the kernel) keeps its lock held: the lock
      // is never released before its groups are gone (design D3).
      if (lock.pgids.some((p) => survivors.has(p))) continue;
      this.locks.delete(id);
      try {
        lock.handle.release();
      } catch {}
    }
  }

  // End this generation: terminate, kill its groups, release its locks, fail what is pending.
  retire(reason, { cleanupDeadline } = {}) {
    if (this.retiring) return this.retiring;
    this.dead = true;
    this.pool.remove(this);
    this.retiring = (async () => {
      try {
        await this.worker.terminate();
      } catch {}
      await this.cleanup({ cleanupDeadline });
      generations.delete(this.gen);
      for (const p of this.pending.values()) p.reject(new Error(`worker ended: ${reason}`));
      this.pending.clear();
      this.onLoad?.(new Error(`worker ended: ${reason}`));
      this.pool.wake();
    })();
    return this.retiring;
  }

  crash(err) {
    if (!this.dead) this.retire(errText(err)).then(() => this.pool.replenish());
  }
}

export function terminateWorker(gen, opts) {
  const rec = generations.get(gen);
  return rec ? rec.retire('terminated', opts) : Promise.resolve();
}

class HandlerPool {
  constructor(toolDir, tool, loadBudgetMs, clock, createWorker) {
    this.toolDir = toolDir;
    this.tool = tool;
    this.loadBudgetMs = loadBudgetMs;
    this.clock = clock;
    // Builds one worker of a generation. Tests replace it to make the Worker constructor fail.
    this.createWorker =
      createWorker ??
      ((gen) =>
        new Worker(ENTRY, {
          workerData: { handlerPath: join(toolDir, 'handler.mjs'), workerGen: gen },
          stdout: true,
          stderr: true,
        }));
    this.workers = [];
    this.waiters = [];
    this.closed = false;
  }

  spawnWorker(budgetMs = this.loadBudgetMs) {
    try {
      const rec = new WorkerRecord(this, budgetMs);
      this.workers.push(rec);
      return rec;
    } catch (err) {
      // The constructor registered its generation before building the worker, so drop that record.
      generations.delete(genCounter);
      throw err;
    }
  }

  remove(rec) {
    this.workers = this.workers.filter((w) => w !== rec);
  }

  wake() {
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }

  replenish() {
    if (this.closed || this.workers.length) return;
    let rec;
    try {
      rec = this.spawnWorker();
    } catch {
      // A pool that cannot build a worker stays short; the next acquire reports the failure.
      return;
    }
    rec.ready.then(
      () => rec.refresh(),
      () => {},
    );
  }

  async acquire(ctx) {
    for (;;) {
      if (this.closed) throw new Error('the handler was closed');
      if (ctx.signal?.aborted) throw new Error('no worker was free before the deadline');
      const free =
        this.workers.find((w) => !w.dead && w.busy === null && w.loaded) ??
        this.workers.find((w) => !w.dead && w.busy === null);
      const rec =
        free ??
        (this.workers.length < POOL_SIZE
          ? this.spawnWorker(Math.min(this.loadBudgetMs, (ctx.deadline ?? Infinity) - this.clock.now()))
          : null);
      if (rec) {
        rec.busy = 'reserved';
        rec.refresh();
        try {
          await untilAborted(rec.ready, ctx.signal, 'no worker was ready before the deadline');
        } catch (err) {
          this.unreserve(rec);
          if (ctx.signal?.aborted) throw err;
          throw new Error(`the handler did not load: ${errText(err)}`);
        }
        return rec;
      }
      await untilAborted(
        new Promise((resolve) => this.waiters.push(resolve)),
        ctx.signal,
        'no worker was free before the deadline',
      );
    }
  }

  unreserve(rec) {
    if (rec.busy !== 'reserved') return;
    rec.busy = null;
    rec.refresh();
    this.wake();
  }

  async handle(event, ctx, { cleanupDeadline } = {}) {
    const rec = await this.acquire(ctx);
    if (ctx.signal?.aborted) {
      this.unreserve(rec);
      throw new Error('no worker was ready before the deadline');
    }
    const requestId = ++idCounter;
    rec.busy = requestId;
    const onAbort = () => rec.retire('deadline', { cleanupDeadline }).then(() => this.replenish());
    ctx.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await rec.request('event', requestId, ctx, { type: 'event', event, context: contextData(ctx) });
    } finally {
      ctx.signal?.removeEventListener('abort', onAbort);
      if (rec.dead) await rec.retiring;
    }
  }

  async runProof(name, ctx) {
    let rec =
      this.workers.find((w) => !w.dead && w.loaded && w.busy === null) ?? this.workers.find((w) => !w.dead && w.loaded);
    if (!rec) {
      rec = this.workers.length < POOL_SIZE ? this.spawnWorker() : this.workers[0];
      await untilAborted(rec.ready, ctx.signal, 'timed out');
    }
    if (ctx.signal?.aborted) throw new Error('timed out');
    const requestId = ++idCounter;
    const onAbort = () => {
      const p = rec.finish('proof', requestId);
      if (!p) return;
      p.reject(new Error('timed out'));
      if (rec.busy === null && !rec.pending.size) rec.retire('proof deadline').then(() => this.replenish());
      else rec.cleanup({ requestId }).catch(() => {});
    };
    ctx.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await rec.request('proof', requestId, ctx, { type: 'proof', name, context: contextData(ctx) });
    } finally {
      ctx.signal?.removeEventListener('abort', onAbort);
    }
  }

  async close({ cleanupDeadline } = {}) {
    this.closed = true;
    await Promise.all(this.workers.map((w) => w.retire('closed', { cleanupDeadline })));
  }
}

// Start the first worker of a handler pool and return its proxy Handler once the worker reports
// `loaded`. Rejects when the handler is still loading after loadBudgetMs, or fails to load.
export async function startWorker(
  toolDir,
  { loadBudgetMs = 2000, tool = basename(toolDir), createWorker, clock = realClock() } = {},
) {
  const pool = new HandlerPool(toolDir, tool, loadBudgetMs, clock, createWorker);
  const rec = pool.spawnWorker();
  rec.busy = 'reserved';
  let meta;
  try {
    meta = await rec.ready;
  } catch (err) {
    await rec.retire('load');
    throw err;
  }
  rec.busy = null;
  rec.refresh();
  const proofs = {};
  for (const name of meta.proofs) proofs[name] = (ctx) => pool.runProof(name, ctx);
  return {
    name: meta.name,
    tool,
    events: meta.events,
    timeouts: meta.timeouts,
    manual: meta.manual,
    proofs,
    handle: (event, ctx, internal) => pool.handle(event, ctx, internal),
    close: (opts) => pool.close(opts),
    workerGens: () => pool.workers.map((w) => w.gen),
  };
}
