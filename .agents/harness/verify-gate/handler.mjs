// Generated from modules/verify-gate/src/verify-gate/handler.mts by scripts/build.mts. Do not edit.
// The verify gate handler (design D5): one configured command on an edit, on a ticked task and at
// every turn end, or the fast level of `gates` on a tick and at a turn end, with the no-change
// shortcut, bounded blocks and the proofs of a pass. It runs in a hook-runtime worker;
// `context.spawn` and `context.lock` go through the supervisor. In process (tests) it falls back to
// a local spawn and the local gate lock.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readHarnessConfig } from './lib/config.mjs';
import {
  chargeBlock,
  confirmCharge,
  CONFIG_KEYS as COMMAND_KEYS,
  CONTENDED,
  DEFAULTS,
  failureKey,
  localLock,
  localSpawn,
  MANUAL,
  normalizeConfig,
  readJson,
  refundCharge,
  resolveConfig,
  runGate,
  verifyPass,
  waitLock,
} from './lib/gate.mjs';
import { commonSessionDir, writeJsonAtomic } from './lib/state.mjs';
import { detectTicks, itemCounts, matchesGlob, matchesPathGlob, suppressSeen } from './lib/triggers.mjs';
import {
  fingerprintFile,
  isEdited,
  markEdited,
  pendingFingerprints,
  sessionEdited,
  worktreeFingerprint,
} from './lib/edits.mjs';
import { hookTimeoutSeconds, isTiered, parseLevels } from './lib/levels.mjs';
import {
  chargedResult as chargedTier,
  chargeFailures,
  failingOf,
  neutralNotice,
  tickNotice,
  traceOf,
  unchargedNotice,
} from './lib/tier-blocks.mjs';
import { NEEDS_TIERS, runTier, tierProof } from './lib/tiers.mjs';
import { aggregate, runRecord, withRecords } from './lib/report.mjs';

/** Every key of either form; `check` says which ones go together. */
export const CONFIG_KEYS = Object.freeze([...COMMAND_KEYS, 'gates']);
/** Neither form's own key is required alone: a section has `command` or `gates`. */
export const REQUIRED_KEYS = Object.freeze([]);
export { failureKey, runGate };
export { normalizeTail } from './lib/gate.mjs';

const EVENTS = ['session.start', 'tool.before', 'tool.after', 'turn.end'];
const CALL_MAX_AGE_MS = 3600 * 1000; // before-images whose tool.after never came
const TICK_KEEP_MS = 24 * 3600 * 1000;
const RUN_MARGIN_MS = 1000; // the gate returns this long before the handler deadline
const CLEANUP_MS = 5000;
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const HERE = dirname(fileURLToPath(import.meta.url));

// The state layout (hook-runtime lib/state.mjs): <tool>/sessions/<host>-<session>/<agent>. The block
// ledger is the session's across worktrees: <git common dir>/agent-harness/verify-gate/sessions/
// <host>-<session>, which is the root session folder in a main checkout.
const toolDirOf = (ctx) => resolve(ctx.stateDir, '..', '..', '..');
const ledgerDirOf = (ctx) =>
  commonSessionDir({ repoRoot: ctx.repoRoot, tool: 'verify-gate', host: ctx.host, sessionId: ctx.sessionId });
