// Generated from modules/rule-engine/src/rule-engine/lib/plugin-calls.mts by scripts/build.mts. Do not edit.
// How the engine calls the plug-ins' guards (design D4). A hook that throws counts as no answer and
// does not stop the other plug-ins; `undo`, `denied` and `close` failures are dropped.

async function quietly(run) {
  try {
    await run?.();
  } catch {}
}

async function answer(run) {
  try {
    return (await run?.()) ?? null;
  } catch {
    return null;
  }
}

const hook = (call, name, event) => {
  const method = call.guard[name];
  return method === undefined ? undefined : () => method.call(call.guard, call.ctx, event);
};

/** The first deny in tool order, after `undo` for the plug-ins before it and `denied` for those after. */
export async function guardBefore(calls, event) {
  for (let i = 0; i < calls.length; i++) {
    const deny = await answer(hook(calls[i], 'before', event));
    if (deny === null) continue;
    for (const earlier of calls.slice(0, i)) await quietly(hook(earlier, 'undo', event));
    for (const later of calls.slice(i + 1)) await quietly(hook(later, 'denied', event));
    return deny;
  }
  return null;
}

/** Every guard's `after`, whatever the call's outcome; the notices joined with one blank line. */
export async function guardAfter(calls, event) {
  const notices = [];
  for (const call of calls) {
    const found = await answer(hook(call, 'after', event));
    if (found !== null) notices.push(found.context);
  }
  return notices.length === 0 ? null : { context: notices.join('\n\n') };
}

export async function guardClose(calls, event) {
  for (const call of calls) await quietly(hook(call, 'close', event));
}

export async function guardUndo(calls, event) {
  for (const call of calls) await quietly(hook(call, 'undo', event));
}
