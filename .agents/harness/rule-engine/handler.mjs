// Generated from modules/rule-engine/src/rule-engine/handler.mts by scripts/build.mts. Do not edit.
// The rule-engine handler (design D2–D5): delivers rule texts at a skill, a `/<skill>` prompt or
// a successful command, denies a gated command once, denies every edit of a protected path without
// state, and keeps one ledger per agent context. It also
// keeps the session file, shared by the session's agent contexts, that records the apply flag and the
// change names the turn end reads. Outside an applying `requires` gate any failure passes the host's
// call with the manual text (design D6); a gate arms fail-closed, resolves its proofs in parallel
// under a cutoff 1.5 s before its deadline, and declares a 20 s `tool.before` budget.
import {
  blockText,
  decide,
  headReviewSegments,
  protectedDenial,
  requiredRules,
  requiresDenial,
  PROOF_RESERVE_MS,
} from './lib/deliver.mjs';
import { dirname } from 'node:path';
import { loadPlugins } from './lib/plugins.mjs';
import { bump, holdLock, readLedgerState, withLedger } from './lib/ledger.mjs';
import { guardAfter, guardBefore, guardClose, guardUndo } from './lib/plugin-calls.mjs';
import { offered, offers, setIssues } from './lib/plugin-set.mjs';
import { loadRules, ruleOptions, ruleText } from './lib/rules.mjs';
import {
  capStops,
  readSession,
  readSlot,
  SESSION_LOST,
  sessionDir,
  slotOf,
  withSession,
  withSlot,
  writeSession,
} from './lib/session.mjs';
import { stopsConfig } from './lib/stops-config.mjs';

const EVENTS = ['tool.before', 'tool.after', 'prompt', 'turn.end', 'compact', 'session.start'];
const MANUAL = 'Read the hooked rules listed in AGENTS.md (.agents/hooked-rules/) by hand at the moments they name.';
const LOST = 'the ledger lock could not be won in time';
const CONFIG = '.agents/harness.json';
// The tool's own folder, whose `rules/` holds its shipped rules in `dist/` and in the installed copy.
const TOOL_DIR = import.meta.dirname;
// The folder of the installed tools: the one above the engine's own.
const HARNESS_DIR = dirname(TOOL_DIR);
// The release's own window from the moment it is called.
const RELEASE_MS = 1000;

const issueKey = (issue) => `${issue.path}: ${issue.message}`;
// The handler's time seam: the factory's clock, else the real functions read per call.
const realClock = () => ({ now: Date.now, setTimer: setTimeout, clearTimer: clearTimeout });
const clockOf = (env) => env.clock ?? realClock();
const nowOf = (env) => (env.clock?.now ?? Date.now)();
const expired = (env, ctx) => ctx.signal.aborted || nowOf(env) >= ctx.deadline;
const isRoot = (ctx) => (ctx.agentId ?? 'main') === 'main';
// The Git-common session directory, shared by every agent context of the session in this repository's
// worktrees; it is read from the filesystem, so the handler never runs git.
const sessionOf = (ctx) => sessionDir({ repoRoot: ctx.repoRoot, host: ctx.host, sessionId: ctx.sessionId });

// A stop record id that is unique within and across dispatches; the release removes by exactly this.
let stopCounter = 0;
const newStopId = () =>
  `${process.pid}-${Date.now().toString(36)}-${stopCounter++}-${Math.random().toString(36).slice(2)}`;

const errText = (error) => (error instanceof Error ? error.message : String(error));

// One proof raced against the shared cutoff: a proof still pending becomes its `timedOut` text, and a
// rejected or synchronously throwing call becomes `<name>: <error>`. Both handlers are attached before
// the race, so a proof that settles after the cutoff can never reject unhandled.
async function raced(name, run, cutoff, timedOut) {
  const proof = Promise.resolve()
    .then(run)
    .then(
      (value) => value ?? null,
      (error) => `${name}: ${errText(error)}`,
    );
  return [name, await Promise.race([proof, cutoff.then(() => timedOut)])];
}

// The segments every applying rule that requires `name` gates, as a plug-in's proof receives them.
function gatedSegments(rules, name, command) {
  return rules
    .filter((rule) => rule.requires.includes(name))
    .flatMap((rule) =>
      headReviewSegments(rule, command).map(({ masked, original }) => ({
        gates: rule.gates.map((pattern) => pattern.regex),
        masked,
        original,
      })),
    );
}

