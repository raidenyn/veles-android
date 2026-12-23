// Generated from modules/instruction-files/src/instruction-files/lib/settings.mts by scripts/build.mts. Do not edit.
// The instruction-files config section (design D3): every key is optional, defaults are filled in and
// every bad key or value is reported by its exact message. Any error means no setting is used.
import { ConfigError, readHarnessConfig } from './config.mjs';

export const TOOL = 'instruction-files';
export const NO_SECTION = 'no "instruction-files" section; run install';

const ROOT_FILE = 'AGENTS.md';
const ROOT_CAP = 40;
const RULES_DIR = '.agents/rules';
const RULES_CAP = 24000;
const REPO_RULE_CAP = 4096;
const MD = '.md';
const SECTION_KEYS = ['root', 'nodes', 'claudeMd', 'legacy', 'rules', 'links'];
const ROOT_KEYS = ['path', 'cap', 'lines'];
const NODE_KEYS = ['paths', 'cap', 'lines'];
const RULE_KEYS = ['dir', 'cap', 'repoCap', 'alwaysOn', 'moved'];
const LINK_KEYS = ['rules', 'skills'];
// `import` is spelled in two pieces because the build's specifier scanner reads the emitted text and
// would take the word inside quotes for an import statement.
const IMPORT_MODE = 'im' + 'port';
const CLAUDE_MODE_LIST = `"none", "${IMPORT_MODE}" or "symlink"`;
const ALWAYS_ON = /^repo-.+\.md$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const dotted = (name) => `${TOOL}.${name}`;
// A value as an error message shows it: strings quoted, everything else as JSON, never `[object Object]`.
function shown(value) {
  if (typeof value === 'string') return `"${value}"`;
  if (typeof value === 'object' && value !== null) return `"${JSON.stringify(value)}"`;
  return String(value);
}

function defaultSettings() {
  return {
    root: { path: ROOT_FILE, cap: ROOT_CAP, lines: [] },
    nodes: { paths: [], cap: ROOT_CAP, lines: [] },
    claudeMd: 'none',
    legacy: {},
    rules: null,
    links: null,
  };
}

function unknownKeys(value, at, keys, errors) {
  for (const name of Object.keys(value)) {
    if (!keys.includes(name)) errors.push(`unknown key "${name}" in "${at}"`);
  }
}

function stringValue(value, name, errors) {
  if (typeof value === 'string') return value;
  errors.push(`"${name}" must be a string`);
  return null;
}

function stringList(value, name, errors) {
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) return value;
  errors.push(`"${name}" must be a list of strings`);
  return null;
}

function positive(value, name, errors) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  errors.push(`"${name}" must be a positive integer`);
  return null;
}

