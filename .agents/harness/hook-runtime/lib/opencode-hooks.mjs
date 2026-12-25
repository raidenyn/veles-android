// Generated from modules/hook-runtime/src/hook-runtime/lib/opencode-hooks.mts by scripts/build.mts. Do not edit.
// The host-facing surface: the four hook handlers, the event stream mapping and the session
// folder helpers. Everything here is registered once by `register` and applied synchronously.
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { HOST, isId, isObject, STREAMED, toToolEvent, unique } from './opencode-event.mjs';
import { isSubagentTool, launchFields, noteNotice, restart, settle } from './opencode-children.mjs';
import { detached } from './opencode-records.mjs';
import { supplyParent } from './opencode-state.mjs';

function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

// A native edit's relative path is relative to the session folder: the folder below the repo root.
// Real paths, so a symlinked prefix cannot break the comparison; empty when it is the root or not
// below it. A worktree-only host uses each session's record folder instead (looked up per call).
function prefixOf(host, state, folder) {
  let prefix = state.prefixes.get(folder);
  if (prefix === undefined) {
    const rel = relative(real(host.repoRoot), real(folder));
    prefix = rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : '';
    state.prefixes.set(folder, prefix);
  }
  return prefix;
}

// Native paths are relative to the session's folder: the instance's own folder, or (on a
// worktree-only host) the folder from the session's record, also via a known parent. A `patch`
// call's own text resolves there too, while its result's metadata keeps resolving against the repo
// root inside `toToolEvent`. A subagent result's
// tool.after carries `launch`, from the lifecycle state `noteLaunch` just updated.
function toolEvent(host, state, records, type, input, sid) {
  const folder = records.sessionFolder(sid);
  const event = toToolEvent(
    type,
    input,
    host.repoRoot,
    folder ? prefixOf(host, state, folder) : '',
    folder ?? host.repoRoot,
  );
  if (type === 'tool.after') launchFields(state, input, sid, event);
  return event;
}

// A subagent launch result marks the child running only if none of its own events was seen.
function noteLaunch(host, state, input) {
  if (!isSubagentTool(input.tool) || input.status !== 'completed') return;
  const meta = input.result?.metadata;
  if (!isId(meta?.sessionID) || meta.status !== 'running') return;
  if (isId(input.sessionID)) supplyParent(host, state, meta.sessionID, input.sessionID);
  if (!state.lifecycle.has(meta.sessionID)) state.lifecycle.set(meta.sessionID, 'running');
}

// The synchronous guard both tool hooks share: a usable input whose session is now hook evidence.
function toolGuard(state, input) {
  if (!isObject(input) || !isId(input.sessionID)) return undefined;
  state.hooked.add(input.sessionID);
  return input.sessionID;
}

async function toolBefore(host, state, records, identity, dispatch, input) {
  let deny;
  const sid = input?.sessionID;
  try {
    // The hook's entry time, before the ownership gate (design D6). A throwing clock is swallowed
    // with the rest of this hook, so the tool call is never failed by the timing read.
    const enteredAt = host.now();
    const id = toolGuard(state, input);
    if (!id) return;
    if (state.disposed) return;
    const gate = await dispatch.begin(id, 'hook');
    if (!gate) return;
    const merged = await dispatch.run(
      id,
      toolEvent(host, state, records, 'tool.before', input, id),
      gate.who,
      undefined,
      { receivedAt: enteredAt },
    );
    if (!merged) return; // foreign since the handler ran: no deny, no notice
    // A seed can land after `run`'s check and before this caller resumes.
    if (identity.foreignNow(id)) return;
    dispatch.queueSystem(id, merged.notices);
    // A dispose during the call does not open an armed tool.before: the deny still reaches the host.
    if (typeof merged.deny === 'string') deny = merged.deny;
  } catch {}
  // The deny itself is a visible effect: check ownership once more immediately before throwing.
  if (deny !== undefined && !identity.foreignNow(sid)) throw new Error(deny);
}

// A completed call's content carries the context and notices; a failed call cannot take content, so
// its notices go to `system` at the next context call and its context is reported as not delivered.
function appendResult(dispatch, input, merged) {
  if (input.status === 'completed' && isObject(input.result)) {
    if (!Array.isArray(input.result.content)) input.result.content = [];
    for (const text of unique([merged.context, merged.notices])) input.result.content.push({ type: 'text', text });
    return;
  }
  const lost =
    typeof merged.context === 'string'
      ? `hook-runtime: the context from tool.after of the failed ${input.tool} call was not delivered.`
      : null;
  dispatch.queueSystem(input.sessionID, merged.notices, lost);
}

async function toolAfter(host, state, records, identity, dispatch, input) {
  try {
    // The hook's entry time, before the ownership gate (design D6); inside the try so a throwing
    // clock never fails the tool call.
    const enteredAt = host.now();
    const id = toolGuard(state, input);
    if (!id) return;
    noteLaunch(host, state, input);
    if (state.disposed) return;
    const gate = await dispatch.begin(id, 'hook');
    if (!gate) return;
    const merged = await dispatch.run(
      id,
      toolEvent(host, state, records, 'tool.after', input, id),
      gate.who,
      undefined,
      { receivedAt: enteredAt },
    );
    if (!merged || state.disposed) return; // foreign since the handler ran: nothing is appended or queued
    // A seed can land after `run`'s check and before this caller resumes: nothing is appended.
    if (identity.foreignNow(id)) return;
    appendResult(dispatch, input, merged);
  } catch {}
}

