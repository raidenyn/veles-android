// Generated from modules/verify-gate/src/verify-gate/lib/levels.mts by scripts/build.mts. Do not edit.
// The tiered form of the config: `gates` with the levels turn-end and task-end. The raw section is
// validated before any default applies, so a mistake never falls through to the single-command form.
import { createHash } from 'node:crypto';
import { DEFAULTS, normalizeConfig } from './gate.mjs';

export const LEVELS = Object.freeze(['turn-end', 'task-end']);
export const LEVEL_TIMEOUTS = Object.freeze({ 'turn-end': 10, 'task-end': 180 });
export const TIERED_KEYS = Object.freeze(['gates', 'base', 'taskFiles', 'maxBlocks']);
const LEGACY_ONLY = ['command', 'editFiles', 'timeoutSeconds'];
const GATE_KEYS = ['timeoutSeconds', 'commands'];
const CHECK_KEYS = ['id', 'command', 'dependsOn'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v !== '';
const isTextList = (v) => Array.isArray(v) && v.every(isText);
const isArgv = (v) => isTextList(v) && v.length > 0;

/** Whether the section uses the tiered form; an invalid `gates` still selects it. */
export const isTiered = (section) => isObject(section) && Object.hasOwn(section, 'gates');

export const isLevel = (name) => LEVELS.includes(name);

const unknownKeys = (value, allowed, where) =>
  Object.keys(value)
    .filter((k) => !allowed.includes(k))
    .map((k) => `unknown key "${k}" in "${where}" (allowed: ${allowed.join(', ')})`);

function sectionErrors(section) {
  const errors = [];
  for (const key of Object.keys(section)) {
    if (LEGACY_ONLY.includes(key)) errors.push(`"${key}" cannot be combined with "gates" in "verify-gate"; remove it`);
    else if (!TIERED_KEYS.includes(key))
      errors.push(`unknown key "${key}" in "verify-gate" (allowed with gates: ${TIERED_KEYS.join(', ')})`);
  }
  if (section.base !== undefined && !isText(section.base)) errors.push('"verify-gate.base" must be a non-empty string');
  if (section.taskFiles !== undefined && !isArgv(section.taskFiles))
    errors.push('"verify-gate.taskFiles" must be a non-empty list of glob strings');
  const max = section.maxBlocks;
  if (max !== undefined && !(Number.isInteger(max) && max >= 1 && max <= 3))
    errors.push('"verify-gate.maxBlocks" must be an integer from 1 to 3');
  return errors;
}

function checkErrors(check, where) {
  if (!isObject(check)) return [`"${where}" must be an object`];
  const errors = unknownKeys(check, CHECK_KEYS, where);
  if (!isText(check.id)) errors.push(`"${where}.id" must be a non-empty string`);
  const name = isText(check.id) ? `command "${check.id}": "command"` : `"${where}.command"`;
  if (!isArgv(check.command)) errors.push(`${name} must be a non-empty list of non-empty strings`);
  if (check.dependsOn !== undefined && !isTextList(check.dependsOn))
    errors.push(`"${where}.dependsOn" must be a list of command ids`);
  return errors;
}

function gateErrors(gate, level) {
  const where = `verify-gate.gates.${level}`;
  if (gate === undefined) return [`"${where}" is required`];
  if (!isObject(gate)) return [`"${where}" must be an object`];
  const errors = unknownKeys(gate, GATE_KEYS, where);
  const seconds = gate.timeoutSeconds;
  if (seconds !== undefined && !(typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0))
    errors.push(`"${where}.timeoutSeconds" must be a positive number`);
  if (!Array.isArray(gate.commands) || !gate.commands.length)
    return [...errors, `"${where}.commands" must be a non-empty list`];
  return [...errors, ...gate.commands.flatMap((c, i) => checkErrors(c, `${where}.commands[${i}]`))];
}

// The ids left once every command whose dependencies are resolved is taken away, again and again.
function cycleIds(nodes) {
  const left = new Map(nodes);
  for (;;) {
    const ready = [...left].filter(([, n]) => !n.dependsOn.some((d) => left.has(d)));
    if (!ready.length) return [...left.keys()];
    for (const [id] of ready) left.delete(id);
  }
}

function edgeErrors(id, node, nodes) {
  const errors = [];
  for (const dep of node.dependsOn) {
    const target = nodes.get(dep);
    if (!target) errors.push(`command "${id}" depends on unknown command "${dep}"`);
    else if (node.level === 'turn-end' && target.level === 'task-end')
      errors.push(`turn-end command "${id}" cannot depend on task-end command "${dep}"`);
  }
  return errors;
}

// Runs only on well-formed gates, so every shape is known.
function graphErrors(gates) {
  const nodes = new Map();
  const errors = [];
  for (const level of LEVELS) {
    for (const c of gates[level].commands) {
      if (nodes.has(c.id)) errors.push(`duplicate command id "${c.id}" in "verify-gate.gates"`);
      else nodes.set(c.id, { level, dependsOn: c.dependsOn ?? [] });
    }
  }
  for (const [id, node] of nodes) errors.push(...edgeErrors(id, node, nodes));
  if (errors.length) return errors;
  const cycle = cycleIds(nodes);
  return cycle.length ? [`dependency cycle in "verify-gate.gates": ${cycle.join(', ')}`] : [];
}

/** Every problem of a tiered section, for `check`, install and a run. */
export function levelErrors(section) {
  if (!isObject(section)) return ['"verify-gate" must be an object'];
  const errors = sectionErrors(section);
  const gates = section.gates;
  if (!isObject(gates)) return [...errors, '"verify-gate.gates" must be an object with "turn-end" and "task-end"'];
  for (const name of Object.keys(gates))
    if (!isLevel(name)) errors.push(`unknown level "${name}" in "verify-gate.gates" (allowed: ${LEVELS.join(', ')})`);
  const shape = LEVELS.flatMap((level) => gateErrors(gates[level], level));
  errors.push(...(shape.length ? shape : graphErrors(gates)));
  return errors;
}

/** The policy with its defaults, or an error that names every problem. */
export function parseLevels(section) {
  const errors = levelErrors(section);
  if (errors.length) throw new Error(errors.join('\n'));
  const s = section;
  const gate = (level) => ({
    timeoutSeconds: s.gates[level].timeoutSeconds ?? LEVEL_TIMEOUTS[level],
    commands: s.gates[level].commands.map((c) => ({
      id: c.id,
      command: [...c.command],
      dependsOn: [...(c.dependsOn ?? [])],
    })),
  });
  return {
    base: s.base ?? DEFAULTS.base,
    taskFiles: [...(s.taskFiles ?? DEFAULTS.taskFiles)],
    maxBlocks: s.maxBlocks ?? DEFAULTS.maxBlocks,
    gates: { 'turn-end': gate('turn-end'), 'task-end': gate('task-end') },
  };
}

/** The commands a level runs, in declaration order; task-end includes the turn-end ones first. */
export const select = (policy, level) =>
  level === 'turn-end'
    ? [...policy.gates['turn-end'].commands]
    : [...policy.gates['turn-end'].commands, ...policy.gates['task-end'].commands];

export const policyHash = (policy) => {
  const gate = (level) => [
    policy.gates[level].timeoutSeconds,
    policy.gates[level].commands.map((c) => [c.id, c.command, c.dependsOn]),
  ];
  return createHash('sha256')
    .update(JSON.stringify([policy.base, policy.taskFiles, policy.maxBlocks, ...LEVELS.map((level) => gate(level))]))
    .digest('hex');
};

/** The seconds a hook may spend on checks: hooks run the fast level or the one command. */
export const hookTimeoutSeconds = (section) => {
  if (!isTiered(section)) return normalizeConfig(section).timeoutSeconds;
  return levelErrors(section).length
    ? LEVEL_TIMEOUTS['turn-end']
    : parseLevels(section).gates['turn-end'].timeoutSeconds;
};