// A path whose `/`-separated segments are all ordinary names: no empty, `.` or `..` segment.
function plainPath(value) {
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

// A repo-relative folder: not empty, not absolute, no trailing slash and no `.` or `..` segment.
function relativeFolder(value) {
  return value !== '' && !value.startsWith('/') && plainPath(value);
}

function rootPath(value, settings, errors) {
  const name = dotted('root.path');
  if (typeof value !== 'string') {
    errors.push(`"${name}" must be a string`);
  } else if (value === 'CLAUDE.md') {
    errors.push(`"${name}" must not be "CLAUDE.md"`);
  } else if (value === '' || value.includes('/') || !plainPath(value)) {
    errors.push(`"${name}" must be a file name at the repository root, not "${value}"`);
  } else {
    settings.root.path = value;
  }
}

function rootSettings(value, settings, errors) {
  if (!isObject(value)) {
    errors.push(`"${dotted('root')}" must be an object`);
    return;
  }
  unknownKeys(value, dotted('root'), ROOT_KEYS, errors);
  if (value.path !== undefined) rootPath(value.path, settings, errors);
  if (value.cap !== undefined) {
    const cap = positive(value.cap, dotted('root.cap'), errors);
    if (cap !== null) settings.root.cap = cap;
  }
  if (value.lines !== undefined) {
    const lines = stringList(value.lines, dotted('root.lines'), errors);
    if (lines !== null) settings.root.lines = lines;
  }
}

// One valid node folder: its last segment is the scope, which may not be `repo` or repeat another's.
function nodeFolder(folder, settings, scopes, errors) {
  const scope = folder.split('/').at(-1) ?? folder;
  if (scope === 'repo') {
    errors.push(`node folder "${folder}" has the reserved scope name "repo"`);
    return;
  }
  const other = scopes.get(scope);
  if (other !== undefined) {
    errors.push(`node folders "${other}" and "${folder}" share the scope "${scope}"`);
    return;
  }
  scopes.set(scope, folder);
  settings.nodes.paths.push(folder);
}

function nodePaths(value, settings, errors) {
  const paths = stringList(value, dotted('nodes.paths'), errors);
  if (paths === null) return;
  const seen = new Set();
  const scopes = new Map();
  for (const folder of paths) {
    if (!relativeFolder(folder)) {
      errors.push(`node folder "${folder}" must be a relative folder without ".." or a leading or trailing "/"`);
    } else if (seen.has(folder)) {
      errors.push(`node folder "${folder}" is listed twice`);
    } else {
      seen.add(folder);
      nodeFolder(folder, settings, scopes, errors);
    }
  }
}

function nodesSettings(value, settings, errors) {
  if (!isObject(value)) {
    errors.push(`"${dotted('nodes')}" must be an object`);
    return;
  }
  unknownKeys(value, dotted('nodes'), NODE_KEYS, errors);
  if (value.paths !== undefined) nodePaths(value.paths, settings, errors);
  if (value.cap !== undefined) {
    const cap = positive(value.cap, dotted('nodes.cap'), errors);
    if (cap !== null) settings.nodes.cap = cap;
  }
  if (value.lines !== undefined) {
    const lines = stringList(value.lines, dotted('nodes.lines'), errors);
    if (lines !== null) settings.nodes.lines = lines;
  }
}

function claudeMdSetting(value, settings, errors) {
  if (value === 'none' || value === IMPORT_MODE || value === 'symlink') {
    settings.claudeMd = value;
    return;
  }
  errors.push(`"${dotted('claudeMd')}" must be ${CLAUDE_MODE_LIST}, not ${shown(value)}`);
}

function legacySettings(value, settings, errors) {
  if (!isObject(value)) {
    errors.push(`"${dotted('legacy')}" must be an object of strings`);
    return;
  }
  for (const [pattern, hint] of Object.entries(value)) {
    if (pattern === 'CLAUDE.md') {
      errors.push('legacy pattern "CLAUDE.md" is not allowed; claudeMd decides CLAUDE.md');
    } else if (pattern === settings.root.path) {
      errors.push(`legacy pattern "${pattern}" matches the root file "${settings.root.path}"`);
    } else if (typeof hint !== 'string') {
      errors.push(`"${dotted('legacy')}" must be an object of strings`);
    } else if (hint.trim() === '') {
      errors.push(`legacy pattern "${pattern}" needs a non-empty hint`);
    } else {
      settings.legacy[pattern] = hint;
    }
  }
}

function alwaysOnSettings(value, rules, errors) {
  const names = stringList(value, dotted('rules.alwaysOn'), errors);
  if (names === null) return;
  const valid = [];
  for (const name of names) {
    if (!name.includes('/') && ALWAYS_ON.test(name)) valid.push(name);
    else errors.push(`always-on rule "${name}" must be a file name "repo-<topic>.md"`);
  }
  rules.alwaysOn = valid;
}

// A flat `<scope>-<topic>.md` name whose scope is one of the configured ones and whose topic is not empty.
function movedName(name, scopes) {
  if (name.includes('/') || !name.endsWith(MD)) return false;
  return scopes.some((scope) => {
    const prefix = `${scope}-`;
    return name.startsWith(prefix) && name.length > prefix.length + MD.length;
  });
}

function movedTarget(value) {
  return typeof value === 'string' && value !== '' && !value.startsWith('/') && !value.split('/').includes('..');
}

function movedSettings(value, rules, scopes, errors) {
  if (!isObject(value)) {
    errors.push(`"${dotted('rules.moved')}" must be an object of strings`);
    return;
  }
  const moved = {};
  for (const [name, target] of Object.entries(value)) {
    if (!movedName(name, scopes)) {
      errors.push(`moved rule "${name}" must be a "<scope>-<topic>.md" name of a configured scope`);
    } else if (!movedTarget(target)) {
      errors.push(`moved rule "${name}" must point to a relative path without "..", not ${shown(target)}`);
    } else {
      moved[name] = target;
    }
  }
  rules.moved = moved;
}

function scopeNames(settings) {
  return ['repo', ...settings.nodes.paths.map((folder) => folder.split('/').at(-1) ?? folder)];
}

function rulesDir(value, rules, errors) {
  const dir = stringValue(value, dotted('rules.dir'), errors);
  if (dir === null) return;
  if (relativeFolder(dir)) {
    rules.dir = dir;
  } else {
    errors.push(`"${dotted('rules.dir')}" must be a relative folder without ".." or a trailing "/", not "${dir}"`);
  }
}

function ruleCaps(value, rules, errors) {
  if (value.cap !== undefined) {
    const cap = positive(value.cap, dotted('rules.cap'), errors);
    if (cap !== null) rules.cap = cap;
  }
  if (value.repoCap !== undefined) {
    const cap = positive(value.repoCap, dotted('rules.repoCap'), errors);
    if (cap !== null) rules.repoCap = cap;
  }
}

function rulesSettings(value, settings, errors) {
  if (!isObject(value)) {
    errors.push(`"${dotted('rules')}" must be an object`);
    return;
  }
  unknownKeys(value, dotted('rules'), RULE_KEYS, errors);
  const rules = { dir: RULES_DIR, cap: RULES_CAP, repoCap: REPO_RULE_CAP, alwaysOn: null, moved: null };
  if (value.dir !== undefined) rulesDir(value.dir, rules, errors);
  ruleCaps(value, rules, errors);
  if (value.alwaysOn !== undefined) alwaysOnSettings(value.alwaysOn, rules, errors);
  if (value.moved !== undefined) movedSettings(value.moved, rules, scopeNames(settings), errors);
  settings.rules = rules;
}

function linksSettings(value, settings, errors) {
  if (!isObject(value)) {
    errors.push(`"${dotted('links')}" must be an object`);
    return;
  }
  unknownKeys(value, dotted('links'), LINK_KEYS, errors);
  const links = { rules: false, skills: false };
  if (value.rules !== undefined) {
    if (typeof value.rules === 'boolean') links.rules = value.rules;
    else errors.push(`"${dotted('links.rules')}" must be a boolean`);
  }
  if (value.skills !== undefined) {
    if (typeof value.skills === 'boolean') links.skills = value.skills;
    else errors.push(`"${dotted('links.skills')}" must be a boolean`);
  }
  if (links.rules && settings.rules === null) errors.push(`"${dotted('links.rules')}" needs a "rules" section`);
  settings.links = links;
}

/**
 * The settings the section carries, with every default filled, or every error in it. One error means
 * settings is null, so a broken section never runs a half-configured check.
 */
export function parseSettings(section) {
  if (section === undefined) return { settings: defaultSettings(), errors: [] };
  if (!isObject(section)) return { settings: null, errors: [`"${TOOL}" must be an object`] };
  const settings = defaultSettings();
  const errors = [];
  unknownKeys(section, TOOL, SECTION_KEYS, errors);
  if (section.root !== undefined) rootSettings(section.root, settings, errors);
  settings.nodes.cap = settings.root.cap;
  if (section.nodes !== undefined) nodesSettings(section.nodes, settings, errors);
  if (section.claudeMd !== undefined) claudeMdSetting(section.claudeMd, settings, errors);
  if (section.legacy !== undefined) legacySettings(section.legacy, settings, errors);
  if (section.rules !== undefined) rulesSettings(section.rules, settings, errors);
  if (section.links !== undefined) linksSettings(section.links, settings, errors);
  return errors.length === 0 ? { settings, errors } : { settings: null, errors };
}

/**
 * The settings read from `.agents/harness.json`, and whether the section is missing. A missing file or
 * section is the one NO_SECTION error with missing true; a ConfigError is its message with missing
 * false, while the section's own errors come from parseSettings.
 */
export function readSettings(repoRoot) {
  let config;
  try {
    config = readHarnessConfig(repoRoot);
  } catch (err) {
    if (err instanceof ConfigError) return { settings: null, errors: [err.message], missing: false };
    throw err;
  }
  if (config[TOOL] === undefined) return { settings: null, errors: [NO_SECTION], missing: true };
  return { ...parseSettings(config[TOOL]), missing: false };
}
