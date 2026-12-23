// Generated from modules/hook-runtime/src/hook-runtime/lib/opencode-adapter.mts by scripts/build.mts. Do not edit.
// OpenCode 2.4.1 adapter (design D2 tool kinds, D3 event mapping, child lifecycle, superseded
// results and notice channels, D5 turn-end queue). A V2 plugin `{id, setup(ctx)}`: tool hooks
// `execute.before`/`execute.after`, session hooks `prompt`/`context`, and the event stream. Handlers
// are loaded once at setup and run in workers under the supervisor (runtime.mjs, supervisor.mjs).
import { readHarnessConfig } from './config.mjs';
import { errText, HOST, isId, isObject } from './opencode-event.mjs';
import { createDispatch } from './opencode-dispatch.mjs';
import { createHooks } from './opencode-hooks.mjs';
import { createIdentity } from './opencode-identity.mjs';
import { createMarks } from './opencode-marks.mjs';
import { createRecords, detached } from './opencode-records.mjs';
import { createRuntime, failureNotice, loadHandlers } from './runtime.mjs';
import { createState } from './opencode-state.mjs';
import { showToplevel } from './state.mjs';

export { eventDeadlines, HOST, toToolEvent } from './opencode-event.mjs';
export const PLUGIN_ID = 'agent-harness-hook-runtime';
export const DISPOSE_MS = 1000;

// The environment requirements (requirements.mts) this adapter meets, live-verified on this version.
export const ADAPTER = Object.freeze({
  host: HOST,
  verified: '2.4.1',
  meets: Object.freeze([
    'deny-tool-call', // throw from execute.before
    'identify-tool-calls', // tool, args and callID; execute.after status
    'context-after-tool', // execute.after result content
    'context-on-prompt', // session hook prompt
    'block-turn-end', // session.synthetic with resume on session.execution.succeeded
    'report-compaction', // session.compaction.started
    'context-at-session-start', // system text at the session's first context hook
    'redeliver-after-compaction', // session.compaction.ended, then the next context hook
    'identify-subagents', // session.get parentID
    'track-background-work', // child sessions and their execution events
  ]),
});

function findRepoRoot(ctx) {
  const dir = [ctx?.location?.directory, ctx?.directory, ctx?.worktree].find(isId) ?? process.cwd();
  return showToplevel(dir) ?? dir;
}

async function defaultRuntime({ repoRoot, host }) {
  const { handlers, problems } = await loadHandlers(repoRoot);
  // Load problems are reported once per session.start, not on every event.
  return { ...createRuntime({ repoRoot, host, handlers }), problems };
}

export function createOpencodePlugin({
  runtimeFactory = defaultRuntime,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  adapter = ADAPTER,
  now = Date.now,
} = {}) {
  return {
    id: PLUGIN_ID,
    setup: (ctx) => setup(ctx, { runtimeFactory, setTimer, clearTimer, adapter, now }),
  };
}

// The environment setup resolves once: the host's ctx, the repo and host folders, the runtime,
// the loaded handlers, the configuration deadlines and the injected clock.
async function createHost(ctx, { runtimeFactory, setTimer, clearTimer, adapter, now }) {
  const repoRoot = findRepoRoot(ctx);
  // The folder OpenCode set this instance up for (design D2), never `ctx.worktree`, which is the
  // checkout root. Without one this instance serves every session, as before.
  const hostDir = [ctx?.location?.directory, ctx?.directory].find(isId) ?? null;
  let runtime;
  try {
    runtime = await runtimeFactory({ repoRoot, host: HOST });
  } catch (err) {
    runtime = {
      handlers: [],
      problems: [failureNotice('hook-runtime', 'setup', errText(err))],
      dispatch: async () => ({ notices: [] }),
    };
  }
  const handlers = Array.isArray(runtime.handlers) ? runtime.handlers : [];
  const handlersLoadedAt = now();
  let deadlines = {};
  try {
    const d = readHarnessConfig(repoRoot)['hook-runtime']?.deadlines;
    if (isObject(d)) deadlines = d;
  } catch {}
  return {
    ctx,
    repoRoot,
    hostDir,
    runtime,
    handlers,
    handlersLoadedAt,
    adapter,
    deadlines,
    setTimer,
    clearTimer,
    now,
  };
}
function subscribeEvents(ctx, state, hooks) {
  const controller = new AbortController();
  detached(
    (async () => {
      for await (const ev of ctx.event.subscribe({ signal: controller.signal })) {
        if (state.disposed) break;
        try {
          hooks.onEvent(ev);
        } catch {}
      }
    })(),
  );
  return controller;
}

// Stops dispatching and returns within 1 s. The supervisor keeps killing the running events'
// process groups in the background and releases their gate locks only once the groups are gone.
function createDispose(host, state, records, controller) {
  return async function dispose() {
    if (state.disposed) return;
    state.disposed = true;
    controller.abort();
    const closing = Promise.allSettled(host.handlers.map((h) => Promise.resolve().then(() => h.close?.())));
    await records.within(() => closing, DISPOSE_MS);
  };
}

async function setup(ctx, options) {
  const host = await createHost(ctx, options);
  const state = createState();
  const records = createRecords(host, state);
  const identity = createIdentity(host, state, records);
  const marks = createMarks(host, state, records, identity);
  const dispatch = createDispatch(host, state, records, identity, marks);
  const hooks = createHooks(host, state, records, identity, marks, dispatch);
  await hooks.register();
  const controller = subscribeEvents(ctx, state, hooks);
  return createDispose(host, state, records, controller);
}
