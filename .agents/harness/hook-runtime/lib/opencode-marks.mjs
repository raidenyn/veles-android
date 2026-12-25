// Generated from modules/hook-runtime/src/hook-runtime/lib/opencode-marks.mts by scripts/build.mts. Do not edit.
// The compaction mark: the one deferred write per session, setting it, and consuming it (with the
// stale path a corrected provisional identity left behind). A blocked mark store never throws.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { markFile, markPath } from './opencode-state.mjs';

// A mark write never throws into a hook: a deny must still reach the host even if the state
// folder is unwritable. A successful write under the real identity removes the mark an earlier
// provisional identity left behind, unless it is that same path: a correction that resolves to
// (sid, 'main') again must keep the mark it just wrote. Every path and file operation stays inside
// the guard.
function writeMark(host, state, sid, who) {
  if (!state.compacted.has(sid)) return;
  try {
    writeFileSync(markFile(host, who), String(host.now()));
    const stale = state.staleMarks.get(sid);
    if (stale === undefined || stale === markPath(host, who)) return;
    rmSync(stale, { force: true });
    state.staleMarks.delete(sid);
  } catch {}
}

// An undecided mark stays in memory (`unwritten`) and is persisted by the first accepted path
// (a hook, an event, an execution start, a turn end or `setMark`). Every caller shares one write
// per session, so the mark is written exactly once no matter how many accepted paths arrive. The
// identity lookup here is not bounded by a caller's allowance: a caller only races its own wait,
// so a hook that runs out of its budget cannot lose the mark, and a later accepted path never
// repeats the write. Nothing is written after a dispose, and a failed write never rejects.
export function persistDeferredMark(host, state, records, identity, sid, deadline) {
  let write = state.markWrites.get(sid);
  if (!write) {
    if (!state.unwritten.has(sid)) return Promise.resolve();
    write = (async () => {
      try {
        const who = await identity.identity(sid);
        if (state.disposed) return;
        // Another instance owns the session now: write nothing, and drop every mark it held.
        if (identity.foreignNow(sid)) {
          state.unwritten.delete(sid);
          state.compacted.delete(sid);
          state.staleMarks.delete(sid);
          return;
        }
        writeMark(host, state, sid, who);
        state.unwritten.delete(sid);
      } finally {
        state.markWrites.delete(sid);
      }
    })().catch(() => {});
    state.markWrites.set(sid, write);
  }
  return records.waitFor(write, deadline).then(() => undefined);
}

export async function setMark(host, state, records, identity, sid) {
  state.compacted.add(sid);
  const o = await identity.owns(sid, { retry: true });
  if (state.disposed) return;
  if (o === 'foreign') {
    state.compacted.delete(sid);
    state.unwritten.delete(sid);
    return;
  }
  if (o === 'undecided') {
    state.unwritten.add(sid);
    return;
  }
  // Own: persist through the one path, joining a deferred write that is already in flight.
  state.unwritten.add(sid);
  await persistDeferredMark(host, state, records, identity, sid);
}

// The mark files of the real identity and of a dropped provisional identity: both are consumed
// (unless they are the same path) and the stale entry is forgotten.
function removeMarks(host, state, sid, who, marked) {
  const own = markPath(host, who);
  const stale = state.staleMarks.get(sid);
  let found = marked;
  if (existsSync(own)) {
    found = true;
    rmSync(own, { force: true });
  }
  if (stale !== undefined && stale !== own) {
    if (existsSync(stale)) {
      found = true;
      rmSync(stale, { force: true });
    }
    state.staleMarks.delete(sid);
  }
  return found;
}

// `persistedOnly`: a mark set in this instance waits for the context hook. A mark left under an
// earlier provisional identity is consumed and removed too, unless it is this same path. `gen` is
// the identity generation the caller resolved: when the identity was corrected since, the mark is
// left for the corrected identity's next accepted path instead of being consumed under the stale
// one. A blocked mark store never throws and never skips a startup or a context flush: on any
// error the in-memory answer stands.
export function takeMark(host, state, sid, who, { persistedOnly = false, gen } = {}) {
  if (gen !== undefined && (state.identityGen.get(sid) ?? 0) !== gen) return false;
  if (persistedOnly && state.compacted.has(sid)) return false;
  const marked = state.compacted.delete(sid);
  try {
    return removeMarks(host, state, sid, who, marked);
  } catch {
    return marked;
  }
}

export function createMarks(host, state, records, identity) {
  return {
    persistDeferredMark: (sid, deadline) => persistDeferredMark(host, state, records, identity, sid, deadline),
    setMark: (sid) => setMark(host, state, records, identity, sid),
    takeMark: (sid, who, opts) => takeMark(host, state, sid, who, opts),
  };
}
