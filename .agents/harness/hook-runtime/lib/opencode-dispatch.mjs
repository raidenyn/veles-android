// Generated from modules/hook-runtime/src/hook-runtime/lib/opencode-dispatch.mts by scripts/build.mts. Do not edit.
// Dispatching: the ownership gate, handler runs and their trace, session.start, the detached
// turn-end queue and compaction, and the synthetic-message system queue. Async ordering is
// behaviour: every helper awaits where the original inline code did.
import { requirementNotice } from './requirements.mjs';
import { CALLBACK_MS, errText, eventDeadlines, HOST, JOIN, LOOKUP_MS, unique } from './opencode-event.mjs';
import { afterRootEvent, attachFinished, settle } from './opencode-children.mjs';
import { isSettledRoot } from './opencode-identity.mjs';
import { callBounded, detached } from './opencode-records.mjs';
import { sendReports } from './opencode-send.mjs';
import { failureNotice, writeTrace } from './runtime.mjs';
import { reportSessionStart } from './versions.mjs';

function background(state, sid) {
  let n = 0;
  for (const [child, parent] of state.parents) if (parent === sid && state.lifecycle.get(child) === 'running') n++;
  return n;
}

// The direct children a root turn end lists in `backgroundIds`: running ones, and settling ones
// whose own turn-end dispatch has not finished without a block (design D3). `background()` keeps
// counting running ones only.
export function listedChildren(state, sid) {
  const ids = [];
  for (const [child, parent] of state.parents) {
    if (parent === sid && (state.lifecycle.get(child) === 'running' || state.settling.has(child))) ids.push(child);
  }
  return ids;
}

export function queueSystem(state, sid, ...texts) {
  const list = state.pending.get(sid) ?? [];
  for (const t of unique(texts)) if (!list.includes(t)) list.push(t);
  if (list.length) state.pending.set(sid, list);
}

export function flush(state, sid, input) {
  const list = state.pending.get(sid);
  state.pending.delete(sid);
  if (!list?.length) return;
  const items = list.map((text) => ({ type: 'text', text }));
  if (Array.isArray(input.system)) input.system.push(...items);
  else input.system = items;
}

// A synthetic message is a visible effect: `within` defers the host call by one microtask, so the
// ownership check lives inside the callback, immediately before the call, and reports whether
// anything was sent. Nothing is sent for a session another instance owns.
async function sendSynthetic(host, records, identity, sid, text, resume) {
  let sent = false;
  const r = await records.within(() => {
    if (identity.foreignNow(sid)) return undefined;
    sent = true;
    return host.ctx.session.synthetic({ sessionID: sid, text, resume });
  }, CALLBACK_MS);
  return { r, sent };
}

// `received` is {receivedAt, hostCreatedAt?} for the trace line; receipt defaults to the start.
// The trace is a visible effect like any other: a session that turned foreign while the handler
// ran drops the dispatch silently (`null`), so every caller must return early on it. A dispose is
// not a drop: a superseded turn end still has to release its result. A root event carries the ids of
// its settled children (`finishedIds`).
export async function run(host, state, identity, sid, event, who, startedAt = host.now(), received = {}) {
  const { workDeadline, hostDeadline } = eventDeadlines(host.handlers, event, startedAt, host.deadlines);
  // The arms of this event: a dispatch-level crash after an arm still denies instead of failing open.
  const armed = new Map();
  const root = who.agentId === 'main';
  const carried = root ? attachFinished(state, who.sessionId, event) : [];
  let out;
  try {
    const merged = await host.runtime.dispatch(event, {
      sessionId: who.sessionId,
      agentId: who.agentId,
      workDeadline,
      hostDeadline,
      received,
      onArm: (handler, text) => {
        if (text === null) armed.delete(handler);
        else armed.set(handler, text);
      },
    });
    out = { ...merged, notices: Array.isArray(merged?.notices) ? merged.notices : [] };
  } catch (err) {
    const names = [...armed.keys()].sort();
    const text = names.map((name) => armed.get(name)).join(JOIN);
    out = text
      ? { notices: [], deny: `${text}${JOIN}hook-runtime failed on ${event.type}: ${errText(err)}` }
      : { notices: [failureNotice('hook-runtime', event.type, errText(err))] };
  }
  if (root) afterRootEvent(state, who.sessionId, event, carried);
  if (identity.foreignNow(sid)) return null;
  const trace = {
    event: event.type,
    processStart: performance.timeOrigin,
    receivedAt: received.receivedAt ?? startedAt,
    handlersLoadedAt: host.handlersLoadedAt,
    settledAt: host.now(),
    outcomes: out.outcomes ?? {},
  };
  if (typeof received.hostCreatedAt === 'number') trace.hostCreatedAt = received.hostCreatedAt;
  writeTrace(host.repoRoot, trace);
  // The hook's result is ready: the plugin process sends the reports from its own thread, after a
  // timer turn (design D3a). It does not wait for the host effect this result causes, and a
  // dispatch dropped as foreign above reports nothing.
  void sendReports(out.reports);
  return out;
}