/**
 * Resolve each distinct proof name once, in parallel, racing every call against one timer at the
 * deadline's proof reserve (design D4): a plug-in's proof when one offers the name, else the runtime's.
 * The timer is cleared once every race has settled.
 */
async function resolveAll(env, applied, names, command, ctx) {
  if (names.length === 0) return new Map();
  const clock = clockOf(env);
  const at = ctx.deadline - PROOF_RESERVE_MS;
  let timer;
  const cutoff = new Promise((resolve) => {
    timer = clock.setTimer(() => resolve(null), Math.max(0, at - clock.now()));
  });
  try {
    const { proofs } = offers(env.plugins);
    const entries = await Promise.all(
      names.map((name) => {
        const offered = proofs.get(name);
        if (offered === undefined) return raced(name, () => ctx.proof(name), cutoff, `${name}: proof timed out`);
        const pctx = contextFor(env, ctx, offered.tool, {});
        return raced(
          name,
          () => offered.proof.check(pctx, gatedSegments(applied, name, command), at),
          cutoff,
          offered.proof.timedOut ?? `${name}: proof timed out`,
        );
      }),
    );
    return new Map(entries);
  } finally {
    clock.clearTimer(timer);
  }
}

// A folder that cannot be read at all is not an invalid rule among valid siblings: it rejects, so the
// runtime emits its fail-open notice with this handler's manual. Individual file errors stay in the
// load result, so valid siblings keep delivering and the startup report names each bad file.
function loadChecked(load, ctx, options) {
  const result = load(ctx.repoRoot, options);
  const failed = result.errors.find((issue) => issue.directory);
  if (failed) throw new Error(`${failed.path} ${failed.message}`);
  return result;
}

// The session-start report of the issues this context has not been told about yet: invalid rule
// files and an invalid config section, each keyed by its path so it is reported once.
function reportText(errors) {
  const what = errors.length === 1 ? '1 issue' : `${errors.length} issues`;
  const fix = errors.length === 1 ? 'it' : 'them';
  const lines = errors.map((issue) => `- ${issueKey(issue)}`).join('\n');
  return `rule-engine: ${what} found; fix ${fix} so the rules deliver again:\n\n${lines}\n\n${MANUAL}`;
}

// The context one plug-in's hooks, stops and proofs get.
function contextFor(env, ctx, tool, view) {
  const stopOn = (name) => (view.options?.stops ?? []).includes(name);
  const part = view.part ?? { empty: () => ({}), parse: (value) => value };
  const live = () => !expired(env, ctx);
  return {
    repoRoot: ctx.repoRoot,
    host: ctx.host,
    sessionId: ctx.sessionId,
    agentId: ctx.agentId ?? 'main',
    deadline: ctx.deadline,
    receivedAt: ctx.receivedAt,
    signal: ctx.signal,
    spawn: ctx.spawn,
    clock: clockOf(env),
    live,
    stopOn,
    stopListed: (name) =>
      stopOn(name) && loadChecked(env.load, ctx, view.options).rules.some((rule) => rule.stops.includes(name)),
    session: slotOf({
      dir: () => sessionOf(ctx),
      part,
      tool,
      useSession: env.useSession,
      lock: { lock: ctx.lock, clock: env.clock },
      live,
    }),
  };
}

// The guards of the loaded plug-ins, in tool order, each with its context.
function guardCalls(env, ctx, options) {
  return env.plugins.plugins.flatMap(({ tool, plugin }) => {
    if (plugin?.guard === undefined) return [];
    return [{ tool, guard: plugin.guard, ctx: contextFor(env, ctx, tool, { options, part: plugin.session }) }];
  });
}

// The plug-ins' `record`s applied to a session: the file to write, and whether a change calls for one.
// A broken slot is replaced by a write that some change causes, never on its own.
function recordAll(plugins, file, event) {
  let next = file;
  let changed = false;
  for (const { tool, plugin } of plugins.plugins) {
    const part = plugin?.session;
    if (part?.record === undefined) continue;
    const { state, broken } = readSlot(part, file, tool);
    const recorded = part.record(state, event);
    if (recorded !== state) changed = true;
    if (recorded !== state || broken) next = withSlot(next, tool, recorded);
  }
  return { next, changed };
}

const resultOf = (value) => {
  if (value === null) return null;
  return 'deny' in value ? { deny: value.deny } : { context: value.context };
};

