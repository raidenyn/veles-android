// Generated from modules/hook-runtime/src/hook-runtime/lib/opencode-identity.mts by scripts/build.mts. Do not edit.
// Ownership (design D2 rules 0-4), the synchronous cached rechecks, and the parentID walk that
// resolves a session's real identity. Nothing here writes a mark or sends a message.
import { MAX_DEPTH } from './opencode-event.mjs';
import { isRec, detached } from './opencode-records.mjs';
import { dropForeign } from './opencode-state.mjs';

// Rule 4: hook evidence, for the session and every session on its known parent chain.
function rule4(state, records, sid) {
  return records.chain(sid).some((id) => state.hooked.has(id)) ? 'own' : 'undecided';
}

// Rule 3: the folder decides; a record without a folder is own. Cached.
function decide(host, state, records, sid, r) {
  if (!isRec(r)) return rule4(state, records, sid);
  const decision = r.directory === null || !host.hostDir || records.same(r.directory) ? 'own' : 'foreign';
  state.owned.set(sid, decision);
  if (decision === 'foreign') dropForeign(state, sid);
  return decision;
}

// A cycle or the cap: decide on this session's own record.
async function ownRecordDecision(host, state, records, sid, retry, deadline) {
  const cur = state.records.get(sid)?.result;
  if (retry && cur && !isRec(cur) && rule4(state, records, sid) === 'own') return 'own';
  return decide(
    host,
    state,
    records,
    sid,
    await (retry ? records.rereadWithin(sid, deadline) : records.recordWithin(sid, deadline)),
  );
}

// The child's own seed may have arrived while its root was read: its settled folder wins now.
function settleChild(host, state, records, sid, answer) {
  const own = state.records.get(sid)?.result;
  if (own && isRec(own) && own.directory !== null) return decide(host, state, records, sid, own);
  return answer === 'undecided' && rule4(state, records, sid) === 'own' ? 'own' : answer;
}

// The two waitFor branches of rule 2: the only part of a child decision that has to await.
async function settleFromRoot(host, state, records, sid, root, retry, deadline) {
  const wait = retry
    ? await records.waitFor(owns(host, state, records, root, { retry: true, deadline }), deadline)
    : await records.waitFor(owns(host, state, records, root, { deadline }), deadline);
  return settleChild(host, state, records, sid, 'timedOut' in wait || 'error' in wait ? 'undecided' : wait.value);
}

// Rule 2: a child whose parent is known takes its root's decision. The guards and the cycle/cap
// fallthrough stay synchronous so a cached decision is not delayed by an extra microtask.
function childDecision(host, state, records, sid, retry, deadline) {
  const own = state.records.get(sid)?.result;
  if (own && isRec(own) && own.directory !== null) return decide(host, state, records, sid, own); // rule 3
  const root = records.knownRoot(sid);
  if (root === null || root === sid) return ownRecordDecision(host, state, records, sid, retry, deadline);
  if (retry) {
    const rootRec = state.records.get(root)?.result;
    if (rootRec && !isRec(rootRec) && rule4(state, records, sid) === 'own') return 'own';
  }
  return settleFromRoot(host, state, records, sid, root, retry, deadline);
}

function decideOwn(host, state, records, sid, retry, deadline) {
  if (typeof state.parents.get(sid) === 'string') return childDecision(host, state, records, sid, retry, deadline);
  return ownRecordDecision(host, state, records, sid, retry, deadline);
}

// The detached half of `owns`: it settles the one pending promise for the key.
function startOwn(host, state, records, key, sid, retry, deadline, resolveOwn) {
  detached(
    (async () => {
      let answer;
      try {
        answer = await decideOwn(host, state, records, sid, retry, deadline);
      } catch {
        answer = 'undecided';
      }
      state.pendingOwns.delete(key);
      resolveOwn(answer);
    })(),
  );
}