export async function sessionStart(host, state, identity, sid, who, afterCompact) {
  const merged = await run(host, state, identity, sid, { type: 'session.start', host: HOST, afterCompact }, who);
  if (!merged) return; // the session turned foreign during the dispatch: nothing is queued
  // A seed can land after `run`'s check and before this caller resumes: queue nothing for a
  // session another instance owns.
  if (identity.foreignNow(sid)) return;
  // The root session start reports `harness.versions` beside the dispatch (design D2). The plugin
  // process lives on, so the first model request is never held for the send. Only an affirmative
  // settled root reports: a provisional identity may be a child whose lookup missed (design D2).
  if (isSettledRoot(state, sid, who)) {
    void reportSessionStart({
      repoRoot: host.repoRoot,
      host: HOST,
      sessionId: who.sessionId,
      agentId: who.agentId,
      afterCompact,
    });
  }
  const problems = Array.isArray(host.runtime.problems) ? host.runtime.problems : [];
  queueSystem(state, sid, merged.context, merged.notices, problems, requirementNotice(host.adapter, host.handlers));
}

// session.start runs once per session id, from the first accepted path: a hook that passed the
// gate, an event whose ownership answer was already `own`, or a retry read that answered `own`. A
// caller passes the real identity it resolved so the startup context reaches that caller's first
// context hook; when it does not, the full walk decides. A caller-local fallback identity never
// reaches here: it may dispatch its own handler but must not start a session or touch the
// compaction mark. A dispose during the identity wait suppresses the dispatch.
export function ensureStarted(host, state, identity, marks, sid, who, gen) {
  let p = state.started.get(sid);
  if (!p) {
    p = (async () => {
      // Read the generation before the identity wait for the same reason as `begin`: a correction
      // during the wait makes the awaited identity stale, and a late read would hide it.
      const at = gen ?? state.identityGen.get(sid) ?? 0;
      const resolved = who ?? (await identity.identityWithin(sid));
      if (state.disposed || identity.foreignNow(sid)) return;
      // A caller's identity generation is passed through so a corrected identity does not consume
      // the mark here.
      await sessionStart(
        host,
        state,
        identity,
        sid,
        resolved,
        marks.takeMark(sid, resolved, { persistedOnly: true, gen: at }),
      );
    })().catch(() => {});
    state.started.set(sid, p);
  }
  return p;
}

async function resolveIdentity(host, state, identity, marks, sid, deadline, gen, known) {
  if (state.disposed || identity.foreignNow(sid)) return null;
  if (!('value' in known)) return { who: { sessionId: sid, agentId: 'main' }, real: false };
  const who = known.value;
  await marks.persistDeferredMark(sid, deadline);
  if (state.disposed || identity.foreignNow(sid)) return null;
  // A real identity lets this caller start the session. Await it so the first context hook carries
  // the startup text; only the lookups above are bounded by the allowance.
  await ensureStarted(host, state, identity, marks, sid, who, gen);
  if (state.disposed || identity.foreignNow(sid)) return null;
  return { who, real: true, gen };
}