/**
 * A moment or a gate: decide on the ledger under its lock, then record what the call decided, and
 * keep the session-wide facts (the apply flag and the change names) that the turn end reads. The
 * deadline and abort check sits right before the write, so a result the runtime drops is not
 * recorded as delivered. A match or persistence failure rejects, so the runtime shows the manual
 * notice and the host's call still passes. Most shell events match no rule: an unlocked read of both
 * files proves that and skips both locks, so a sibling shell call cannot contend for either. A gate
 * passes the rules it matched and the proofs it resolved, so nothing is reloaded between the arming
 * and the decision.
 */
async function deliver(env, stateDir, event, ctx, options, rules, proofs) {
  const check = (ledger) => decide(rules ?? loadChecked(env.load, ctx, options).rules, ledger, event, proofs);
  const operation = (ledger, locked) => decideLocked(check(ledger), ledger, env, ctx, locked);
  const ledgerOptions = {
    live: () => !expired(env, ctx),
    lock: ctx.lock,
    clock: env.clock,
    hooks: env.ledgerHooks,
    skip: (ledger, corrupt) => skipDecision(check, env, ctx, ledger, corrupt),
  };

  // Only an intact file can prove that nothing changes: a broken one is repaired under its lock.
  const session = sessionOf(ctx);
  const ledgerPeek = readLedgerState(stateDir);
  const sessionPeek = readSession(session);
  const decision = check(ledgerPeek.ledger);
  const recorded = recordAll(env.plugins, sessionPeek.state, event);
  const ledgerChanges = ledgerPeek.corrupt || decision.ledger !== ledgerPeek.ledger;
  const sessionChanges = sessionPeek.corrupt || recorded.changed;
  if (!sessionChanges && !ledgerChanges) return resultOf(decision.result);
  if (expired(env, ctx)) return null;
  // The session holds the facts that cannot be recovered, and a ledger write lost after it only
  // delivers again, so the session is written first. The lock order is therefore session, then
  // ledger, the only order any path takes, so it cannot deadlock with a turn end that takes only the
  // session lock. An event that changes only the ledger keeps the ledger's own lost-lock behaviour.
  if (!sessionChanges) return resultOf(await withLedger(stateDir, operation, ledgerOptions));
  return writeSessionThenLedger(env, session, stateDir, event, ctx, operation, ledgerOptions);
}

// The decision a lock run records, and the ledger to write: a lost lock must not swallow a gate, and
// an expired event records nothing.
function decideLocked(decision, ledger, env, ctx, locked) {
  if (!locked) {
    // A lost lock must not swallow a gate: the runtime's failure notice names the manual. A
    // moment still returns its context, which costs at most a second delivery in that event.
    if (decision.result !== null && 'deny' in decision.result) throw new Error(LOST);
    if (expired(env, ctx)) return null;
    return { ledger, value: decision.result };
  }
  if (expired(env, ctx)) return null;
  return { ledger: decision.ledger, value: decision.result };
}

// The unlocked peek: only an intact ledger that no event would change skips the lock.
function skipDecision(check, env, ctx, ledger, corrupt) {
  if (expired(env, ctx)) return true;
  if (corrupt) return false;
  const decision = check(ledger);
  return decision.result === null && decision.ledger === ledger;
}

// The session write, then the ledger under the same liveness, in the session-then-ledger order.
async function writeSessionThenLedger(env, session, stateDir, event, ctx, operation, ledgerOptions) {
  const held = await holdLock(session, { live: () => !expired(env, ctx), lock: ctx.lock, clock: env.clock });
  try {
    // Nothing is written under a lost session lock, so the runtime shows the manual notice and both
    // files are left as they were: the rule stays undelivered and delivers at the next matching event.
    if (!held.locked) throw new Error(SESSION_LOST);
    // Recomputed under the lock: the unlocked result only decided that a lock was needed, so two
    // parallel `openspec --change` calls never lose a name and a parallel arming is not lost.
    const current = readSession(session);
    const { next, changed } = recordAll(env.plugins, current.state, event);
    // Ownership and then liveness are the last reads before the write: a lock another dispatch took
    // over rejects here, and an event that expired during the lock or the recomputation writes
    // nothing. Liveness is last so a slow ownership read cannot let an expired event write.
    if (!held.owned()) throw new Error(SESSION_LOST);
    if (expired(env, ctx)) return null;
    if (current.corrupt || changed) writeSession(session, next);
    return resultOf(await withLedger(stateDir, operation, ledgerOptions));
  } finally {
    await held.release();
  }
}

