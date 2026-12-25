// Generated from modules/verify-gate/src/verify-gate/lib/baselines.mts by scripts/build.mts. Do not edit.
// The tiered records of one worktree (`tiers.json` in the gate's state folder): for each command the
// content it last passed on, and what a task-end pass proved. Read and written under the gate lock.
//
// A command's record keeps its baseline apart from `retry` and `broad`: a run marks what it is about
// to check outstanding before anything starts, so a failure or a crash never loses pending work.
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './state.mjs';

/** `snapshot` names the content of the last pass; `broad` asks for a full check until the next one. */
/** Why a proof does not hold: no pass, another HEAD, or other content or settings. */

const FILE = 'tiers.json';
const VERSION = 1;

/** Input the gate cannot verify from; `input` says which part, `message` says what to do. */
export class InputError extends Error {
  constructor(input, message) {
    super(message);
    this.input = input;
  }
}

const errText = (err) => (err instanceof Error ? err.message : String(err));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string';

/** Refuses a path a newline list cannot carry; git output that is not UTF-8 decodes to U+FFFD. */
export function assertListable(paths) {
  const bad = paths.find((p) => p.includes('\n') || p.includes('\uFFFD'));
  if (bad === undefined) return;
  throw new InputError(
    'path',
    `the changed path ${JSON.stringify(bad)} has a newline or is not UTF-8, so it cannot be listed; rename it, and if the base branch has it, rename it there first and update this branch.`,
  );
}

// ---- the record file ----------------------------------------------------------------------------

const freshState = () => ({
  version: VERSION,
  context: null,
  commands: new Map(),
  snapshots: new Map(),
  taskEnd: null,
});

const isContext = (v) => isObject(v) && isText(v.branch) && isText(v.base) && isText(v.policy);
const isFiles = (v) => isObject(v) && Object.values(v).every(isText);

function isEntry(v, snapshots) {
  if (!isObject(v) || typeof v.retry !== 'boolean' || typeof v.broad !== 'boolean') return false;
  return v.snapshot === null || (isText(v.snapshot) && snapshots.has(v.snapshot));
}

const isTaskEnd = (v) => v === null || (isObject(v) && isText(v.snapshot) && isText(v.head));

// The state a file holds, or null when any part of it is not what this version writes.
function parseState(text) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(v) || v.version !== VERSION || !isContext(v.context) || !isTaskEnd(v.taskEnd)) return null;
  if (!isObject(v.commands) || !isObject(v.snapshots)) return null;
  const snapshots = new Map(Object.entries(v.snapshots));
  const commands = new Map(Object.entries(v.commands));
  if (![...snapshots.values()].every(isFiles)) return null;
  if (![...commands.values()].every((e) => isEntry(e, snapshots))) return null;
  return {
    version: VERSION,
    context: v.context,
    commands: commands,
    snapshots: snapshots,
    taskEnd: v.taskEnd,
  };
}