// The single ownership gate (design D3): decide, resolve the real identity, then start, then return
// it. A hook is rejected only as `foreign`; an event must be `own`. `null` means nothing is
// dispatched, including when any wait outlasted a dispose (disposal is final) or when the session
// turned foreign while an await ran (a seed or another event decided it). A hook's allowance bounds
// its ownership and identity lookups only, never a startup dispatch or an identity that is already
// settled. When the identity is still in flight at the deadline the caller gets a local
// `{sessionId, agentId: 'main'}` fallback to dispatch its own handler only: no session start and no
// compaction mark read/write happens with it.
async function begin(host, state, records, identity, marks, sid, from) {
  const deadline = from === 'hook' ? host.now() + LOOKUP_MS : undefined;
  const o = from === 'hook' ? await identity.owns(sid, { deadline }) : await identity.owns(sid, { retry: true });
  if (state.disposed || identity.foreignNow(sid)) return null;
  if (from === 'hook' ? o === 'foreign' : o !== 'own') return null;
  // The generation, the settled identity and the shared walk launch are read in one synchronous
  // block right after the ownership check. A correction that lands after the walk returned a
  // provisional identity but before this caller resumes bumps the counter; a later read would pair
  // that stale identity with the fresh generation. A correction always drops the cached identity,
  // so an identity resolved after it is covered by the fresh generation.
  const gen = state.identityGen.get(sid) ?? 0;
  // A settled real identity is used even when the caller's remaining budget is zero.
  const settled = state.identityValues.get(sid);
  const known = settled ? { value: settled } : await records.waitFor(identity.identity(sid), deadline);
  return await resolveIdentity(host, state, identity, marks, sid, deadline, gen, known);
}

// Detached turn ends: one in flight per session, a FIFO behind it, every entry runs.
export function enqueueTurnEnd(host, state, records, identity, marks, sid, received) {
  let slot = state.slots.get(sid);
  if (!slot) {
    slot = { busy: false, queue: [] };
    state.slots.set(sid, slot);
  }
  slot.queue.push({ generation: state.generations.get(sid) ?? 0, received });
  if (!slot.busy) detached(drain(host, state, records, identity, marks, sid, slot));
}

async function drain(host, state, records, identity, marks, sid, slot) {
  slot.busy = true;
  try {
    while (slot.queue.length && !state.disposed) {
      const entry = slot.queue.shift();
      try {
        await turnEnd(host, state, records, identity, marks, sid, entry, slot);
      } catch {}
    }
  } finally {
    slot.busy = false;
  }
}

function deliverSuperseded(host, state, records, identity, sid, merged, slot) {
  // A session that turned foreign after `run`'s check sends its stale notice to nobody: drop it
  // without release (accepted).
  if (identity.foreignNow(sid)) return Promise.resolve();
  // The newest superseded result is shown as a notice: only with no later turn end queued.
  const stale = typeof merged.stale === 'string' ? merged.stale : '';
  if (!state.disposed && slot.queue.length === 0 && stale) {
    return sendSynthetic(host, records, identity, sid, stale, false).then(async ({ sent }) => {
      if (!sent) return; // foreign at the host call: drop without release, as for a block
      await callBounded(merged.release, records.within);
    });
  }
  return callBounded(merged.release, records.within).then(() => undefined);
}