async function promptHook(state, identity, dispatch, input) {
  try {
    if (!isId(input?.sessionID)) return;
    state.hooked.add(input.sessionID);
    if (state.disposed) return;
    const gate = await dispatch.begin(input.sessionID, 'hook');
    if (!gate) return;
    const text = input.prompt?.text ?? input.prompt;
    const merged = await dispatch.run(
      input.sessionID,
      { type: 'prompt', host: HOST, prompt: typeof text === 'string' ? text : '' },
      gate.who,
    );
    if (!merged) return; // foreign since the handler ran: no text is queued
    // A seed can land after `run`'s check and before this caller resumes.
    if (identity.foreignNow(input.sessionID)) return;
    dispatch.queueSystem(input.sessionID, merged.context, merged.notices);
  } catch {}
}

async function contextHook(state, identity, marks, dispatch, input) {
  try {
    const sid = toolGuard(state, input);
    if (!sid) return;
    if (state.disposed) return;
    const gate = await dispatch.begin(sid, 'hook');
    if (!gate) return;
    // A caller-local fallback identity never touches the mark: the next call with a real identity
    // delivers the compaction exactly once. The identity generation stops this call from consuming
    // the mark under an identity that was corrected after the gate resolved it.
    if (gate.real && marks.takeMark(sid, gate.who, { gen: gate.gen })) await dispatch.sessionStart(sid, gate.who, true);
    // Pending text belongs to the session's owner: a seed that made it foreign drops it instead.
    if (identity.foreignNow(sid)) return;
    dispatch.flush(sid, input);
  } catch {}
}

async function attach(target, name, fn) {
  try {
    await target.hook(name, fn);
  } catch {}
}

function seedSession(host, state, records, sid, data) {
  // A parent supplied by the stream wins over a miss-derived provisional identity, so the next
  // walk uses it; an already known parent is kept as before.
  supplyParent(host, state, sid, data.parentID);
  records.seed(sid, data);
}

function applyLifecycle(host, state, marks, dispatch, sid, type, ev) {
  switch (type) {
    case 'session.execution.started':
      state.generations.set(sid, (state.generations.get(sid) ?? 0) + 1);
      state.lifecycle.set(sid, 'running');
      restart(state, sid);
      break;
    case 'session.execution.succeeded':
      state.lifecycle.set(sid, 'idle');
      // Settling until its own turn-end dispatch finishes without a block (design D3).
      state.settling.add(sid);
      dispatch.enqueueTurnEnd(sid, {
        receivedAt: host.now(),
        hostCreatedAt: typeof ev.created === 'number' ? ev.created : undefined,
      });
      break;
    case 'session.execution.failed':
    case 'session.execution.interrupted':
      state.lifecycle.set(sid, 'idle');
      settle(state, sid);
      break;
    case 'session.inbox.enqueued':
      noteNotice(state, sid, ev.data);
      break;
    case 'session.compaction.started':
      detached(dispatch.compact(sid));
      break;
    case 'session.compaction.ended':
      detached(marks.setMark(sid));
      break;
    default:
  }
}

function startIfOwn(state, identity, marks, dispatch, sid, type) {
  // Only the dispatching events own the session. `session.execution.started` retries a miss and is
  // the only retry point here; a turn end or compaction starts a session only when rule 0 or a
  // cached decision already answers `own`. Streamed events and `session.created` never start one,
  // so they never start a session record lookup.
  if (type === 'session.execution.started') {
    detached(
      identity.owns(sid, { retry: true }).then(async (o) => {
        if (o !== 'own' || state.disposed) return;
        await marks.persistDeferredMark(sid);
        if (!state.disposed) await dispatch.ensureStarted(sid);
      }),
    );
  } else if (typeof type === 'string' && type !== 'session.created' && !STREAMED.test(type) && identity.knownOwn(sid)) {
    detached(dispatch.ensureStarted(sid));
  }
}

// Applied in arrival order, synchronously, before any await.
function onEvent(host, state, records, identity, marks, dispatch, ev) {
  const type = ev?.type;
  const data = ev?.data;
  const sid = data?.sessionID;
  if (!isId(sid)) return;
  if (type === 'session.created') seedSession(host, state, records, sid, data);
  applyLifecycle(host, state, marks, dispatch, sid, type, ev);
  startIfOwn(state, identity, marks, dispatch, sid, type);
}

export function createHooks(host, state, records, identity, marks, dispatch) {
  return {
    async register() {
      await attach(host.ctx.tool, 'execute.before', (input) =>
        toolBefore(host, state, records, identity, dispatch, input),
      );
      await attach(host.ctx.tool, 'execute.after', (input) =>
        toolAfter(host, state, records, identity, dispatch, input),
      );
      await attach(host.ctx.session, 'prompt', (input) => promptHook(state, identity, dispatch, input));
      await attach(host.ctx.session, 'context', (input) => contextHook(state, identity, marks, dispatch, input));
    },
    onEvent: (ev) => onEvent(host, state, records, identity, marks, dispatch, ev),
  };
}