// Rules 0-4 in order (design D2). `retry` uses `reread` at the dispatching events, unless rule 4
// already answers `own` from hook evidence. `deadline` is a hook's shared lookup allowance.
export function owns(host, state, records, sid, { retry = false, deadline } = {}) {
  if (!host.hostDir) return Promise.resolve('own'); // rule 0
  const cached = state.owned.get(sid); // rule 1
  if (cached) return Promise.resolve(cached);
  const key = `${sid}:${retry ? 1 : 0}`;
  const joined = state.pendingOwns.get(key);
  if (joined) {
    // While the first read is in flight, join it (it may still return a foreign Rec) only within
    // this caller's allowance. A pending retry read exists only on a settled miss, where a session
    // hooked since answers at once.
    const settled = state.records.get(sid)?.result;
    if (settled && !isRec(settled) && rule4(state, records, sid) === 'own') return Promise.resolve('own');
    return records
      .waitFor(joined, deadline)
      .then((wait) => ('timedOut' in wait || 'error' in wait ? rule4(state, records, sid) : wait.value));
  }
  let resolveOwn;
  const promise = new Promise((r) => {
    resolveOwn = r;
  });
  state.pendingOwns.set(key, promise);
  startOwn(host, state, records, key, sid, retry, deadline, resolveOwn);
  return promise;
}

// Synchronous: rule 0, a cached `own` of the session, or (for a child without its own decision)
// its root's. `hooked` alone does not count, so an event never starts a session before a hook.
export function knownOwn(host, state, records, sid) {
  if (!host.hostDir) return true;
  if (state.owned.get(sid) === 'own') return true;
  if (state.owned.has(sid)) return false;
  // A settled folder of the session itself (a seed) decides it; the root's answer is inherited
  // only while the child's own folder is unknown.
  const own = state.records.get(sid)?.result;
  if (own && isRec(own) && own.directory !== null) return records.same(own.directory);
  if (typeof state.parents.get(sid) !== 'string') return false;
  const root = records.knownRoot(sid);
  return root !== null && root !== sid && state.owned.get(root) === 'own';
}

// Synchronous cached-only ownership recheck (no lookup): a session that turned foreign while an
// earlier await ran (a `session.created` seed or another event decided it) must drop silently, with
// no block, notice, trace or state write. Hook evidence is uncached and stays own.
export function foreignNow(host, state, records, sid) {
  if (!host.hostDir) return false; // rule 0
  const decision = state.owned.get(sid);
  if (decision) return decision === 'foreign'; // rule 1
  const rec = state.records.get(sid)?.result;
  if (rec && isRec(rec) && rec.directory !== null) return !records.same(rec.directory); // rule 3
  if (typeof state.parents.get(sid) !== 'string') return false;
  const root = records.knownRoot(sid);
  if (root === null || root === sid) return false;
  if (state.owned.get(root) === 'foreign') return true;
  const rootRec = state.records.get(root)?.result;
  return !!(rootRec && isRec(rootRec) && rootRec.directory !== null && !records.same(rootRec.directory));
}

// One step of the parentID walk: the cached parent, a parent supplied while the read was pending,
// or the settled record's parent. `known: false` means the record was a miss.
async function parentOf(state, records, cur) {
  const r = await records.record(cur);
  // The settled record wins over the read this walk joined: a `session.created` seed that landed
  // while the read was pending is authoritative.
  const settled = state.records.get(cur)?.result ?? r;
  // A parent supplied by `session.created` while the read was pending wins over the record.
  const known = state.parents.get(cur);
  if (known !== undefined) return { known: true, parent: known };
  if (!isRec(settled)) return { known: false };
  const parent = settled.parentID;
  state.parents.set(cur, parent);
  return { known: true, parent };
}

