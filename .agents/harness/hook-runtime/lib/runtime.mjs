// Generated from modules/hook-runtime/src/hook-runtime/lib/runtime.mts by scripts/build.mts. Do not edit.
// Dispatch, deadlines, fail-open, result merging, handler loading and proofs (design D2, D3).
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readHarnessConfig } from './config.mjs';
import { checkTool, readLock } from './install.mjs';
import { sessionStateDir, toolStateDir } from './state.mjs';
import { startWorker } from './supervisor.mjs';
import { sendBudgetMs } from './send-budget.mjs';

export const EVENTS = Object.freeze(['tool.before', 'tool.after', 'prompt', 'turn.end', 'compact', 'session.start']);
export const RESULT_KINDS = Object.freeze({
  'tool.before': ['deny'],
  'tool.after': ['context'],
  prompt: ['context'],
  'session.start': ['context'],
  compact: [],
  'turn.end': ['block', 'context'],
});
export const DEFAULT_DEADLINE_MS = 5000;
export const CLEANUP_MS = 6000;
export const OUTPUT_MS = 1000;
export const LOAD_BUDGET_MS = 2000;
// The longest a handler report may wait for its send (design D3a).
export const REPORT_BUDGET_MS = 1000;
const MAX_REPORT_RECORDS = 32;

const KINDS = ['deny', 'block', 'context'];
const TOOL_KINDS = ['shell', 'edit', 'read', 'skill', 'other'];
const JOIN = '\n\n';
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const errText = (err) => (err instanceof Error ? err.message : String(err));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_TIMER_MS = 2 ** 31 - 1; // setTimeout fires at once above this
const positive = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, MAX_TIMER_MS) : undefined);
// A report carries records only (design D3a): each is normalized to the shape the shared writer
// reads, so one malformed record can never fail the batch. At most 32 are kept per call.

const text = (value, fallback) => (typeof value === 'string' && value !== '' ? value : (fallback ?? ''));

// A plain object of string and safe-integer values; undefined is kept for the writer to skip.
function reportFields(value) {
  if (value === undefined) return {};
  if (!isObject(value)) return null;
  const fields = {};
  for (const [key, v] of Object.entries(value)) {
    if (v === undefined || typeof v === 'string') fields[key] = v;
    else if (typeof v === 'number' && Number.isSafeInteger(Math.trunc(v))) fields[key] = Math.trunc(v);
  }
  return fields;
}

function reportRecord(raw, defaults) {
  if (!isObject(raw) || typeof raw.name !== 'string') return null;
  const fields = reportFields(raw.fields);
  if (fields === null) return null;
  const record = {
    name: raw.name,
    sessionId: text(raw.sessionId, defaults.sessionId),
    agentId: text(raw.agentId, defaults.agentId),
    host: text(raw.host, defaults.host),
    fields,
  };
  if (typeof raw.timeMs === 'number' && Number.isFinite(raw.timeMs) && raw.timeMs > 0) record.timeMs = raw.timeMs;
  return record;
}

const reportedRecords = (records, defaults) => {
  if (!Array.isArray(records)) return [];
  const valid = [];
  for (const raw of records) {
    if (valid.length === MAX_REPORT_RECORDS) break;
    const record = reportRecord(raw, defaults);
    if (record) valid.push(record);
  }
  return valid;
};
// hostCreatedAt is only a finite positive integer of milliseconds; anything else is left out (D6).
const hostTime = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : undefined);

// Appends one report while its run is open; a closed run drops it instead of growing (design D3a).
// The deadline is a whole number of milliseconds: the detached sender hands it to
// AbortSignal.timeout, which rejects a fractional delay, and a host deadline built from
// performance.timeOrigin can be fractional.
export function recordReport(run, records, now, deadline, defaults, budgetMs) {
  if (!run.open) return;
  const valid = reportedRecords(records, defaults);
  if (!valid.length) return;
  run.reports.push({ records: valid, deadlineAt: Math.min(Math.trunc(now + budgetMs), Math.trunc(deadline)) });
}

// With AGENT_HARNESS_TRACE=1, one JSON line per dispatched event in
// <hook-runtime state>/trace.jsonl (design D7): {event, processStart, hostCreatedAt?, receivedAt,
// handlersLoadedAt, settledAt, outcomes}. A skipped call has skipped? instead of handlersLoadedAt.
// Never throws.
export function writeTrace(repoRoot, record, env = process.env) {
  if (env.AGENT_HARNESS_TRACE !== '1') return;
  try {
    const dir = toolStateDir(repoRoot, 'hook-runtime');
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'trace.jsonl'), `${JSON.stringify(record)}\n`);
  } catch {}
}