const callFile = (ctx, callId) =>
  join(ctx.stateDir, 'calls', `${String(callId).replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
const services = (ctx) => ({ spawn: ctx.spawn ?? localSpawn, lock: ctx.lock ?? localLock });

// timeoutSeconds from the installed copy's repo (<repo>/.agents/harness/verify-gate), else 900.
function installedTimeoutSeconds() {
  if (basename(dirname(HERE)) !== 'harness' || basename(resolve(HERE, '..', '..')) !== '.agents')
    return DEFAULTS.timeoutSeconds;
  try {
    return hookTimeoutSeconds(readHarnessConfig(resolve(HERE, '..', '..', '..'))['verify-gate']);
  } catch {
    return DEFAULTS.timeoutSeconds;
  }
}

// ---- task files and before-images ---------------------------------------------------------------

const readEntries = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};
const under = (rel, name) => (rel ? `${rel}/${name}` : name);

function addIfFile(walk, dir, rel) {
  try {
    if (statSync(dir).isFile()) walk.out.add(rel);
  } catch {}
}

function walkGlobstar(walk, dir, i, rel) {
  walkPattern(walk, dir, i + 1, rel);
  for (const e of readEntries(dir))
    if (e.isDirectory() && !SKIP_DIRS.has(e.name)) walkPattern(walk, join(dir, e.name), i, under(rel, e.name));
}

function walkSegment(walk, dir, i, rel) {
  const seg = walk.segs[i];
  if (!/[*?]/.test(seg)) {
    walkPattern(walk, join(dir, seg), i + 1, under(rel, seg));
    return;
  }
  for (const e of readEntries(dir))
    if (!SKIP_DIRS.has(e.name) && matchesGlob(seg, e.name))
      walkPattern(walk, join(dir, e.name), i + 1, under(rel, e.name));
}

function walkPattern(walk, dir, i, rel) {
  if (i === walk.segs.length) addIfFile(walk, dir, rel);
  else if (walk.segs[i] === '**') walkGlobstar(walk, dir, i, rel);
  else walkSegment(walk, dir, i, rel);
}

function listTaskFiles(repoRoot, patterns) {
  const out = new Set();
  for (const pattern of patterns) {
    const segs = String(pattern)
      .replace(/\\/g, '/')
      .split('/')
      .filter((s) => s && s !== '.');
    walkPattern({ root: repoRoot, segs, out }, repoRoot, 0, '');
  }
  return [...out].sort();
}

function countsOf(repoRoot, rel) {
  try {
    return Object.fromEntries(itemCounts(readFileSync(join(repoRoot, rel), 'utf8')));
  } catch {
    return {};
  }
}

function pruneCalls(dir, now = Date.now()) {
  for (const name of (() => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  })()) {
    const f = join(dir, name);
    try {
      if (now - statSync(f).mtimeMs > CALL_MAX_AGE_MS) rmSync(f, { force: true });
    } catch {}
  }
}

// Every agent's calls folder in every session of this worktree.
function pruneAllCalls(toolDir) {
  const sessions = join(toolDir, 'sessions');
  for (const s of (() => {
    try {
      return readdirSync(sessions);
    } catch {
      return [];
    }
  })()) {
    for (const a of (() => {
      try {
        return readdirSync(join(sessions, s));
      } catch {
        return [];
      }
    })())
      pruneCalls(join(sessions, s, a, 'calls'));
  }
}

// A read-only scan, never under the lock (design D5 "Before").
function writeBeforeImage(event, ctx) {
  const cfg = normalizeConfig(ctx.config);
  const dir = join(ctx.stateDir, 'calls');
  mkdirSync(dir, { recursive: true });
  pruneCalls(dir);
  const at = Date.now();
  const files = {};
  for (const rel of listTaskFiles(ctx.repoRoot, cfg.taskFiles)) files[rel] = countsOf(ctx.repoRoot, rel);
  writeJsonAtomic(callFile(ctx, event.tool.callId), { version: 1, at, files });
}

// Edit tracking: a shell call may change files without saying which, so a fingerprint of the worktree
// before and after tells whether this agent edited. An agent already marked takes none.
const countsAsEditing = (ctx) =>
  (ctx.agentId ?? 'main') === 'main' ? sessionEdited(ctx.stateDir) : isEdited(ctx.stateDir);

// A fingerprint file that is unreadable or of another version yields undefined.
const readFingerprint = (file) => {
  const rec = readJson(file);
  return rec?.version === 1 ? rec.fp : undefined;
};

async function recordShellBefore(event, ctx) {
  if (countsAsEditing(ctx)) return;
  const fp = await worktreeFingerprint({ repoRoot: ctx.repoRoot, spawn: services(ctx).spawn, signal: ctx.signal });
  writeJsonAtomic(fingerprintFile(ctx.stateDir, event.tool.callId), { version: 1, fp });
}

async function settleShellAfter(event, ctx) {
  const file = fingerprintFile(ctx.stateDir, event.tool?.callId);
  try {
    if (countsAsEditing(ctx)) return;
    const before = readFingerprint(file);
    const now =
      typeof before === 'string'
        ? await worktreeFingerprint({ repoRoot: ctx.repoRoot, spawn: services(ctx).spawn, signal: ctx.signal })
        : null;
    if (typeof before !== 'string' || now !== before) markEdited(ctx.stateDir);
  } finally {
    rmSync(file, { force: true });
  }
}

// Shell calls whose tool.after never came (an interrupted turn): one fresh fingerprint settles all of
// them, and the agent counts as editing when any differs, was not taken or cannot be read.
async function settlePending(ctx) {
  const files = pendingFingerprints(ctx.stateDir);
  if (!files.length) return;
  try {
    if (countsAsEditing(ctx)) return;
    const now = await worktreeFingerprint({ repoRoot: ctx.repoRoot, spawn: services(ctx).spawn, signal: ctx.signal });
    if (files.some((f) => now === null || readFingerprint(f) !== now)) markEdited(ctx.stateDir);
  } finally {
    for (const f of files) rmSync(f, { force: true });
  }
}

const emptySnapshot = () => ({ version: 1, files: {} });
function readSnapshot(toolDir) {
  const v = readJson(join(toolDir, 'tasks.json'));
  return v && typeof v.files === 'object' && v.files ? v : emptySnapshot();
}

// session.start: create tasks.json if absent, when the lock is free right now.
async function ensureSnapshot(ctx) {
  const toolDir = toolDirOf(ctx);
  const file = join(toolDir, 'tasks.json');
  if (existsSync(file)) return;
  mkdirSync(toolDir, { recursive: true });
  const held = await services(ctx).lock.acquire(toolDir);
  if (!held) return;
  try {
    if (existsSync(file)) return;
    const snap = emptySnapshot();
    for (const rel of listTaskFiles(ctx.repoRoot, normalizeConfig(ctx.config).taskFiles)) {
      snap.files[rel] = Object.fromEntries(
        Object.entries(countsOf(ctx.repoRoot, rel)).map(([k, c]) => [k, { ...c, ticks: [] }]),
      );
    }
    writeJsonAtomic(file, snap);
  } finally {
    await held.release();
  }
}

// The ticks of this call, minus ticks of the same items recorded after its before-image. Returns
// {ticks: [{path, key}]} or {contended: true}.
async function detect(event, ctx, until, clock) {
  const image = event.tool?.callId != null ? readJson(callFile(ctx, event.tool.callId)) : null;
  if (!image?.files) return { ticks: [] };
  const raw = [];
  const afterCounts = {};
  for (const [rel, before] of Object.entries(image.files)) {
    afterCounts[rel] = countsOf(ctx.repoRoot, rel);
    for (const key of detectTicks(before, afterCounts[rel])) raw.push({ path: rel, key });
  }
  const done = () => rmSync(callFile(ctx, event.tool.callId), { force: true });
  if (!raw.length) {
    done();
    return { ticks: [] };
  }
  const toolDir = toolDirOf(ctx);
  const held = await waitLock(services(ctx).lock, toolDir, until, { signal: ctx.signal, clock });
  if (!held) return { contended: true };
  try {
    const snap = readSnapshot(toolDir);
    const now = Date.now();
    const ticks = [];
    for (const rel of Object.keys(afterCounts)) {
      const keys = raw.filter((t) => t.path === rel).map((t) => t.key);
      const entry = snap.files[rel] ?? {};
      for (const key of suppressSeen(keys, snap, image.at, rel)) {
        entry[key] ??= { ticked: 0, unticked: 0, ticks: [] };
        entry[key].ticks.push(now);
        ticks.push({ path: rel, key });
      }
      for (const [key, rec] of Object.entries(entry)) {
        const c = afterCounts[rel][key] ?? { ticked: 0, unticked: 0 };
        entry[key] = {
          ticked: c.ticked,
          unticked: c.unticked,
          ticks: (rec.ticks ?? []).filter((at) => now - at < TICK_KEEP_MS),
        };
      }
      snap.files[rel] = entry;
    }
    writeJsonAtomic(join(toolDir, 'tasks.json'), snap);
    done();
    return { ticks };
  } finally {
    await held.release();
  }
}

// ---- runs ---------------------------------------------------------------------------------------

function gateOptions(ctx, deps) {
  const { spawn, lock } = services(ctx);
  return {
    repoRoot: ctx.repoRoot,
    config: ctx.config,
    stateDir: toolDirOf(ctx),
    signal: ctx.signal,
    deadline: ctx.deadline - RUN_MARGIN_MS,
    cleanupDeadline: ctx.deadline + CLEANUP_MS,
    phasesFile: join(toolDirOf(ctx), 'phases.jsonl'),
    spawn,
    lock,
    ...deps,
  };
}

const realClock = () => ({ now: Date.now, setTimer: setTimeout, clearTimer: clearTimeout });

function tierContext(ctx, deps) {
  return {
    repoRoot: ctx.repoRoot,
    stateDir: toolDirOf(ctx),
    trigger: 'turn-end',
    hook: true,
    clock: deps.clock ?? realClock(),
    signal: ctx.signal,
    deadline: ctx.deadline,
    ...(deps.runCommand ? { runCommand: deps.runCommand } : {}),
    ...services(ctx),
  };
}

const levelProof = (level, ctx, deps) => tierProof(ctx.config, level, tierContext(ctx, deps));

// Runs the fast level for a hook. `failing` is what the result is about: the failed commands, or the
// synthetic key of a run its budget or its input ended. `onFailing` is called under the gate lock.
async function fastTier(ctx, deps, trigger, onFailing = async () => {}) {
  let failing = [];
  const settle = (found) => {
    failing = found;
    return onFailing(found);
  };
  const r = await runTier(parseLevels(ctx.config), 'turn-end', {
    ...tierContext(ctx, deps),
    trigger,
    deadline: ctx.deadline - RUN_MARGIN_MS,
    cleanupDeadline: ctx.deadline + CLEANUP_MS,
    onStableFailure: (outcomes) => settle(failingOf(outcomes, ctx.repoRoot)),
    onIncomplete: (key) => settle([{ key, label: key }]),
  });
  return { r, failing };
}

async function tierTick(ticks, ctx, deps, trace, records) {
  const { r, failing } = await fastTier(ctx, deps, 'task');
  note(records, runRecord(aggregate(r, new Set()), 'task', ctx));
  trace(traceOf(r));
  const [first] = failing;
  return first ? tickNotice(tickedItems(ticks), first.label, r) : neutralNotice(r);
}

// The group's charge as the block fields of its record: those of the first charged failure.
function recordCharge(failing, charge) {
  if (!charge) return undefined;
  const first = failing.find((f) => charge.charged.includes(f.key));
  if (first) return { charged: true, n: charge.counts[first.key] };
  return { charged: false, limit: charge.limit, busy: charge.busy };
}

async function tierTurnEnd(event, ctx, deps, trace, records) {
  const { maxBlocks } = parseLevels(ctx.config);
  const { lock } = services(ctx);
  const { charging, background } = await attribution(event, ctx);
  let ledger;
  const sessionDir = () => (ledger ??= ledgerDirOf(ctx));
  let charge;
  const { r, failing } = await fastTier(ctx, deps, 'turn-end', async (found) => {
    if (charging)
      charge = await chargeFailures(
        found.map((f) => f.key),
        sessionDir(),
        lock,
        maxBlocks,
      );
  });
  const charged = new Set(failing.filter((f) => charge?.charged.includes(f.key)).map((f) => f.label));
  note(records, runRecord(aggregate(r, charged), 'turn-end', ctx, recordCharge(failing, charge)));
  trace(traceOf(r));
  const [first] = failing;
  if (!first) return neutralNotice(r);
  if (!charge) return unchargedNotice(first.label, background, r);
  return chargedTier(r, failing, charge, maxBlocks, {
    ack: (id) => confirmCharge({ lock, sessionDir: sessionDir(), id }),
    release: (id) => refundCharge({ lock, sessionDir: sessionDir(), id }),
  });
}

const body = (r) => `${r.detail}.${r.tail ? `\n\n${r.tail}` : ''}`;

// Push the record of a gate run that started the command; skipped and contended runs add none.
function note(records, record) {
  if (record) records.push(record);
}

const tickedItems = (ticks) => ticks.map((t) => `"${t.key}" in ${t.path}`).join(', ');

async function taskTickResult(ticks, ctx, deps, trace, records, cmd) {
  const r = await runGate({ ...gateOptions(ctx, deps), trigger: 'task' });
  note(records, runRecord(r, 'task', ctx));
  trace(r.status === 'skipped' ? 'no-change' : r.status === 'contended' ? 'contended' : 'ran');
  if (r.status === 'contended') return { context: CONTENDED };
  if (r.status !== 'failed') return null;
  return {
    context: `verify: a task was ticked while verification fails. Ticked: ${tickedItems(ticks)}. ${cmd} failed: ${body(r)}`,
  };
}

function editTargets(event, cfg) {
  const all = event.files ?? [];
  const globs = cfg.editFiles;
  return { all, files: globs ? all.filter((f) => globs.some((g) => matchesPathGlob(g, f))) : all };
}

function noteEdit(out, r, file, cmd) {
  if (r.status === 'contended') out.contended = true;
  if (r.status === 'passed' || r.status === 'failed') out.ran = true;
  if (r.status === 'passed' && String(r.tail ?? '').trim()) {
    out.texts.push(`verify: ${cmd} passed after the edit of ${file}:\n\n${r.tail}`);
  }
  if (r.status === 'failed') out.texts.push(`verify: ${cmd} failed after the edit of ${file}: ${body(r)}`);
}

async function editResult(event, ctx, deps, trace, records, cmd, cfg) {
  const { all, files } = editTargets(event, cfg);
  if (all.length && !files.length) {
    trace('edit-skipped');
    return null;
  }
  const out = { ran: false, contended: false, texts: [] };
  for (const file of files) {
    const r = await runGate({ ...gateOptions(ctx, deps), trigger: 'edit', file });
    note(records, runRecord(r, 'edit', ctx));
    noteEdit(out, r, file, cmd);
  }
  if (!all.length) return null;
  trace(out.ran ? 'ran' : out.contended ? 'contended' : 'no-change');
  if (out.contended) out.texts.push(CONTENDED);
  return out.texts.length ? { context: out.texts.join('\n\n') } : null;
}

async function afterTool(event, ctx, deps, trace, records) {
  const kind = event.tool?.kind;
  if (kind !== 'shell' && kind !== 'edit') return null;
  const cfg = isTiered(ctx.config) ? null : resolveConfig(ctx.config);
  if (kind === 'edit' && event.files?.length) markEdited(ctx.stateDir);
  if (kind === 'shell') await settleShellAfter(event, ctx);
  const found = await detect(event, ctx, ctx.deadline - RUN_MARGIN_MS, deps.clock);
  if (found.contended) {
    trace('contended');
    return { context: CONTENDED };
  }
  if (!cfg) return found.ticks.length ? tierTick(found.ticks, ctx, deps, trace, records) : null;
  const cmd = cfg.command.join(' ');
  if (found.ticks.length) return await taskTickResult(found.ticks, ctx, deps, trace, records, cmd);
  if (kind !== 'edit') return null;
  return await editResult(event, ctx, deps, trace, records, cmd, cfg);
}

function uncharged(cmd, background, r) {
  if (background > 0) {
    return {
      context: `verify: ${cmd} fails while ${background} subagent(s) still run; verification runs again at the next turn end. ${body(r)}`,
    };
  }
  return {
    context: `verify: ${cmd} fails, but this agent edited no files, so this turn end is not blocked. ${body(r)}`,
  };
}

function chargedResult(r, { cmd, max, stale, lock, sessionDir }) {
  const c = r.charge;
  if (c?.busy) {
    return {
      context: `verify: ${cmd} failed, and the block counter was busy, so this turn end is not blocked. ${MANUAL}\n\n${cmd} failed: ${body(r)}`,
      stale,
    };
  }
  if (!c?.charged) {
    return {
      context: `verify: still failing after ${c?.limit ?? max} blocks; continuing. ${MANUAL}\n\n${cmd} failed: ${body(r)}`,
      stale,
    };
  }
  return {
    block: `verify: ${cmd} failed (attempt ${c.n} of ${max}). Fix the failure before ending the turn: ${body(r)}`,
    stale,
    ack: () => confirmCharge({ lock, sessionDir: sessionDir(), id: c.id }),
    release: () => refundCharge({ lock, sessionDir: sessionDir(), id: c.id }),
  };
}

// A root turn end with running subagents, or an agent that edited nothing, is a notice and is never
// charged. `background` counts the subagents only where they are the reason.
async function attribution(event, ctx) {
  const root = (ctx.agentId ?? 'main') === 'main';
  const background = root && Number.isInteger(event.background) ? Math.max(0, event.background) : 0;
  await settlePending(ctx);
  return { charging: !background && countsAsEditing(ctx), background };
}

async function turnEnd(event, ctx, deps, trace, records) {
  if (isTiered(ctx.config)) return tierTurnEnd(event, ctx, deps, trace, records);
  const cfg = resolveConfig(ctx.config);
  const cmd = cfg.command.join(' ');
  const { lock } = services(ctx);
  // Looked up only when a charge is made or settled: it costs a git call.
  let ledger;
  const sessionDir = () => (ledger ??= ledgerDirOf(ctx));
  const max = cfg.maxBlocks;
  const { charging, background } = await attribution(event, ctx);
  const onFailure = charging
    ? async (failure) => ({
        charge: await chargeBlock({ lock, sessionDir: sessionDir(), key: failureKey(failure, ctx.repoRoot), max }),
      })
    : undefined;
  const r = await runGate({ ...gateOptions(ctx, deps), trigger: 'turn-end', onFailure });
  note(records, runRecord(r, 'turn-end', ctx, r.charge));
  trace(r.status === 'skipped' ? 'no-change' : r.status === 'contended' ? 'contended' : 'ran');
  if (r.status === 'contended') return { context: CONTENDED };
  if (r.status !== 'failed' || r.aborted) return null;
  // Shown if a newer turn supersedes this result; it names no attempt and asks for no fix.
  const stale = `verify: the check at the end of the previous turn failed and was not counted; the next turn end checks again. ${cmd} failed: ${body(r)}`;
  if (!charging) return uncharged(cmd, background, r);
  return chargedResult(r, { cmd, max, stale, lock, sessionDir });
}

/**
 * The verify-gate handler. `runCommand`, `contentKey` and `changedFiles` replace the gate's git and run
 * steps, and `clock` replaces the real timers and readings of the gate, the lock waits and the run.
 */
export function createVerifyHandler({ runCommand, contentKey, changedFiles, timeoutSeconds, clock } = {}) {
  const deps = {
    ...Object.fromEntries(Object.entries({ runCommand, contentKey, changedFiles }).filter(([, v]) => v)),
    clock,
  };
  const budget = (timeoutSeconds ?? installedTimeoutSeconds()) * 1000 + 10000;
  return {
    name: 'verify-gate',
    events: [...EVENTS],
    timeouts: { 'tool.after': budget, 'turn.end': budget },
    manual: MANUAL,
    proofs: {
      'verify-pass': (ctx) =>
        isTiered(ctx.config)
          ? levelProof('turn-end', ctx, deps)
          : verifyPass({
              repoRoot: ctx.repoRoot,
              config: ctx.config,
              stateDir: toolDirOf(ctx),
              signal: ctx.signal,
              deadline: ctx.deadline,
              ...services(ctx),
              ...(deps.contentKey ? { contentKey: deps.contentKey } : {}),
              clock: deps.clock,
            }),
      'verify-task-end-pass': (ctx) => (isTiered(ctx.config) ? levelProof('task-end', ctx, deps) : NEEDS_TIERS),
    },
    async handle(event, ctx) {
      const trace = (o) => ctx.trace?.(o);
      switch (event?.type) {
        case 'session.start':
          pruneAllCalls(toolDirOf(ctx));
          await ensureSnapshot(ctx);
          return null;
        case 'tool.before':
          if ((event.tool?.kind === 'shell' || event.tool?.kind === 'edit') && event.tool.callId != null) {
            writeBeforeImage(event, ctx);
            if (event.tool.kind === 'shell') await recordShellBefore(event, ctx);
          }
          return null;
        case 'tool.after':
          return withRecords(ctx, (records) => afterTool(event, ctx, deps, trace, records));
        case 'turn.end':
          return withRecords(ctx, (records) => turnEnd(event, ctx, deps, trace, records));
        default:
          return null;
      }
    },
  };
}

export default createVerifyHandler();
