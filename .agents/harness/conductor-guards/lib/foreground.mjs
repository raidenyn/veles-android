// Generated from modules/execution/src/conductor-guards/lib/foreground.mts by scripts/build.mts. Do not edit.
// Foreground subagents in a conductor run (spec "Foreground subagents in a conductor run", its
// ": ownership" and ": order and failure"; design D2–D6): at `tool.before` a Claude Code main agent's
// background subagent call is denied while the conductor predicate is switched on and the checkout's
// run mark is not owned by another session, so the owner sees the subagent's work in T3. The deny is a
// fixed text and no rule needs to list the predicate. A run with no owner record matching the mark is
// the caller's own, as for the conductor stop, and any failure reading the mark returns no deny: the
// existing handling then decides the call. The call is pure apart from one mark and owner read.
import { isChildTool } from './child-tool.mjs';
import { ownedElsewhere, readRunMarkWithId } from './run-mark.mjs';

/** The stop that holds a conductor-run phase open until the run mark records its hand-off. */
export const CONDUCTOR_PHASE_OPEN = 'conductor-phase-open';

/** The deny text: Claude Code's `Agent` default is background, so only the boolean `false` passes. */
export const FOREGROUND_DENY =
  'conductor-guards: a conductor run starts subagents in the foreground so the owner sees their work in T3. Make the same call again with run_in_background: false.';

/**
 * The deny for a Claude Code main agent's background subagent call in a conductor run, or null when
 * the check does not apply or the run is owned by another session. Only `run_in_background` of the
 * boolean `false` passes; a missing field, `true` or the string `"false"` is background. A damaged,
 * missing or unreadable mark returns no deny.
 */
export function foregroundDeny(event, ctx) {
  if (event.host !== 'claude-code') return null;
  if (ctx.agentId !== 'main') return null;
  if (!isChildTool(event)) return null;
  if (event.tool?.input?.run_in_background === false) return null;
  if (!ctx.stopOn(CONDUCTOR_PHASE_OPEN)) return null;
  try {
    const read = readRunMarkWithId(ctx.repoRoot);
    return read !== null && !ownedElsewhere(read, ctx) ? { deny: FOREGROUND_DENY } : null;
  } catch {
    return null;
  }
}