export function failureNotice(name, event, reason, manual) {
  const r = String(reason ?? 'unknown error').replace(/[.\s]+$/, '');
  return `hook ${name} failed on ${event}: ${r}.${manual ? ` ${manual}` : ' Do this step by hand.'}`;
}

// The runtime's time source: `now` and the timer pair are injectable together, so a test can step
// through deadlines on a fake clock. The default timer is referenced (never unref): a handler whose
// promise never settles cannot let Node exit early.
function timer(ms, clock) {
  let id;
  const p = new Promise((resolve) => {
    id = clock.setTimer(resolve, Math.max(0, ms));
  });
  return { p, clear: () => clock.clearTimer(id) };
}

const TIMED_OUT = Symbol('timed out');

// Resolves to the promise's value, or TIMED_OUT once `until` passes.
async function within(promise, until, clock) {
  if (!Number.isFinite(until)) return promise;
  const t = timer(until - clock.now(), clock);
  try {
    return await Promise.race([promise, t.p.then(() => TIMED_OUT)]);
  } finally {
    t.clear();
  }
}

function validate(result, type) {
  if (result === null || result === undefined) return { kind: null };
  if (!isObject(result)) return { error: 'returned an invalid result' };
  const kinds = KINDS.filter((k) => result[k] !== undefined);
  if (kinds.length !== 1)
    return { error: `returned an invalid result (${kinds.length ? kinds.join(' and ') : 'no result kind'})` };
  const [kind] = kinds;
  if (!RESULT_KINDS[type].includes(kind)) return { error: `returned ${kind}, which ${type} does not accept` };
  if (typeof result[kind] !== 'string') return { error: `returned a ${kind} that is not text` };
  const out = { kind, text: result[kind] };
  if (kind === 'block' || kind === 'context') {
    if (typeof result.stale === 'string') out.stale = result.stale;
  }
  if (kind === 'block') {
    if (typeof result.ack === 'function') out.ack = result.ack;
    if (typeof result.release === 'function') out.release = result.release;
    // The supervisor's discard handle for a release-only worker callback, used on confirmed delivery.
    if (typeof result.settle === 'function') out.settle = result.settle;
  }
  return out;
}