// A `requires` gate (design D2–D4) on a shell command: the applying rules and their proofs resolve
// before the ledger lock, the handler arms fail-closed first, and the whole delivery is wrapped so a
// failure after the gate matched cannot pass the command. The step-1 rules and the proof map go into
// every decision, so a rule edited between two loads cannot drop the denial.
async function gatedCommand(env, stateDir, event, ctx, options) {
  const rules = loadChecked(env.load, ctx, options).rules;
  const command = typeof event.command === 'string' ? event.command : '';
  const applied = requiredRules(rules, command);
  if (applied.length === 0) return deliver(env, stateDir, event, ctx, options);
  const names = [...new Set(applied.flatMap((rule) => rule.requires))];
  // This text is not capped: it is the last thing the agent reads if the handler dies before it
  // returns, and it names every rule the command would have checked.
  const texts = applied.map((rule) => ruleText(rule.body)).join('\n\n');
  ctx.failClosed?.(`${texts}\n\nrule-engine could not check ${names.join(', ')}; retry the command`);
  const proofs = await resolveAll(env, applied, names, command, ctx);
  const denial = requiresDenial(applied, proofs);
  try {
    const result = await deliver(env, stateDir, event, ctx, options, rules, proofs);
    if (result !== null && 'deny' in result) return result;
    return denial === null ? result : { deny: denial };
  } catch {
    // A lock that cannot be won, a lock taken over, an expired call, or a state file that cannot be
    // read or written must not pass a failing gate: the denial is returned unrecorded. When every
    // proof held the 0.2.0 fail-open still applies, and a deny-once rule matched by the same command
    // stays unrecorded, so it denies at its next matching call.
    return denial === null ? null : { deny: denial };
  }
}

// OpenCode releases a superseded block after the event has ended, so the release takes its own
// window from the moment it is called, never the event's deadline or signal. It removes exactly
// the records its block wrote; a lost lock, whether at acquisition or at the write, keeps them and
// resolves, which errs toward one missed reminder over a repeated one.
async function releaseStop(env, session, ids, lock) {
  const now = env.clock?.now ?? Date.now;
  const until = now() + RELEASE_MS;
  const remove = new Set(ids);
  try {
    await env.useSession(
      session,
      (current, owned) => {
        if (!owned) return null;
        const stops = current.stops.filter((record) => !remove.has(record.id));
        if (stops.length === current.stops.length) return null;
        return { state: { ...current, stops }, value: undefined };
      },
      { live: () => now() < until, lock, clock: env.clock },
    );
  } catch (error) {
    if (!(error instanceof Error && error.message === SESSION_LOST)) throw error;
  }
}

// A switched-on stop that a rule lists, with what its unlocked `peek` saw.

// The stops that can block this turn end, in name order: offered, switched on, listed by a rule and
// with a non-null `peek`. `peek` is read-only, so a turn end that cannot block takes no lock.
function candidates(env, ctx, options) {
  const { stops } = offers(env.plugins);
  const on = (options.stops ?? []).filter((name) => stops.has(name));
  if (on.length === 0) return [];
  const rules = loadChecked(env.load, ctx, options).rules;
  const found = [];
  for (const name of [...on].sort()) {
    const listing = rules.filter((rule) => rule.stops.includes(name));
    if (listing.length === 0) continue;
    const { tool } = stops.get(name);
    const part = env.plugins.plugins.find((entry) => entry.tool === tool)?.plugin?.session;
    const pctx = contextFor(env, ctx, tool, { options, part });
    const peeked = stops.get(name).stop.peek(pctx);
    if (peeked !== null) found.push({ name, tool, rules: listing, ctx: pctx, peeked });
  }
  return found;
}

// One candidate's part of the block: the line and rules, and the record the same write adds.
function partOf(env, candidate, file) {
  const { name, tool, rules, peeked } = candidate;
  const part = env.plugins.plugins.find((entry) => entry.tool === tool)?.plugin?.session;
  const state = part === undefined ? undefined : readSlot(part, file, tool).state;
  const seen = new Set(file.stops.filter((record) => record.stop === name).map((record) => record.key));
  const next = offers(env.plugins).stops.get(name).stop.next(candidate.ctx, peeked, state, seen);
  if (next === null) return null;
  return { text: blockText(rules, next.line), record: { stop: name, key: next.key, id: newStopId() } };
}