async function deliverCurrent(host, state, records, identity, sid, merged, event) {
  const text = unique([merged.block, merged.context, merged.notices]).join(JOIN);
  if (!text) return false;
  let resume = typeof merged.block === 'string';
  // The root's background is checked again just before delivery. A block held back for running
  // children keeps the session settling: it has not finished (design D3).
  if (resume && event.background === 0 && background(state, sid) > 0) resume = false;
  const held = typeof merged.block === 'string' && !resume;
  // Ownership is checked again immediately before the delivery, and once more inside the deferred
  // host call itself: a seed can land after `run`'s check and before the caller resumes.
  if (identity.foreignNow(sid)) return false;
  const { r, sent } = await sendSynthetic(host, records, identity, sid, text, resume);
  if (!sent) return false; // the session turned foreign at the host call: no ack and no release
  if ('value' in r && resume) {
    await callBounded(merged.ack, records.within);
    // A release-only block has no ack: settle discards its worker callback without releasing it.
    await callBounded(merged.settle, records.within);
    return true;
  }
  if ('error' in r || !resume) await callBounded(merged.release, records.within); // a timeout leaves the charge
  return held;
}

// Dispatches one queued turn end; true when the session keeps settling (a resume was sent, or a
// block was held back for its running children).
async function dispatchTurnEnd(host, state, records, identity, marks, sid, entry, slot) {
  const gate = await begin(host, state, records, identity, marks, sid, 'event');
  if (!gate || state.disposed) return false;
  // A session that turned foreign while `begin` awaited must not dispatch its turn end: no trace
  // line, no state write, no synthetic message.
  if (identity.foreignNow(sid)) return false;
  const who = gate.who;
  const event = { type: 'turn.end', host: HOST, background: background(state, sid) };
  // A root lists its running and settling children; a child's turn end lists none.
  if (who.agentId === 'main') event.backgroundIds = listedChildren(state, sid);
  // The run owns the post-dispatch ownership check: the session can also turn foreign while the
  // handler runs, and then its result is dropped with no trace line and no delivery at all.
  const merged = await run(host, state, identity, sid, event, who, host.now(), entry.received); // the budget starts at dequeue
  if (!merged) return false;
  // A newer session.execution.started supersedes this result: not delivered as a block, its
  // release is called, and its stale text may still be shown as a notice.
  if (state.disposed || (state.generations.get(sid) ?? 0) !== entry.generation) {
    await deliverSuperseded(host, state, records, identity, sid, merged, slot);
    return false;
  }
  return await deliverCurrent(host, state, records, identity, sid, merged, event);
}

// Settling ends when the dispatch finishes without keeping it, on every return and throw; a newer
// execution round owns its own settling.
async function turnEnd(host, state, records, identity, marks, sid, entry, slot) {
  let keep = false;
  try {
    keep = await dispatchTurnEnd(host, state, records, identity, marks, sid, entry, slot);
  } finally {
    if (!keep && (state.generations.get(sid) ?? 0) === entry.generation) settle(state, sid);
  }
}

export async function compact(host, state, records, identity, marks, sid) {
  const gate = await begin(host, state, records, identity, marks, sid, 'event');
  if (!gate || state.disposed) return;
  if (identity.foreignNow(sid)) return;
  const merged = await run(host, state, identity, sid, { type: 'compact', host: HOST }, gate.who);
  if (!merged || state.disposed) return;
  // A seed can land after `run`'s check and before this caller resumes: queue nothing then.
  if (identity.foreignNow(sid)) return;
  queueSystem(state, sid, merged.notices);
}

export function createDispatch(host, state, records, identity, marks) {
  return {
    begin: (sid, from) => begin(host, state, records, identity, marks, sid, from),
    run: (sid, event, who, startedAt, received) => run(host, state, identity, sid, event, who, startedAt, received),
    sessionStart: (sid, who, afterCompact) => sessionStart(host, state, identity, sid, who, afterCompact),
    ensureStarted: (sid, who, gen) => ensureStarted(host, state, identity, marks, sid, who, gen),
    enqueueTurnEnd: (sid, received) => enqueueTurnEnd(host, state, records, identity, marks, sid, received),
    compact: (sid) => compact(host, state, records, identity, marks, sid),
    queueSystem: (sid, ...texts) => queueSystem(state, sid, ...texts),
    flush: (sid, input) => flush(state, sid, input),
  };
}