function callQuietly(fn) {
  try {
    return Promise.resolve(fn()).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

const toolOf = (h) => h.tool ?? h.name;

// The tool kinds a handler tool declared in its tool.json `tools` key, or null for every kind.
// Anything malformed (missing, not an array, empty, an unknown kind) means every kind.
export function declaredKinds(meta) {
  if (!isObject(meta)) return null;
  const tools = meta.tools;
  if (!Array.isArray(tools) || tools.length === 0) return null;
  const kinds = [];
  for (const kind of tools) {
    if (!TOOL_KINDS.includes(kind)) return null;
    kinds.push(kind);
  }
  return kinds;
}

// Whether a handler with these declared kinds (null for every kind) wants a tool event (design D1).
// `skill` covers a skill call and a read of a skill file, whatever the event's kind.
export function wantsEvent(kinds, event) {
  if (!kinds) return true;
  if (kinds.includes(event.tool?.kind ?? 'other')) return true;
  return kinds.includes('skill') && event.skill !== undefined;
}

// Whether any installed handler tool could want a tool event (design D2). A missing or unreadable
// lock, tool.json or `tools` list means every kind, so the caller loads handlers instead of
// skipping. Returns false only when every handler tool provably excludes the event.
export function anyHandlerWants(repoRoot, event) {
  let lock;
  try {
    lock = readLock(repoRoot);
  } catch {
    return true;
  }
  for (const name of Object.keys(lock.tools)) {
    let meta;
    try {
      meta = JSON.parse(readFileSync(join(repoRoot, '.agents', 'harness', name, 'tool.json'), 'utf8'));
    } catch {
      return true;
    }
    if (!isObject(meta) || meta.handler !== true) continue;
    if (wantsEvent(declaredKinds(meta), event)) return true;
  }
  return false;
}

function stateDirFor(env, handler, { sessionId, agentId }) {
  return sessionStateDir({ repoRoot: env.repoRoot, tool: toolOf(handler), host: env.host, sessionId, agentId });
}

async function runProof(env, name, ctx = {}) {
  const owner = env.sorted.find(
    (h) => isObject(h.proofs) && Object.hasOwn(h.proofs, name) && typeof h.proofs[name] === 'function',
  );
  if (!owner) return `proof ${name} is not registered`;
  const deadline = ctx.deadline ?? env.now() + DEFAULT_DEADLINE_MS;
  let config = {};
  try {
    config = readHarnessConfig(env.repoRoot)[toolOf(owner)] ?? {};
  } catch {}
  // The proof's own signal aborts at its deadline, also when the caller passed none.
  const controller = new AbortController();
  const forward = () => controller.abort(ctx.signal.reason);
  if (ctx.signal?.aborted) forward();
  else ctx.signal?.addEventListener('abort', forward, { once: true });
  const ownerCtx = {
    ...ctx,
    repoRoot: env.repoRoot,
    host: env.host,
    deadline,
    config,
    signal: controller.signal,
    trace() {},
    // A proof never reports on behalf of the requesting event (design D3a).
    report() {},
    // A proof runs on behalf of the requesting event: it can never arm that event's deny.
    failClosed() {},
  };
  ownerCtx.proof = (n) => runProof(env, n, ownerCtx);
  try {
    ownerCtx.stateDir = stateDirFor(env, owner, ctx);
    const value = await within(Promise.resolve(owner.proofs[name](ownerCtx)), deadline, env.clock);
    if (value === TIMED_OUT) {
      controller.abort(new Error('deadline'));
      return `proof ${name} timed out`;
    }
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') return `proof ${name} returned an invalid value`;
    return value;
  } catch (err) {
    return `proof ${name} failed: ${errText(err)}`;
  } finally {
    ctx.signal?.removeEventListener('abort', forward);
  }
}

function handlerContext(env, handler, event, opts, run, controller, deadline) {
  const ctx = {
    repoRoot: env.repoRoot,
    host: env.host,
    sessionId: opts.sessionId,
    agentId: opts.agentId,
    deadline,
    signal: controller.signal,
    receivedAt:
      typeof opts.received?.receivedAt === 'number' && Number.isFinite(opts.received.receivedAt)
        ? opts.received.receivedAt
        : opts.start,
    stateDir: undefined,
    config: opts.config[toolOf(handler)] ?? {},
    trace: (outcome) => {
      if (run.open) run.traced = String(outcome);
    },
    report: (records) =>
      recordReport(
        run,
        records,
        env.now(),
        deadline,
        {
          sessionId: opts.sessionId,
          agentId: opts.agentId,
          host: env.host,
        },
        sendBudgetMs(env.processEnv ?? process.env, REPORT_BUDGET_MS),
      ),
    failClosed: (text) => {
      if (run.open && event.type === 'tool.before' && typeof text === 'string' && text !== '') {
        run.armed = text;
        opts.onArm?.(handler.name, text, 'arm');
      }
    },
  };
  const created = hostTime(opts.received?.hostCreatedAt);
  if (created !== undefined) ctx.hostCreatedAt = created;
  // The finished ctx, like the literal before: a proof sees stateDir and config too.
  ctx.proof = (name) => runProof(env, name, ctx);
  return ctx;
}

// An armed call that fails keeps its text and becomes a deny carrying the ordinary failure line.
function failResult(handler, type, run, onArm, reason) {
  const line = failureNotice(handler.name, type, reason, handler.manual);
  if (run.armed !== null) {
    const text = `${run.armed}${JOIN}${line}`;
    onArm?.(handler.name, text, 'result');
    return { result: { kind: 'deny', text }, outcome: 'failed-closed' };
  }
  return { failure: line, outcome: 'failed' };
}

function timedOutResult(handler, type, run, onArm, { deadline, t0, cleanupDeadline, workDeadline }, settled) {
  // The cleanup the abort starts is awaited separately; a late block is released, never delivered.
  const cleanup = settled.then((r) => {
    if (r.ok && isObject(r.value) && r.value.block !== undefined && typeof r.value.release === 'function') {
      return callQuietly(r.value.release);
    }
    return undefined;
  });
  return {
    ...failResult(handler, type, run, onArm, `timed out after ${Math.max(0, Math.round(deadline - t0))} ms`),
    cleanup,
    cleanupDeadline,
    spent: deadline >= workDeadline,
  };
}

async function awaitHandler(env, handler, event, opts, ctx, run, controller, times) {
  const type = event.type;
  let pending;
  try {
    ctx.stateDir = stateDirFor(env, handler, opts);
    pending = Promise.resolve(handler.handle(structuredClone(event), ctx, { cleanupDeadline: times.cleanupDeadline }));
  } catch (err) {
    pending = Promise.reject(err);
  }
  const settled = pending.then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error }),
  );
  const t = timer(times.deadline - env.now(), env.clock);
  const first = await Promise.race([settled, t.p.then(() => null)]);
  t.clear();
  run.open = false;

  if (first === null || env.now() > times.deadline) {
    controller.abort(new Error('deadline'));
    return timedOutResult(handler, type, run, opts.onArm, { ...times, workDeadline: opts.workDeadline }, settled);
  }
  if (!first.ok) return failResult(handler, type, run, opts.onArm, errText(first.error));
  const v = validate(first.value, type);
  if (v.error) {
    if (isObject(first.value) && typeof first.value.release === 'function') callQuietly(first.value.release);
    return failResult(handler, type, run, opts.onArm, v.error);
  }
  // An armed call that ends cleanly keeps only the deny it produced, if any.
  if (run.armed !== null) opts.onArm?.(handler.name, v.kind === 'deny' ? v.text : null, 'result');
  return { result: v.kind ? v : null, outcome: run.traced ?? (v.kind ? 'result' : 'null') };
}

