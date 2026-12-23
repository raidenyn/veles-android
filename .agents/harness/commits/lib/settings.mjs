// Generated from modules/commits/src/commits/lib/settings.mts by scripts/build.mts. Do not edit.
// The commits config section (design D3): every key is optional, defaults are filled in and every bad
// key or value is reported as `commits.<key>: <reason>`; a broken section never runs a half check.
import { join } from 'node:path';
import { ConfigError, readHarnessConfig } from './config.mjs';

export const TOOL = 'commits';
export const NO_SECTION = 'no "commits" section; run install';
export const CONVENTIONAL_RULES = [
  'body-leading-blank',
  'body-max-line-length',
  'footer-leading-blank',
  'footer-max-line-length',
  'header-max-length',
  'header-trim',
  'subject-case',
  'subject-empty',
  'subject-full-stop',
  'type-case',
  'type-empty',
  'type-enum',
];

const SECTION_KEYS = [
  'types',
  'scope',
  'headerMax',
  'titleMax',
  'squashSuffix',
  'breakingNeedsBang',
  'blankSecondLine',
  'pass',
  'conventional',
];
const TYPE = /^[a-z]+$/u;
const SEVERITIES = ['error', 'warning', 'off'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const dotted = (name) => `${TOOL}.${name}`;
const errorText = (err) => (err instanceof Error ? err.message : String(err));

// A value as an error message shows it: JSON, so strings are quoted and inner quotes escaped and an
// object never prints as `[object Object]`; `undefined` still has a name.
function shown(value) {
  return JSON.stringify(value) ?? String(value);
}

/** The defaults of design D3: today's rule, so an empty section changes nothing. */
export function defaultSettings() {
  return {
    types: ['feat', 'fix', 'perf', 'docs', 'chore', 'ci', 'build', 'refactor', 'test', 'style', 'revert'],
    scope: '[a-z0-9-]+',
    headerMax: 100,
    titleMax: 92,
    squashSuffix: false,
    breakingNeedsBang: false,
    blankSecondLine: false,
    pass: ['^Merge ', '^Revert "', '^Reapply "', '^fixup! ', '^squash! ', '^amend! '],
    conventional: {},
  };
}

/** The header pattern of design D3, with the user's scope wrapped so its own groups stay inside. */
export function headerPattern(s) {
  return new RegExp(`^(?<type>${s.types.join('|')})(?<scope>\\((?:${s.scope})\\))?(?<bang>!)?: \\S.*`, 'u');
}

/** The configured pass sources, compiled with `u` only. */
export function passPatterns(s) {
  return s.pass.map((source) => new RegExp(source, 'u'));
}

function unknownKeys(section, errors) {
  for (const name of Object.keys(section)) {
    if (!SECTION_KEYS.includes(name)) errors.push(`${dotted(name)}: unknown key ${shown(name)}`);
  }
}

function typesSetting(value, settings, errors) {
  const name = dotted('types');
  if (!Array.isArray(value)) {
    errors.push(`${name}: must be a non-empty array of lower-case words, not ${shown(value)}`);
    return;
  }
  if (value.length === 0) {
    errors.push(`${name}: must not be empty`);
    return;
  }
  const bad = value.findIndex((entry) => typeof entry !== 'string' || !TYPE.test(entry));
  if (bad !== -1) {
    errors.push(`${name}: ${shown(value[bad])} is not a lower-case word`);
    return;
  }
  settings.types = value;
}

// A scope must compile alone and inside the full header pattern, where a duplicate group name or a
// backreference can fail only in context; either failure is a setting error, not a stack trace.
function scopeSetting(value, settings, errors) {
  const name = dotted('scope');
  if (typeof value !== 'string') {
    errors.push(`${name}: must be a regular expression source, not ${shown(value)}`);
    return;
  }
  const previous = settings.scope;
  settings.scope = value;
  try {
    new RegExp(value, 'u');
    headerPattern(settings);
  } catch (err) {
    settings.scope = previous;
    errors.push(`${name}: ${shown(value)} is not a valid regular expression: ${errorText(err)}`);
  }
}

function positiveSetting(value, key, settings, errors) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    errors.push(`${dotted(key)}: must be a positive integer, not ${shown(value)}`);
    return;
  }
  settings[key] = value;
}