// The locked turn-end write: one part per stop in stop-name order, joined with one blank line, every
// record added in the same write, and the one release that removes exactly those ids.
function stopWrite(env, session, ctx, list) {
  return (file, locked) => {
    // An event that expired while its queue turn was pending passes without a block.
    if (expired(env, ctx)) return null;
    if (!locked) throw new Error(SESSION_LOST);
    const parts = list.map((candidate) => partOf(env, candidate, file)).filter((part) => part !== null);
    if (parts.length === 0) return null;
    // As for a moment, a result the runtime drops is not recorded as delivered.
    if (expired(env, ctx)) return null;
    const ids = parts.map((part) => part.record.id);
    return {
      state: { ...file, stops: capStops([...file.stops, ...parts.map((part) => part.record)]) },
      value: {
        block: parts.map((part) => part.text).join('\n\n'),
        release: () => releaseStop(env, session, ids, ctx.lock),
      },
    };
  };
}

// The turn-end stop reminder: one part per stop that has something to say, then the records. The
// decision and the write are made under the session lock alone; the ledger is never touched, so the
// stop rules stay undelivered and the next matching moment still delivers them. A lost lock throws, so
// the runtime shows the manual notice and neither a block nor a record is made; a `peek` or `next`
// that throws fails the turn end open for the same reason.
async function stop(env, event, ctx, options) {
  if (!isRoot(ctx)) return null;
  if (event.background !== 0) return null;
  const list = candidates(env, ctx, options);
  if (list.length === 0) return null;
  const session = sessionOf(ctx);
  return env.useSession(session, stopWrite(env, session, ctx, list), {
    live: () => !expired(env, ctx),
    lock: ctx.lock,
    clock: env.clock,
  });
}

// The issues this context has not been told about, as one context text; null when there are none. It
// waits until their keys can be recorded, so a lock timeout cannot show the same report twice.
function tell(env, stateDir, ctx, collect) {
  return withLedger(
    stateDir,
    (ledger, locked) => {
      if (!locked) return null;
      if (expired(env, ctx)) return null;
      const fresh = collect().filter((issue) => !ledger.reported.includes(issueKey(issue)));
      if (fresh.length === 0) return { ledger, value: null };
      const value = { context: reportText(fresh) };
      return { ledger: { ...ledger, reported: [...ledger.reported, ...fresh.map(issueKey)] }, value };
    },
    { live: () => !expired(env, ctx), lock: ctx.lock, clock: env.clock },
  ).then(resultOf);
}

// The startup diagnostic is not a moment.
function report(env, stateDir, ctx, config) {
  return tell(env, stateDir, ctx, () => [
    ...loadChecked(env.load, ctx, ruleOptions(config, offered(env.plugins))).errors,
    ...[...config.errors, ...config.unknown].map((message) => ({ path: CONFIG, message })),
    ...setIssues(env.plugins),
  ]);
}

// A plug-in that cannot be loaded opens its gates, and a session that was open when it broke gets no
// session start: the report also comes with a prompt, a call's result or a denial, once per context.
// It is extra to the answer it comes with, so a ledger that fails only drops the report.
function pluginReport(env, stateDir, ctx) {
  const issues = setIssues(env.plugins);
  if (issues.length === 0) return Promise.resolve(null);
  return tell(env, stateDir, ctx, () => issues).catch(() => null);
}

// A guard notice merged into a result: context texts joined with one blank line, and a block or a deny
// keeps its kind with the notice appended to its text.
function withNotice(result, notice) {
  if (notice === null || !('context' in notice)) return result;
  if (result === null) return notice;
  if ('deny' in result) return { deny: `${result.deny}\n\n${notice.context}` };
  if ('block' in result) return { ...result, block: `${result.block}\n\n${notice.context}` };
  return { ...result, context: `${result.context}\n\n${notice.context}` };
}

// An edit call that touches a protected path is denied, every time and without state: no ledger or
// session file is read or written, so no lock can make the denial fail.
function protectedEdit(env, event, ctx, options) {
  const files = event.files ?? [];
  if (files.length === 0) return null;
  const denial = protectedDenial(loadChecked(env.load, ctx, options).rules, files);
  return denial === null ? null : { deny: denial };
}

// `tool.before`: a denial carries the report of a plug-in that cannot be loaded; an allowed call takes
// no context, so there the report waits for its result. A denied edit reads and writes no ledger.
async function toolBefore(env, stateDir, event, ctx, options) {
  const result = await decideBefore(env, stateDir, event, ctx, options);
  if (result === null || !('deny' in result) || event.tool?.kind === 'edit') return result;
  return withNotice(result, await pluginReport(env, stateDir, ctx));
}

