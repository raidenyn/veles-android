// Generated from modules/superspec-guards/src/superspec-guards/lib/children-close.mts by scripts/build.mts. Do not edit.
// The writable-child guard's pure session transforms (design D4, D6, D6c): the close rules, the
// cascade and the `known` and `ended` upkeep. Each returns the state it was given when nothing
// changes, so the locked operation writes nothing then.
import { CHILD_CAP } from './session.mjs';

/** Age over which an entry is dropped: 3 hours, above the 2-hour longest host timeout (rule 5). */
export const MAX_CHILD_AGE_MS = 10_800_000;
const ROOT = 'main';

export const isText = (v) => typeof v === 'string' && v !== '';
export const textList = (v) => (Array.isArray(v) ? v.filter(isText) : []);
const capped = (list) => (list.length > CHILD_CAP ? list.slice(list.length - CHILD_CAP) : list);

// A child's id: its own, else the one `known` holds for its call id (a failed foreground call).
function childId(entry, known) {
  if (isText(entry.id)) return entry.id;
  const match = known.find((child) => child.callId === entry.callId && isText(child.id));
  return match?.id;
}

// Every entry whose starter is a closed child's id closes too, repeated until none does.
function cascade(kept, closed, known) {
  const seeds = new Set(closed.map((entry) => childId(entry, known)).filter(isText));
  seeds.delete(ROOT);
  let rest = kept;
  for (;;) {
    const next = rest.filter((entry) => seeds.has(entry.starter));
    if (next.length === 0) return rest;
    rest = rest.filter((entry) => !seeds.has(entry.starter));
    for (const entry of next) {
      const id = childId(entry, known);
      if (id !== undefined && id !== ROOT) seeds.add(id);
    }
  }
}

/** Close the entries `match` selects, with the cascade when `withCascade` (rules 1, 3, 4, 4b). */
export function closeWhere(state, match, withCascade) {
  const children = state.children ?? [];
  const closed = children.filter(match);
  if (closed.length === 0) return state;
  const kept = children.filter((entry) => !closed.includes(entry));
  return { ...state, children: withCascade ? cascade(kept, closed, state.known ?? []) : kept };
}

/** Record a seen child end; a `notice` is kept over a `turn`, and an unchanged list is the same state. */
export function addEnded(state, id, by) {
  const ended = state.ended ?? [];
  const seen = ended.find((item) => item.id === id);
  if (seen !== undefined && (seen.by === by || seen.by === 'notice')) return state;
  return { ...state, ended: capped([...ended.filter((item) => item.id !== id), { id, by }]) };
}

/** Rule 4: a finished notice closes the entry with that id, with the cascade, and is remembered. */
export function noticeEnd(state, id) {
  return addEnded(
    closeWhere(state, (entry) => entry.id === id, true),
    id,
    'notice',
  );
}

/** Mark the open entries the interim notices name as waiting; they add nothing to `ended`. */
export function markWaiting(state, ids) {
  const children = state.children ?? [];
  const marks = (entry) => entry.waiting !== true && isText(entry.id) && ids.includes(entry.id);
  if (!children.some(marks)) return state;
  return { ...state, children: children.map((entry) => (marks(entry) ? { ...entry, waiting: true } : entry)) };
}

/** Rule 5: drop entries older than the maximum age. */
export function dropExpired(state, now) {
  return closeWhere(state, (entry) => now - entry.startedAt > MAX_CHILD_AGE_MS, false);
}

// Rule 3: a root-started background entry that is not waiting closes when the list no longer has it
// (an id-less one: when the list is empty).
const unlisted = (entry, ids) =>
  entry.background === true &&
  entry.waiting !== true &&
  (isText(entry.id) ? !ids.includes(entry.id) : ids.length === 0);

/**
 * Rules 3 and 3b at a root `turn.end`: root-started entries begun before `limit` close when they never
 * recorded `background`, and, only when the host gave `backgroundIds`, when that list leaves them out.
 */
export function rootTurnEnd(state, backgroundIds, limit) {
  const early = (entry) => entry.starter === ROOT && entry.startedAt < limit;
  const next = closeWhere(state, (entry) => early(entry) && entry.background !== true, false);
  if (backgroundIds === undefined) return next;
  return closeWhere(next, (entry) => early(entry) && unlisted(entry, backgroundIds), true);
}

/**
 * Rules 2 and 3a at the `turn.end` of subagent context `agent`: a subagent-started entry with that id,
 * and the shell and id-less entries that context started, close; the end is remembered as a `turn`.
 */
export function childTurnEnd(state, agent) {
  const own = closeWhere(state, (entry) => entry.starter !== ROOT && entry.id === agent, false);
  const started = closeWhere(
    own,
    (entry) => entry.starter === agent && (entry.shell === true || !isText(entry.id)),
    false,
  );
  return addEnded(started, agent, 'turn');
}

/** Whether a launch id was already seen ending: a `notice` for any entry, a `turn` for a subagent's. */
export function endedBefore(state, id, starter) {
  return (state.ended ?? []).some((item) => item.id === id && (item.by === 'notice' || starter !== ROOT));
}

/** Patch the entry with this call id. */
export function patchEntry(state, callId, patch) {
  const children = (state.children ?? []).map((entry) => (entry.callId === callId ? { ...entry, ...patch } : entry));
  return { ...state, children };
}

/** Give the known child of this call id its id, adding it when `known` lost it. */
export function knownWithId(state, entry, id) {
  const known = state.known ?? [];
  const index = known.findIndex((child) => child.callId === entry.callId);
  if (index >= 0 && known[index]?.id === id) return state;
  if (index < 0) return { ...state, known: capped([...known, { callId: entry.callId, role: entry.role, id }]) };
  return { ...state, known: known.map((child, i) => (i === index ? { ...child, id } : child)) };
}

/** Record a new entry, its `known` item and, for a continuation, forget the target's end. */
export function addEntry(state, entry) {
  const target = entry.continued === true ? entry.id : undefined;
  const others = (state.known ?? []).filter((child) => target === undefined || child.id !== target);
  const item = { callId: entry.callId, role: entry.role, ...(target === undefined ? {} : { id: target }) };
  const ended = (state.ended ?? []).filter((end) => end.id !== target);
  return {
    ...state,
    children: capped([...(state.children ?? []), entry]),
    known: capped([...others, item]),
    ended,
  };
}

/** Remove a start the gates denied, with its `known` item. */
export function removeEntry(state, callId) {
  const next = closeWhere(state, (entry) => entry.callId === callId, false);
  if (next === state) return state;
  return { ...next, known: (next.known ?? []).filter((child) => child.callId !== callId) };
}
