// Generated from modules/execution/src/conductor-guards/plugin.mts by scripts/build.mts. Do not edit.
// The `conductor-guards` plug-in: the foreground check and the owner claim of a conductor run, the stop
// that holds an open phase until the run mark records its hand-off, and the `head-review` proof.
import { CONDUCTOR_PHASE_OPEN, foregroundDeny } from './lib/foreground.mjs';
import { HEAD_REVIEW } from './lib/head-review.mjs';
import { headReviewProof, proofRunner, TIMED_OUT_TEXT } from './lib/head-review-proof.mjs';
import { ownedElsewhere, ownerMatches, readRunMarkWithId, readRunOwner, writeRunOwner } from './lib/run-mark.mjs';

/** The conductor phase line: the reminder that a run phase is open, counted against the stop cap. */
export const CONDUCTOR_LINE = (launchKey, phase) =>
  `Conductor run \`${launchKey}\` is in phase \`${phase}\` and has not handed it off. Go on by the schema's steps (\`openspec instructions <step> --change <name>\`) and \`openspec/decision-policy.md\`. If the phase is done, record the hand-off in the run mark as \`task-run\` says; if you are waiting for the owner, say so and end the turn. The next stop in this phase is not blocked.`;

// Whether a `tool.after` may claim the run (design D2): a successful shell call of the main context
// with a session, while the stop is listed.
function claimable(event, ctx) {
  if (event.ok !== true || ctx.agentId !== 'main' || event.tool?.kind !== 'shell') return false;
  return typeof ctx.sessionId === 'string' && ctx.sessionId !== '' && ctx.stopListed(CONDUCTOR_PHASE_OPEN);
}

// The owner claim (design D2): the session whose shell command wrote the current run mark owns the
// run. A matching record is never replaced, so a reviewer's shell call cannot take the run the task
// thread owns; a stale record, or none, is replaced by the event's session. The claim is best effort.
function claimRun(event, ctx) {
  if (!claimable(event, ctx)) return;
  const read = readRunMarkWithId(ctx.repoRoot);
  if (read === null || ownerMatches(readRunOwner(read.gitDir), read) || !ctx.live()) return;
  const owner = {
    launchKey: read.mark.launchKey,
    phase: read.mark.phase,
    mark: read.id,
    host: ctx.host,
    sessionId: ctx.sessionId,
  };
  writeRunOwner(read.gitDir, owner);
}

// Only `task-run` writes the mark and only the claim writes the owner record, so one unlocked read is
// enough. A damaged mark throws, which fails the turn end open; a run owned elsewhere is held by no
// session.
const phaseStop = {
  peek(ctx) {
    const read = readRunMarkWithId(ctx.repoRoot);
    if (read === null || ownedElsewhere(read, ctx)) return null;
    return read.mark.handoff === null ? read.mark : null;
  },
  next(_ctx, mark, _state, seen) {
    const key = `${mark.launchKey}\0${mark.phase}`;
    return seen.has(key) ? null : { key, line: CONDUCTOR_LINE(mark.launchKey, mark.phase) };
  },
};

export function createConductorGuards(options = {}) {
  return {
    guard: {
      before: async (ctx, event) => foregroundDeny(event, ctx),
      after: async (ctx, event) => {
        claimRun(event, ctx);
        return null;
      },
    },
    stops: { [CONDUCTOR_PHASE_OPEN]: phaseStop },
    proofs: {
      [HEAD_REVIEW]: {
        timedOut: TIMED_OUT_TEXT,
        check: (ctx, segments, cutoff) => {
          const clock = options.clock ?? ctx.clock;
          const runner = proofRunner(options.runner, ctx, clock);
          return headReviewProof(segments, cutoff, runner, clock.now);
        },
      },
    },
  };
}

export default createConductorGuards();