// Before a call: each plug-in's guard in tool order, whose first deny ends the call; then the protected
// paths of an edit call, or the gates of a shell command. A start a guard recorded and a gate then denied is taken back by its `undo`.
async function decideBefore(env, stateDir, event, ctx, options) {
  const calls = guardCalls(env, ctx, options);
  const denied = await guardBefore(calls, event);
  if (denied !== null) return denied;
  if (event.tool?.kind === 'edit') return protectedEdit(env, event, ctx, options);
  // A gate is checked on a shell command only; a read call never denies.
  if (event.tool?.kind !== 'shell') return null;
  const result = await gatedCommand(env, stateDir, event, ctx, options);
  if (result !== null && 'deny' in result) await guardUndo(calls, event);
  return result;
}

// `tool.after`: each guard's `after` whatever the call's outcome, then a successful call delivers.
async function toolAfter(env, stateDir, event, ctx, options) {
  const notice = await guardAfter(guardCalls(env, ctx, options), event);
  const delivered = event.ok === true ? await deliver(env, stateDir, event, ctx, options) : null;
  return withNotice(withNotice(delivered, notice), await pluginReport(env, stateDir, ctx));
}

// `session.start`: the guard's close first, then the compaction bump or the main context's report.
// OpenCode emits session.start for each child session too; only the main context reports.
async function sessionStart(env, stateDir, event, ctx, config) {
  await guardClose(guardCalls(env, ctx, ruleOptions(config, offered(env.plugins))), event);
  if (event.afterCompact) {
    await bump(stateDir, { signal: ctx.signal, deadline: ctx.deadline, clock: env.clock });
    return null;
  }
  if (!isRoot(ctx)) return null;
  return report(env, stateDir, ctx, config);
}

// The event switch: each event reaches its one delivery path, in the order the host sends them. The
// plug-ins' guards run first on every event but `compact`, whose repeated delivery reaches a later
// event.
async function handleEvent(env, event, ctx) {
  const stateDir = ctx?.stateDir;
  if (typeof stateDir !== 'string' || stateDir === '') return null;
  // The config section is read once per event: an invalid one switches nothing on and enables no
  // shipped rule, and the session-start report names its errors.
  const names = offered(env.plugins);
  const config = stopsConfig(ctx.config, names);
  const options = ruleOptions(config, names);
  switch (event?.type) {
    case 'compact':
      await bump(stateDir, { signal: ctx.signal, deadline: ctx.deadline, clock: env.clock });
      return null;
    case 'session.start':
      return sessionStart(env, stateDir, event, ctx, config);
    case 'tool.before':
      return toolBefore(env, stateDir, event, ctx, options);
    case 'tool.after':
      return toolAfter(env, stateDir, event, ctx, options);
    case 'prompt':
      await guardClose(guardCalls(env, ctx, options), event);
      return withNotice(await deliver(env, stateDir, event, ctx, options), await pluginReport(env, stateDir, ctx));
    case 'turn.end':
      await guardClose(guardCalls(env, ctx, options), event);
      return stop(env, event, ctx, options);
    default:
      return null;
  }
}

/**
 * The rule-engine handler; `loadRules` lets a test supply the rules it matches, `withSession` lets it
 * drive the session lock's late-takeover path without a real race, `ledgerHooks` passes the
 * ledger's test seam into its locked operation, `plugins` replaces the plug-ins and `clock` replaces
 * the real timers and readings.
 */
export function createRuleEngineHandler({
  loadRules: load = loadRules,
  withSession: useSession = withSession,
  ledgerHooks,
  clock,
  plugins,
} = {}) {
  // The set is loaded once per worker, at the first event, and kept: see design D2.
  let loaded;
  const pluginSet = (repoRoot) => {
    loaded ??= plugins === undefined ? loadPlugins(HARNESS_DIR, repoRoot) : Promise.resolve(plugins);
    return loaded;
  };
  return {
    name: 'rule-engine',
    events: [...EVENTS],
    timeouts: { 'tool.before': 20000 },
    manual: MANUAL,
    async handle(event, ctx) {
      const env = { load, useSession, ledgerHooks, clock, plugins: await pluginSet(ctx.repoRoot) };
      return handleEvent(env, event, ctx);
    },
  };
}
export default createRuleEngineHandler();