async function runHandler(env, handler, event, opts) {
  const { workDeadline, deadlines, hostDeadline } = opts;
  const type = event.type;
  const budget = positive(handler.timeouts?.[type]) ?? positive(deadlines?.[type]) ?? DEFAULT_DEADLINE_MS;
  const t0 = env.now();
  const deadline = Math.min(t0 + budget, workDeadline);
  const cleanupDeadline = hostDeadline !== undefined ? hostDeadline - OUTPUT_MS : deadline + CLEANUP_MS - OUTPUT_MS;
  const controller = new AbortController();
  const run = { open: true, traced: undefined, armed: null, reports: [] };
  const ctx = handlerContext(env, handler, event, opts, run, controller, deadline);
  const outcome = await awaitHandler(env, handler, event, opts, ctx, run, controller, {
    deadline,
    t0,
    cleanupDeadline,
  });
  return { ...outcome, reports: run.reports };
}

function loadConfig(env) {
  try {
    return { config: readHarnessConfig(env.repoRoot) };
  } catch (err) {
    return { config: {}, configError: errText(err) };
  }
}

function collect(acc, handler, outcome) {
  acc.outcomes[handler.name] = outcome.outcome;
  if (outcome.failure) acc.notices.push(outcome.failure);
  if (outcome.spent) acc.spent = true;
  if (Array.isArray(outcome.reports) && outcome.reports.length) acc.reports.push(...outcome.reports);
  if (outcome.cleanup) {
    acc.cleanups.push(outcome.cleanup);
    acc.cleanupUntil = Math.max(acc.cleanupUntil, outcome.cleanupDeadline);
  }
  if (outcome.result) {
    acc.texts[outcome.result.kind].push(outcome.result.text);
    if (outcome.result.stale !== undefined) acc.staleTexts.push(outcome.result.stale);
    if (outcome.result.ack) acc.acks.push(outcome.result.ack);
    if (outcome.result.release) acc.releases.push(outcome.result.release);
    if (outcome.result.settle) acc.settles.push(outcome.result.settle);
  }
}

function mergeResult(acc) {
  const out = { notices: acc.notices, outcomes: acc.outcomes };
  if (acc.texts.deny.length) out.deny = acc.texts.deny.join(JOIN);
  if (acc.texts.block.length) out.block = acc.texts.block.join(JOIN);
  if (acc.texts.context.length && !out.deny) out.context = acc.texts.context.join(JOIN);
  if (acc.staleTexts.length) out.stale = acc.staleTexts.join(JOIN);
  if (acc.acks.length)
    out.ack = async () => {
      for (const fn of acc.acks) await callQuietly(fn);
    };
  if (acc.releases.length)
    out.release = async () => {
      for (const fn of acc.releases) await callQuietly(fn);
    };
  if (acc.settles.length)
    out.settle = async () => {
      for (const fn of acc.settles) await callQuietly(fn);
    };
  if (acc.reports.length) out.reports = acc.reports;
  return out;
}

// Only tool events read `tools` at all, so an unrelated dispatch never touches the key.
function dispatchWants(handler, type, event) {
  if (type !== 'tool.before' && type !== 'tool.after') return true;
  // Validate on every tool dispatch so an in-process `tools: []` or an unknown kind means every kind.
  return wantsEvent(declaredKinds(handler), event);
}