// null: the file exists but cannot be used. A missing file is a first use.
function loadState(dir) {
  let text;
  try {
    text = readFileSync(join(dir, FILE), 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' ? freshState() : null;
  }
  return parseState(text);
}

function saveState(dir, state) {
  const used = new Set([...state.commands.values()].map((e) => e.snapshot));
  try {
    writeJsonAtomic(join(dir, FILE), {
      version: VERSION,
      context: state.context,
      commands: Object.fromEntries(state.commands),
      snapshots: Object.fromEntries([...state.snapshots].filter(([key]) => used.has(key))),
      taskEnd: state.taskEnd,
    });
  } catch (err) {
    throw new InputError('state', `the verification record in ${dir} cannot be written: ${errText(err)}`);
  }
}

// An unusable file is removed, and everything after it is checked broadly.
function recoverState(dir) {
  const state = loadState(dir);
  if (state) return state;
  try {
    rmSync(join(dir, FILE), { force: true });
  } catch (err) {
    throw new InputError('state', `the verification record ${join(dir, FILE)} cannot be replaced: ${errText(err)}`);
  }
  return null;
}

// ---- comparing content --------------------------------------------------------------------------

const contextOf = ({ branch, base, policy }) => ({ branch, base, policy });
const sameContext = (a, b) => a !== null && a.branch === b.branch && a.base === b.base && a.policy === b.policy;
const snapshotKey = (input) => createHash('sha256').update(`${input.tree}\0${input.stat}`).digest('hex');

// Every path whose fingerprint differs, over both sides, so a deletion counts too.
function changedPaths(now, files) {
  const last = new Map(Object.entries(files));
  const changed = [...now].filter(([path, print]) => last.get(path) !== print).map(([path]) => path);
  return [...changed, ...[...last.keys()].filter((path) => !now.has(path))].sort();
}

// undefined: the last pass still holds. null: check broadly.
function pendingFor(entry, state, input) {
  if (entry.broad) return null;
  if (entry.snapshot === null) return input.branchPaths;
  const changed = changedPaths(input.fingerprints, state.snapshots.get(entry.snapshot));
  return changed.length || entry.retry ? changed : undefined;
}

const isCurrent = (entry, state, input) =>
  entry !== undefined && entry.snapshot !== null && pendingFor(entry, state, input) === undefined;

// ---- one run ------------------------------------------------------------------------------------

// The records this run starts from: another branch, merge base or policy keeps no baseline.
function stateFor(dir, input, all) {
  const loaded = recoverState(dir);
  const context = contextOf(input);
  const kept = loaded !== null && (loaded.context === null || sameContext(loaded.context, context));
  const state = kept ? loaded : freshState();
  const entries = all.map(({ id }) => [id, state.commands.get(id) ?? { snapshot: null, retry: false, broad: !kept }]);
  return { ...state, context, commands: new Map(entries) };
}

/** Decides what each selected command must check, and records it as outstanding. */
export function begin(dir, input, all, selected) {
  const state = stateFor(dir, input, all);
  const pending = new Map();
  for (const { id } of selected) {
    const paths = pendingFor(state.commands.get(id), state, input);
    if (paths !== undefined) pending.set(id, paths);
  }
  for (const paths of pending.values()) if (paths) assertListable(paths);
  for (const id of pending.keys()) state.commands.get(id).retry = true;
  if (pending.size) {
    state.taskEnd = null;
    saveState(dir, state);
  }
  return { dir, inputs: input, ids: all.map((c) => c.id), pending };
}

/** Publishes the passes of a stable run; a clean task-end with every command current binds HEAD. */
export function finish(attempt, passed, level, clean) {
  const { dir, inputs } = attempt;
  const state = loadState(dir);
  if (!state) throw new InputError('state', `the verification record in ${dir} changed during the run; run it again.`);
  const key = snapshotKey(inputs);
  if (passed.length) state.snapshots.set(key, Object.fromEntries(inputs.fingerprints));
  for (const id of passed) state.commands.set(id, { snapshot: key, retry: false, broad: false });
  const complete = attempt.ids.every((id) => isCurrent(state.commands.get(id), state, inputs));
  const binds = level === 'task-end' && clean && complete;
  if (binds) state.taskEnd = { snapshot: key, head: inputs.head };
  if (passed.length || binds) saveState(dir, state);
}

/** What `level`'s proof lacks for this content, or null when it holds. Never writes. */
export function evidence(dir, input, selected, level) {
  const state = loadState(dir);
  if (!state?.context) return 'none';
  const same = sameContext(state.context, contextOf(input));
  const settled = (id) => {
    const entry = state.commands.get(id);
    return entry !== undefined && entry.snapshot !== null && !entry.retry && !entry.broad;
  };
  if (level === 'task-end' && !state.taskEnd) return 'none';
  if (same && !selected.every(({ id }) => settled(id))) return 'none';
  if (level === 'task-end' && state.taskEnd.head !== input.head) return 'head';
  if (!same) return 'inputs';
  return selected.every(({ id }) => isCurrent(state.commands.get(id), state, input)) ? null : 'inputs';
}