function booleanSetting(value, key, settings, errors) {
  if (typeof value !== 'boolean') {
    errors.push(`${dotted(key)}: must be a boolean, not ${shown(value)}`);
    return;
  }
  settings[key] = value;
}

// A pass entry's problem, with the compiler's own reason; null when it compiles.
function regexProblem(source) {
  if (typeof source !== 'string') return `must be a regular expression source, not ${shown(source)}`;
  try {
    new RegExp(source, 'u');
    return null;
  } catch (err) {
    return `${shown(source)} is not a valid regular expression: ${errorText(err)}`;
  }
}

function passSetting(value, settings, errors) {
  const name = dotted('pass');
  if (!Array.isArray(value)) {
    errors.push(`${name}: must be an array of regular expression sources, not ${shown(value)}`);
    return;
  }
  const patterns = [];
  value.forEach((source, index) => {
    const problem = regexProblem(source);
    if (problem === null) patterns.push(source);
    else errors.push(`${name}.${index}: ${problem}`);
  });
  if (patterns.length === value.length) settings.pass = patterns;
}

function severitySetting(rule, value, conventional, errors) {
  const name = `${dotted('conventional')}.${rule}`;
  if (!CONVENTIONAL_RULES.includes(rule)) {
    errors.push(`${name}: unknown rule ${shown(rule)}`);
    return;
  }
  if (!SEVERITIES.includes(value)) {
    errors.push(`${name}: must be "error", "warning" or "off", not ${shown(value)}`);
    return;
  }
  conventional[rule] = value;
}

function conventionalSetting(value, settings, errors) {
  if (!isObject(value)) {
    errors.push(`${dotted('conventional')}: must be an object of rule names to severities, not ${shown(value)}`);
    return;
  }
  const conventional = {};
  for (const [rule, severity] of Object.entries(value)) severitySetting(rule, severity, conventional, errors);
  settings.conventional = conventional;
}

// One line per key, in the order the settings table lists them; `types` first because the scope
// check builds the full header pattern with the chosen types.
function applyKeys(section, settings, errors) {
  if (section.types !== undefined) typesSetting(section.types, settings, errors);
  if (section.scope !== undefined) scopeSetting(section.scope, settings, errors);
  if (section.headerMax !== undefined) positiveSetting(section.headerMax, 'headerMax', settings, errors);
  if (section.titleMax !== undefined) positiveSetting(section.titleMax, 'titleMax', settings, errors);
  if (section.squashSuffix !== undefined) booleanSetting(section.squashSuffix, 'squashSuffix', settings, errors);
  if (section.breakingNeedsBang !== undefined)
    booleanSetting(section.breakingNeedsBang, 'breakingNeedsBang', settings, errors);
  if (section.blankSecondLine !== undefined)
    booleanSetting(section.blankSecondLine, 'blankSecondLine', settings, errors);
  if (section.pass !== undefined) passSetting(section.pass, settings, errors);
  if (section.conventional !== undefined) conventionalSetting(section.conventional, settings, errors);
}

/**
 * The settings the section carries, with every default filled, or every error in it. A missing
 * section means the defaults with `missing: true`; an error means lint must not check anything.
 */
export function parseSettings(section) {
  const settings = defaultSettings();
  if (section === undefined) return { settings, errors: [], missing: true };
  if (!isObject(section)) return { settings, errors: [`${TOOL}: must be an object`], missing: false };
  const errors = [];
  unknownKeys(section, errors);
  applyKeys(section, settings, errors);
  return { settings, errors, missing: false };
}

// ConfigError's JSON problems start with the config's absolute path, which the CLI already prints as
// `.agents/harness.json`; drop it there. "cannot read <file>: ..." names the failing file and keeps it.
function configErrorText(err, repoRoot) {
  const prefix = `${join(repoRoot, '.agents', 'harness.json')} `;
  return err.message.startsWith(prefix) ? err.message.slice(prefix.length) : err.message;
}

/**
 * The settings read from `.agents/harness.json`, and whether the section is missing. A ConfigError
 * is its message with `missing: false`; the section's own errors come from parseSettings.
 */
export function readSettings(repoRoot) {
  let config;
  try {
    config = readHarnessConfig(repoRoot);
  } catch (err) {
    if (err instanceof ConfigError)
      return { settings: defaultSettings(), errors: [configErrorText(err, repoRoot)], missing: false };
    throw err;
  }
  return parseSettings(config[TOOL]);
}
