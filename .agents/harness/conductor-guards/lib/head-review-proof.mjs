// Generated from modules/execution/src/conductor-guards/lib/head-review-proof.mts by scripts/build.mts. Do not edit.
// The built-in `head-review` proof of the handler (spec "Built-in head-review proof", design D5, D6,
// D11): one check per distinct PR the gated segments name, run in parallel through a runner that is
// given or wraps the supervisor's `ctx.spawn`. The worker
// never starts a process itself.
import { checkHeadReview, HEAD_REVIEW, RECOVERY_NO_PR } from './head-review.mjs';
import { readTarget } from './selector.mjs';

const MAX_BYTES = 1048576;
// The runner settles this long after its timeout even if the child has not closed.
const SETTLE_MS = 100;
// The check ends this long before the proof cutoff, so its own text arrives first and its cleanup fits.
const CHECK_RESERVE_MS = 1100;
const NO_RUNNER = 'no process runner in this host';

// The real clock, built per call so a test that replaces Date.now or the timer functions is seen.
const realClock = () => ({ now: Date.now, setTimer: setTimeout, clearTimer: clearTimeout });

const failure = (text) => `${HEAD_REVIEW}: ${text}\n${RECOVERY_NO_PR}`;
const errText = (error) => (error instanceof Error ? error.message : String(error));
const TIMED_OUT = { code: null, stdout: '', stderr: '', timedOut: true, truncated: false };
const failed = (error) => ({
  code: null,
  stdout: '',
  stderr: '',
  timedOut: false,
  truncated: false,
  error,
});

// A spawn failure as the check reads it: any missing-program text becomes `spawn <argv[0]> ENOENT`.
const spawnError = (argv, text) => (text.includes('ENOENT') ? `spawn ${argv[0]} ENOENT` : text);

// The supervisor's answer as a run result; an answer that carries an `error` did not start.
function toRunResult(argv, result) {
  if (result?.error !== undefined && result.error !== null) return failed(spawnError(argv, errText(result.error)));
  return {
    code: typeof result?.code === 'number' ? result.code : null,
    stdout: String(result?.stdout ?? ''),
    stderr: String(result?.stderr ?? ''),
    timedOut: result?.timedOut === true,
    truncated: result?.truncated === true,
  };
}

/**
 * A runner over the supervisor's spawn, bound to the checkout and the event's signal, with no prompt
 * for credentials and a 1 MiB output limit. It never rejects, and it settles on its own timer 100 ms
 * after the timeout even when the supervisor has not answered yet.
 */
export function spawnRunner(ctx, clock = realClock()) {
  return (argv, timeoutMs) => {
    let timer;
    const settle = new Promise((resolve) => {
      timer = clock.setTimer(() => resolve(TIMED_OUT), timeoutMs + SETTLE_MS);
    });
    const run = Promise.resolve()
      .then(() =>
        ctx.spawn(argv, {
          cwd: ctx.repoRoot,
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
          timeoutMs,
          signal: ctx.signal,
          maxBytes: MAX_BYTES,
        }),
      )
      .then(
        (result) => toRunResult(argv, result),
        (error) => failed(spawnError(argv, errText(error))),
      );
    return Promise.race([run, settle]).finally(() => clock.clearTimer(timer));
  };
}

// The distinct targets of the gated segments of every rule that requires `head-review`, in command
// order; the key is the selector plus the `-R` value, and an unreadable segment by its text.
function targets(segments) {
  const seen = new Map();
  for (const segment of segments) {
    const read = readTarget([...segment.gates], segment.masked, segment.original);
    const key = 'error' in read ? `error\0${read.error}` : JSON.stringify([read.selector, read.ghRepo]);
    if (!seen.has(key)) seen.set(key, read);
  }
  return [...seen.values()];
}

// One target's failure text, or null when it passes.
async function checkOne(read, runner, deadline, now) {
  if ('error' in read) return failure(read.error);
  if (runner === null) return failure(NO_RUNNER);
  const result = await checkHeadReview({
    selector: read.selector,
    ghRepo: read.ghRepo,
    runner,
    deadline,
    ciDraftPass: false,
    now,
  });
  return result.ok ? null : result.text;
}

/** The text of a check that was still running at the proof cutoff. */
export const TIMED_OUT_TEXT = failure('proof timed out');

/**
 * The `head-review` proof of a gated command: null when every PR its gated segments name is covered,
 * otherwise their failure texts in command order, blank-line separated. The engine races it against
 * `cutoff`; the check itself ends earlier, so its own text arrives first.
 */
export async function headReviewProof(segments, cutoff, runner, now) {
  try {
    const deadline = cutoff - CHECK_RESERVE_MS;
    const texts = await Promise.all(targets(segments).map((read) => checkOne(read, runner, deadline, now)));
    const failures = [...new Set(texts.filter((text) => text !== null))];
    return failures.length === 0 ? null : failures.join('\n\n');
  } catch (error) {
    return failure(`unexpected error: ${errText(error)}`);
  }
}

/** The runner of the proof: the given one, else one over the supervisor's spawn, else none. */
export function proofRunner(runner, ctx, clock) {
  if (runner !== undefined) return runner;
  const spawn = ctx.spawn;
  if (spawn === undefined) return null;
  return spawnRunner({ repoRoot: ctx.repoRoot, signal: ctx.signal, spawn }, clock);
}
