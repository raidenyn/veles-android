// Generated from modules/verify-gate/src/verify-gate/lib/run.mts by scripts/build.mts. Do not edit.
// Runs the verify command (design D5 "Every run", D3 "Cleanup"). The process is started through the
// injected `spawn` (the supervisor's `context.spawn` in a worker), which puts it in its own process
// group and sends the group SIGTERM when its `signal` aborts. runCommand owns the schedule after
// that: SIGKILL to the group after min(5 s, cleanupDeadline - now - 1 s), counted from the SIGTERM
// and not cancelled when the leader exits, and it resolves only once the group is empty.

const KILL_AFTER_MS = 5000;
const CONFIRM_MS = 1000;
const POLL_MS = 50;
const MAX_TIMER_MS = 2 ** 31 - 1;

// The real clock, built per call so a test that replaces Date.now or the timer functions is seen.
const realClock = () => ({ now: Date.now, setTimer: setTimeout, clearTimer: clearTimeout });

const sleep = (ms, clock) => new Promise((r) => clock.setTimer(() => r(), ms));
const errText = (err) => (err instanceof Error ? err.message : String(err));

function groupAlive(pgid) {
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

// Waits until the group is empty. `killStart` is when SIGTERM went out (null after a normal exit,
// in which case leftover members get SIGTERM now). The wait is bounded by the cleanup deadline, or
// by 1 s after SIGKILL when that is later, so a member the kernel cannot reap never hangs the gate.
async function settleGroup(pgid, killStart, cleanupDeadline, clock) {
  if (!groupAlive(pgid)) return;
  if (killStart === null) {
    killStart = clock.now();
    signalGroup(pgid, 'SIGTERM');
  }
  const room = Number.isFinite(cleanupDeadline) ? cleanupDeadline - killStart - CONFIRM_MS : KILL_AFTER_MS;
  const killAt = killStart + Math.max(0, Math.min(KILL_AFTER_MS, room));
  const giveUpAt = Math.max(
    killAt + CONFIRM_MS,
    Number.isFinite(cleanupDeadline) ? cleanupDeadline : killAt + KILL_AFTER_MS,
  );
  let killed = false;
  while (groupAlive(pgid) && clock.now() < giveUpAt) {
    if (!killed && clock.now() >= killAt) {
      signalGroup(pgid, 'SIGKILL');
      killed = true;
      continue;
    }
    await sleep(Math.max(1, Math.min(POLL_MS, killed ? POLL_MS : killAt - clock.now())), clock);
  }
}

// The last `maxBytes` of the output, then its last `tailLines` lines. stdout comes before stderr,
// because the supervisor's spawn keeps the two streams apart.
function tailOf(stdout, stderr, maxBytes, tailLines) {
  let text = stdout && stderr && !stdout.endsWith('\n') ? `${stdout}\n${stderr}` : `${stdout}${stderr}`;
  const buf = Buffer.from(text, 'utf8');
  if (buf.length > maxBytes) text = buf.subarray(buf.length - maxBytes).toString('utf8');
  const lines = text.split('\n');
  const endsWithNewline = lines.at(-1) === '';
  if (endsWithNewline) lines.pop();
  const kept = lines.slice(-tailLines).join('\n');
  return endsWithNewline && kept ? `${kept}\n` : kept;
}

function stopWith(state, ctl, why, clock) {
  if (state.reason) return;
  state.reason = why;
  state.killStart = clock.now();
  ctl.abort(new Error(why));
}

// The run's time budget: the smaller of the timeout and the time left before the hook deadline.
function runLimit(timeoutMs, deadline, clock) {
  return Math.min(
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : Infinity,
    Number.isFinite(deadline) ? deadline - clock.now() : Infinity,
  );
}

function startTimer(stop, limit, clock) {
  return Number.isFinite(limit)
    ? clock.setTimer(() => stop('timeout'), Math.min(MAX_TIMER_MS, Math.max(0, limit)))
    : null;
}

const spawnTimeoutMs = (limit) => (Number.isFinite(limit) ? Math.max(1, Math.ceil(limit)) : undefined);

async function spawnResult(spawn, argv, opts) {
  try {
    return { res: await spawn(argv, opts), spawnError: null };
  } catch (err) {
    return { res: null, spawnError: `could not start ${argv?.[0]}: ${errText(err)}` };
  }
}

function exitKindOf(spawnError, reason, res) {
  if (spawnError !== null) return 'spawn-error';
  if (reason === 'aborted') return 'aborted';
  if (reason === 'timeout') return 'timeout';
  if (res.signal) return 'signal';
  return 'exit';
}

export async function runCommand({
  spawn,
  argv,
  cwd,
  env,
  timeoutMs,
  signal,
  deadline,
  cleanupDeadline,
  maxBytes = 1048576,
  tailLines = 60,
  clock = realClock(),
}) {
  const ctl = new AbortController();
  const state = { reason: null, killStart: null };
  const stop = (why) => stopWith(state, ctl, why, clock);
  const limit = runLimit(timeoutMs, deadline, clock);
  const timer = startTimer(stop, limit, clock);
  const onAbort = () => stop('aborted');
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });

  const { res, spawnError } = await spawnResult(spawn, argv, {
    cwd,
    env,
    signal: ctl.signal,
    maxBytes,
    timeoutMs: spawnTimeoutMs(limit),
  });
  clock.clearTimer(timer);
  signal?.removeEventListener('abort', onAbort);
  if (res?.timedOut && !state.reason) {
    state.reason = 'timeout';
    state.killStart = clock.now();
  }
  if (res?.pgid) await settleGroup(res.pgid, state.killStart, cleanupDeadline, clock);

  const exitKind = exitKindOf(spawnError, state.reason, res);
  return {
    code: res?.code ?? null,
    exitKind,
    signal: res?.signal ?? null,
    timedOut: exitKind === 'timeout',
    spawnError,
    tail: res ? tailOf(res.stdout ?? '', res.stderr ?? '', maxBytes, tailLines) : '',
  };
}