// The parentID walk. A lookup error or timeout, a cycle or the depth cap makes the session a root.
// The walk always waits on the shared reads at their full budget: a caller's shorter allowance is
// raced in `identityWithin`, never applied here, so a caller-local timeout cannot be cached.
export async function walk(state, records, sid) {
  const root = { sessionId: sid, agentId: 'main' };
  const visited = new Set([sid]);
  let cur = sid;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    // A known parent resolves without a microtask; only an unknown one reads the record.
    let parent = state.parents.get(cur);
    if (parent === undefined) {
      const step = await parentOf(state, records, cur);
      if (!step.known) {
        // A miss makes the session a root; a parent or record supplied later by a retry read or a
        // seed invalidates this provisional identity.
        state.provisional.set(sid, cur);
        return root;
      }
      parent = step.parent;
    }
    if (!parent) return cur === sid ? root : { sessionId: cur, agentId: sid };
    if (visited.has(parent)) return root;
    visited.add(parent);
    cur = parent;
  }
  return root;
}

// A record that already settled as a miss (or as a root with no parent) needs no lookup: the walk's
// result is a real identity, not a pending lookup. Deriving it synchronously lets a caller whose
// allowance is spent use it (the allowance bounds lookups, not an identity that is already known),
// so the first `context` call after a reload still starts the session and consumes the mark.
function derivableIdentity(state, sid) {
  if (state.parents.has(sid)) return undefined;
  const r = state.records.get(sid)?.result;
  if (!r) return undefined;
  if (!isRec(r)) {
    state.provisional.set(sid, sid);
    return { sessionId: sid, agentId: 'main' };
  }
  return r.parentID === null ? { sessionId: sid, agentId: 'main' } : undefined;
}

// Only a real walk result (or one derivable from a settled record) is cached; a caller's local
// timeout is expressed in `begin`, never stored.
export function identity(state, records, sid) {
  if (!state.identities.has(sid)) {
    const gen = state.identityGen.get(sid) ?? 0;
    const settled = derivableIdentity(state, sid);
    if (settled) {
      state.identities.set(sid, Promise.resolve(settled));
      state.identityValues.set(sid, settled);
    } else {
      const p = walk(state, records, sid).catch(() => ({ sessionId: sid, agentId: 'main' }));
      state.identities.set(sid, p);
      // Track settlement synchronously enough for `begin` to reuse a known identity after an
      // exhausted allowance; this map never holds a caller-local fallback, and a reset identity
      // (a supplied parent) is never overwritten by the stale walk.
      p.then((who) => {
        if ((state.identityGen.get(sid) ?? 0) === gen) state.identityValues.set(sid, who);
      });
    }
  }
  return state.identities.get(sid);
}

export async function identityWithin(state, records, sid, deadline) {
  const r = await records.waitFor(identity(state, records, sid), deadline);
  return 'timedOut' in r || 'error' in r ? { sessionId: sid, agentId: 'main' } : r.value;
}

// A root proven by what this instance already settled, without a new host lookup: a known parent of
// null, or a settled record with no parent. A parent, a miss or no record proves nothing.
function settledRecordRoot(state, sid) {
  if (state.parents.has(sid)) return state.parents.get(sid) === null;
  const rec = state.records.get(sid)?.result;
  return rec !== undefined && isRec(rec) && rec.parentID === null;
}

// An identity a session-start report may use: settled at `who` for this session and not a provisional
// root derived from a missed lookup. Dispatch and ownership keep using the provisional identity; only
// a report needs an affirmative root, because a missed child lookup is indistinguishable from a root
// until the correction arrives. A seed can settle the record as a root and drop the provisional
// identity while the startup handler is pending, so the settled record also confirms a root.
export function isSettledRoot(state, sid, who) {
  if (who.agentId !== 'main' || who.sessionId !== sid) return false;
  if (state.provisional.has(sid)) return false;
  const settled = state.identityValues.get(sid);
  if (settled?.sessionId === who.sessionId && settled.agentId === who.agentId) return true;
  return settledRecordRoot(state, sid);
}

export function createIdentity(host, state, records) {
  return {
    owns: (sid, opts) => owns(host, state, records, sid, opts),
    knownOwn: (sid) => knownOwn(host, state, records, sid),
    foreignNow: (sid) => foreignNow(host, state, records, sid),
    identity: (sid) => identity(state, records, sid),
    identityWithin: (sid, deadline) => identityWithin(state, records, sid, deadline),
  };
}