async function dispatch(env, event, { sessionId, agentId, hostDeadline, workDeadline: wd, received, onArm } = {}) {
  const type = event?.type;
  const acc = {
    notices: [...env.problems],
    outcomes: {},
    texts: { deny: [], block: [], context: [] },
    staleTexts: [],
    acks: [],
    releases: [],
    settles: [],
    cleanups: [],
    cleanupUntil: -Infinity,
    spent: false, // a timer can fire a little before now() reaches its moment
    reports: [],
  };
  if (!EVENTS.includes(type)) {
    acc.notices.push(`hook-runtime: unknown event ${JSON.stringify(type)} was ignored.`);
    return { notices: acc.notices, outcomes: acc.outcomes };
  }
  const start = env.now();
  const workDeadline = Math.min(positive(env.budgetMs) !== undefined ? start + env.budgetMs : Infinity, wd ?? Infinity);
  const { config, configError } = loadConfig(env);
  const deadlines = isObject(config['hook-runtime']?.deadlines) ? config['hook-runtime'].deadlines : {};

  for (const handler of env.sorted.filter((h) => Array.isArray(h.events) && h.events.includes(type))) {
    if (!dispatchWants(handler, type, event)) continue;
    if (configError || acc.spent || env.now() >= workDeadline) {
      const reason = configError ?? "skipped, the event's time budget was used up";
      acc.notices.push(failureNotice(handler.name, type, reason, handler.manual));
      acc.outcomes[handler.name] = 'skipped';
      continue;
    }
    const outcome = await runHandler(env, handler, event, {
      workDeadline,
      deadlines,
      config,
      hostDeadline,
      sessionId,
      agentId,
      received,
      start,
      onArm,
    });
    collect(acc, handler, outcome);
  }

  if (acc.cleanups.length) await within(Promise.allSettled(acc.cleanups), acc.cleanupUntil, env.clock);

  return mergeResult(acc);
}

// A failing close does not skip the others; the caller gets no error, because there is nothing
// useful left to do once a handler's worker is gone.
async function closeRuntime(env, opts = {}) {
  const closers = env.sorted.filter((h) => typeof h.close === 'function').map((h) => callQuietly(() => h.close(opts)));
  await Promise.allSettled(closers);
}

export function createRuntime({
  repoRoot,
  host,
  handlers = [],
  problems = [],
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  budgetMs,
  env: processEnv,
} = {}) {
  const clock = { now, setTimer, clearTimer };
  const env = { repoRoot, host, sorted: [...handlers].sort(byName), problems, now, clock, budgetMs, processEnv };
  return {
    dispatch: (event, opts) => dispatch(env, event, opts),
    proof: (name, ctx) => runProof(env, name, ctx),
    close: (opts) => closeRuntime(env, opts),
    handlers: env.sorted,
    problems,
  };
}

export async function loadHandlers(repoRoot, { loadBudgetMs = LOAD_BUDGET_MS, clock } = {}) {
  const notLoaded = (name, reason) =>
    `hook ${name} was not loaded: ${String(reason).replace(/[.\s]+$/, '')}. Do this step by hand.`;
  let lock;
  try {
    lock = readLock(repoRoot);
  } catch (err) {
    return { handlers: [], problems: [notLoaded('hook-runtime', errText(err))] };
  }
  const results = await Promise.all(
    Object.keys(lock.tools)
      .sort()
      .map(async (name) => {
        const toolDir = join(repoRoot, '.agents', 'harness', name);
        let meta;
        try {
          meta = JSON.parse(readFileSync(join(toolDir, 'tool.json'), 'utf8'));
        } catch (err) {
          return { problem: notLoaded(name, `cannot read tool.json (${errText(err)})`) };
        }
        if (meta?.handler !== true) return null;
        const issues = checkTool({ toolDir, repoRoot });
        if (issues.length) return { problem: notLoaded(name, `its copy differs from the lock: ${issues.join('; ')}`) };
        try {
          const handler = await startWorker(toolDir, { loadBudgetMs, tool: name, clock });
          // tool.json is the only source of `tools`; a `tools` export in handler.mjs is ignored.
          const kinds = declaredKinds(meta);
          if (kinds) handler.tools = kinds;
          return { handler };
        } catch (err) {
          return { problem: notLoaded(name, errText(err)) };
        }
      }),
  );
  return {
    handlers: results.filter((r) => r?.handler).map((r) => r.handler),
    problems: results.filter((r) => r?.problem).map((r) => r.problem),
  };
}
