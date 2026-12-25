// Generated from modules/superspec-guards/src/superspec-guards/plugin.mts by scripts/build.mts. Do not edit.
// The `superspec-guards` plug-in: the writable-child guard, and the stop that holds a session with an
// applied change until it has finalized.
import { shellChildRole } from './lib/children.mjs';
import { applyFinished, childAfter, childBefore, childClose, childUndo } from './lib/children-state.mjs';
import { changeRoots } from './lib/git-layout.mjs';
import { finalizePending, STOP_LINE } from './lib/finalize.mjs';
import { emptyGuardState, parseGuardState, recordGuardState } from './lib/session.mjs';

const FINALIZE = 'superspec-finalize-pending';

// A stop record's key: the change name, the newest apply iteration and the verify state, NUL-separated
// so no name and number pair can spell another pair.
const finalizeStop = {
  peek: (ctx) => (ctx.session.read().applied ? true : null),
  next(ctx, _peeked, state, seen) {
    if (!state.applied) return null;
    for (const change of finalizePending(changeRoots(ctx.repoRoot), state.changes)) {
      const key = `${change.name}\0${change.iteration}\0${change.verify}`;
      if (!seen.has(key)) return { key, line: STOP_LINE(change.name) };
    }
    return null;
  },
};

export function createSuperspecGuards() {
  return {
    session: { empty: emptyGuardState, parse: parseGuardState, record: recordGuardState },
    stops: { [FINALIZE]: finalizeStop },
    guard: {
      before: async (ctx, event) => {
        const result = await childBefore(event, ctx);
        return result !== null && 'deny' in result ? { deny: result.deny } : null;
      },
      denied: (ctx, event) => applyFinished(event, ctx),
      undo: async (ctx, event) => {
        const callId = event.tool?.callId;
        if (typeof callId === 'string' && shellChildRole(event.command ?? '') !== null) await childUndo(ctx, callId);
      },
      after: async (ctx, event) => {
        const result = await childAfter(event, ctx);
        return result !== null && 'context' in result ? { context: result.context } : null;
      },
      close: async (ctx, event) => {
        await childClose(event, ctx);
      },
    },
  };
}

export default createSuperspecGuards();
