// Generated from modules/rule-engine/src/rule-engine/lib/rules.mts by scripts/build.mts. Do not edit.
// The hooked-rule grammar (design D3, ported line by line from veles's scripts/agent_rules.py):
// `---` frontmatter with a double-quoted `pointer` and the lists `skills`, `commands`, `gates`,
// `stops`, `protects`, `requires` and `exempt`, then a body.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const RULES_DIR = '.agents/hooked-rules';
/** The folder of a plug-in's shipped rules, next to its own files. */
export const SHIPPED_DIR = 'rules';
export const BODY_LIMIT = 4096;
// The most bytes read from one rule file; a larger file is an error. A valid rule is far smaller
// (the body cap plus its frontmatter), so the cap only bounds what a damaged file can cost.
export const RULE_FILE_LIMIT = 65536;

export class RuleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuleError';
  }
}

const SCALAR_KEYS = ['pointer'];
const LIST_KEYS = ['skills', 'commands', 'gates', 'stops', 'protects', 'requires', 'exempt'];
const RULE_KEYS = new Set([...SCALAR_KEYS, ...LIST_KEYS]);
// No key is rejected as unsupported any more (design D1): `requires` and `exempt` parse below, and
// `stops` keeps its 0.2.0 checks.
// The OpenSpec 1.x `opsx:` names OpenSpec 2 replaced, from its "Upgrade to 2.0" table. A name outside
// this map is still rejected; its error just cannot name a replacement.
const OPSX = {
  sync: 'openspec-sync-specs',
  propose: 'openspec-propose',
  explore: 'openspec-explore',
  onboard: 'openspec-onboard',
  apply: 'openspec-apply-change',
  update: 'openspec-update-change',
  archive: 'openspec-archive-change',
  new: 'openspec-new-change',
  continue: 'openspec-continue-change',
  ff: 'openspec-ff-change',
  verify: 'openspec-verify-change',
  'bulk-archive': 'openspec-bulk-archive-change',
};
const OPSX_PREFIX = 'opsx:';

const FRONTMATTER_KEY_RE = /^([A-Za-z][A-Za-z0-9_-]*):(?: ([\s\S]*))?$/;
const FRONTMATTER_ITEM = '"(?:[^"\\\\]|\\\\.)*"';
const FRONTMATTER_QUOTED_RE = new RegExp(`^${FRONTMATTER_ITEM}$`);
const FRONTMATTER_FLOW_RE = new RegExp(`^\\[(${FRONTMATTER_ITEM}(?:, ${FRONTMATTER_ITEM})*)\\]$`);
const FRONTMATTER_BLOCK_RE = new RegExp(`^  - (${FRONTMATTER_ITEM})$`);
const FRONTMATTER_ITEM_RE = new RegExp(FRONTMATTER_ITEM, 'g');

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const messageOf = (error) => (error instanceof Error ? error.message : String(error));

// Decode one double-quoted string, accepting only the \" and \\ escapes.
function quoted(item) {
  const body = item.slice(1, -1);
  let decoded = '';
  for (let index = 0; index < body.length; index += 1) {
    const character = body[index];
    if (character === '\\') {
      const escaped = body[index + 1];
      if (escaped !== '"' && escaped !== '\\') throw new RuleError(`unsupported escape sequence \\${escaped}`);
      decoded += escaped;
      index += 1;
    } else {
      decoded += character;
    }
  }
  return decoded;
}

// A one-line list of double-quoted strings, for example ["a", "b"].
function flow(value) {
  if (value === '[]') throw new RuleError('a list must hold at least one item');
  const match = FRONTMATTER_FLOW_RE.exec(value);
  if (match === null)
    throw new RuleError(`a list must be written as double-quoted strings, got ${JSON.stringify(value)}`);
  return [...match[1].matchAll(FRONTMATTER_ITEM_RE)].map((item) => quoted(item[0]));
}

// A double-quoted scalar; plain scalars are outside the hooked-rule grammar.
function scalar(key, value) {
  if (value === null || !FRONTMATTER_QUOTED_RE.test(value))
    throw new RuleError(
      `\`${key}\` must be a double-quoted string, got ${value === null ? 'nothing' : JSON.stringify(value)}`,
    );
  return quoted(value);
}

// The index of the first non-blank line: the frontmatter's opening marker.
function frontmatterStart(lines) {
  for (const [index, line] of lines.entries()) {
    if (line.trimEnd() !== '') return index;
  }
  throw new RuleError('frontmatter must start with a `---` line');
}

// A tab anywhere on a frontmatter line is an error, including one a trailing trim would hide and
// one inside a block-list item.
function tabError(raw) {
  return new RuleError(`tabs are not allowed in frontmatter: ${JSON.stringify(raw)}`);
}

// A block-list item of the open block, appended when the line is one.
function blockItem(parse, line) {
  const item = FRONTMATTER_BLOCK_RE.exec(line);
  if (item === null) return false;
  parse.block?.push(quoted(item[1]));
  return true;
}

// End the open block; a block that got no item is an error whether the closing marker or a key ends it.
function endBlock(parse) {
  if (parse.blockKey !== null && parse.block !== null && parse.block.length === 0)
    throw new RuleError(`\`${parse.blockKey}\` has no list items`);
  parse.blockKey = null;
  parse.block = null;
}

// A `key: value` or `key:` line: set the value, or open a block list.
function settingLine(parse, line) {
  const match = FRONTMATTER_KEY_RE.exec(line);
  if (match === null)
    throw new RuleError(`expected \`key: value\` or \`key:\` in frontmatter: ${JSON.stringify(line)}`);
  const key = match[1];
  const value = match[2] ?? null;
  if (!RULE_KEYS.has(key)) throw new RuleError(`unsupported frontmatter key ${JSON.stringify(key)}`);
  if (parse.values.has(key)) throw new RuleError(`duplicate frontmatter key ${JSON.stringify(key)}`);
  if (SCALAR_KEYS.includes(key)) {
    parse.values.set(key, scalar(key, value));
  } else if (value === null) {
    const block = [];
    parse.block = block;
    parse.blockKey = key;
    parse.values.set(key, block);
  } else if (value.startsWith('[')) {
    parse.values.set(key, flow(value));
  } else {
    throw new RuleError(`\`${key}\` must be a list of double-quoted strings, got ${JSON.stringify(value)}`);
  }
}

// Apply one frontmatter line to the parse; true when it is the closing marker.
function frontmatterLine(parse, raw) {
  const line = raw.trimEnd();
  if (line === '---') {
    if (raw.includes('\t')) throw tabError(raw);
    endBlock(parse);
    return true;
  }
  if (raw.includes('\t')) throw tabError(raw);
  if (parse.blockKey !== null && parse.block !== null) {
    if (blockItem(parse, line)) return false;
    endBlock(parse);
  }
  if (line === '') return false;
  if (line.startsWith(' '))
    throw new RuleError(`nested mappings and indentation are not supported: ${JSON.stringify(line)}`);
  settingLine(parse, line);
  return false;
}

// Parse the frontmatter in one pass from its opening line; close is the index of its closing marker.
// The missing-closing error is thrown only after the pass, so an earlier line's error still wins.
function parseFrontmatter(lines, start) {
  const parse = { values: new Map(), blockKey: null, block: null };
  for (let index = start + 1; index < lines.length; index += 1) {
    if (frontmatterLine(parse, lines[index])) return { values: parse.values, close: index };
  }
  throw new RuleError('frontmatter is missing its closing `---` line');
}

// The text may use CRLF or a lone CR and start with a UTF-8 BOM.
function split(text) {
  if (text.startsWith('\uFEFF')) text = text.slice(1);
  const pieces = text.split(/(\r\n|\r|\n)/); // line, terminator, line, terminator, ..., line
  const lines = pieces.filter((_, index) => index % 2 === 0);
  const start = frontmatterStart(lines);
  const opening = lines[start];
  // The delimiter checks below trim before comparing, so a tab after either `---` must be rejected
  // on the raw line, before the trim can hide it.
  if (opening.includes('\t')) throw new RuleError(`tabs are not allowed in frontmatter: ${JSON.stringify(opening)}`);
  if (opening.trimEnd() !== '---') throw new RuleError('frontmatter must start with a `---` line');
  const { values, close } = parseFrontmatter(lines, start);
  // The body is everything after the closing `---` line with LF line endings; originalBody is the
  // same text before normalisation, which is what the size cap counts.
  return { values, body: lines.slice(close + 1).join('\n'), originalBody: pieces.slice(2 * close + 2).join('') };
}

function patterns(key, sources) {
  return sources.map((source) => {
    try {
      return { source, regex: new RegExp(source, 'u') };
    } catch (error) {
      throw new RuleError(
        `\`${key}\` holds an invalid regex ${JSON.stringify(source.slice(0, 80))}: ${messageOf(error)}`,
      );
    }
  });
}

const listValue = (values, key) => {
  const value = values.get(key);
  return Array.isArray(value) ? value : [];
};

// The proof names a `requires` entry holds: trimmed non-empty strings, in order, without duplicates.
function proofNames(items) {
  const names = [];
  for (const item of items) {
    const name = item.trim();
    if (name === '') throw new RuleError('`requires` holds an empty proof name');
    if (names.includes(name)) throw new RuleError(`\`requires\` holds a duplicate proof name ${JSON.stringify(name)}`);
    names.push(name);
  }
  return names;
}

// The config that switches one predicate on, written exactly as `.agents/harness.json` shows it.
const switchHint = (names) => `"rule-engine": {"stops": [${names.map((name) => JSON.stringify(name)).join(', ')}]}`;

// An `opsx:` entry is an OpenSpec 1.x name; OpenSpec 2 removed those commands, so the rule must list
// the 2.x skill instead. The replacement is named whenever the table has the old one as an own key,
// so a name such as `opsx:constructor` cannot pick up an `Object.prototype` member.
function opsxError(name) {
  const old = name.slice(OPSX_PREFIX.length);
  const instead = Object.hasOwn(OPSX, old)
    ? `list \`${OPSX[old]}\` instead`
    : 'list the OpenSpec 2 skill that replaced it';
  return new RuleError(`\`${name}\` cannot be a skill: OpenSpec 2 removed the /opsx:* commands; ${instead}`);
}

// One `protects` entry without its trailing `/`: a plain path inside the repository, written with
// forward slashes. A pattern is rejected rather than read as a literal path that protects nothing.
function protectedPath(item) {
  const path = item.endsWith('/') ? item.slice(0, -1) : item;
  const plain = !/[\\*]/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
  if (!plain)
    throw new RuleError(
      `\`protects\` needs plain paths inside the repository, with forward slashes and no \`*\`, got ${JSON.stringify(item)}`,
    );
  return path;
}

/** Parse one hooked rule file's text into a Rule shown at `path`, or throw RuleError. */
export function parseRule(name, text, options = {}, path = `${RULES_DIR}/${name}`) {
  const { values, body, originalBody } = split(text);
  const pointer = values.get('pointer');
  if (pointer === undefined) throw new RuleError('`pointer` is required');
  if (!pointer.trim()) throw new RuleError('`pointer` must not be empty');
  const skills = listValue(values, 'skills');
  for (const skill of skills) {
    if (skill.startsWith(OPSX_PREFIX)) throw opsxError(skill);
  }
  const commands = patterns('commands', listValue(values, 'commands'));
  const gates = patterns('gates', listValue(values, 'gates'));
  const requires = proofNames(listValue(values, 'requires'));
  const exempt = patterns('exempt', listValue(values, 'exempt'));
  // veles's dependency checks, after compiling so an invalid regex is named first.
  if (requires.length > 0 && gates.length === 0) throw new RuleError('`requires` needs a non-empty `gates` list');
  if (exempt.length > 0 && requires.length === 0) throw new RuleError('`exempt` needs a non-empty `requires` list');
  const listed = listValue(values, 'stops');
  const switchedOn = options.stops ?? [];
  for (const stop of listed) {
    if (!switchedOn.includes(stop))
      throw new RuleError(
        `stop predicate ${JSON.stringify(stop)} is not switched on; switch it on in .agents/harness.json with ${switchHint([stop])}`,
      );
  }
  const offered = options.offeredStops;
  const lost = offered === undefined ? [] : listed.filter((stop) => !offered.includes(stop));
  const stops = listed.filter((stop) => !lost.includes(stop));
  const protects = listValue(values, 'protects').map(protectedPath);
  if ([skills, commands, gates, listed, protects].every((list) => list.length === 0)) {
    throw new RuleError('a rule needs at least one entry in `skills`, `commands`, `gates`, `stops` or `protects`');
  }
  const size = Buffer.byteLength(originalBody, 'utf8');
  if (size > BODY_LIMIT) throw new RuleError(`the body is ${size} bytes, over the ${BODY_LIMIT} byte limit`);
  if (!ruleText(body)) throw new RuleError('the body is empty; a rule needs text to show at its moments and gates');
  return {
    name,
    path,
    sha256: createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex'),
    pointer: pointer,
    skills,
    commands,
    gates,
    stops,
    protects,
    ...(lost.length > 0 ? { lost } : {}),
    requires,
    exempt,
    body,
  };
}

/** The rule's text: its body without leading or trailing blank lines. */
export function ruleText(body) {
  const lines = body.split('\n');
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.join('\n');
}

// The bytes of the regular file at path, read without following a symlink; RuleError otherwise.
function readRuleFile(path) {
  let stats;
  try {
    stats = lstatSync(path);
  } catch (error) {
    throw new RuleError(`cannot be read: ${messageOf(error)}`);
  }
  if (stats.isSymbolicLink()) throw new RuleError('is a symlink; hooked rules are regular files');
  if (!stats.isFile()) throw new RuleError('is not a regular file; hooked rules are regular files');
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = openSync(path, flags);
  } catch (error) {
    throw new RuleError(`cannot be read: ${messageOf(error)}`);
  }
  try {
    if (!fstatSync(fd).isFile()) throw new RuleError('is not a regular file; hooked rules are regular files');
    const chunks = [];
    const buffer = Buffer.alloc(RULE_FILE_LIMIT + 1);
    let size = 0;
    while (size <= RULE_FILE_LIMIT) {
      const read = readSync(fd, buffer, 0, RULE_FILE_LIMIT + 1 - size, null);
      if (read === 0) break;
      chunks.push(Buffer.from(buffer.subarray(0, read)));
      size += read;
    }
    if (size > RULE_FILE_LIMIT) throw new RuleError(`is larger than ${RULE_FILE_LIMIT} bytes`);
    return Buffer.concat(chunks);
  } finally {
    closeSync(fd);
  }
}

// The entries of the repository rules folder, or the folder failure that stops the whole load. A
// missing folder holds no rules.
function repositoryNames(repoRoot) {
  const directory = join(repoRoot, RULES_DIR);
  try {
    // A regular file where the folder belongs is a folder failure, not an empty rules set; `check`
    // and `install` must reject it, and the handler must surface it through the fail-open notice.
    if (!statSync(directory).isDirectory())
      return { names: [], failure: { path: RULES_DIR, message: 'is not a directory', directory: true } };
    return { names: readdirSync(directory), failure: null };
  } catch (error) {
    if (error.code === 'ENOENT') return { names: [], failure: null };
    return {
      names: [],
      failure: { path: RULES_DIR, message: `cannot be read: ${messageOf(error)}`, directory: true },
    };
  }
}

// The enabled shipped rules no repository file of the same name replaces.
function shippedSources(options, taken) {
  const enabled = new Set(options.enabled ?? []);
  return (options.shipped ?? [])
    .filter((rule) => enabled.has(rule.name) && !taken.has(`${rule.name}.md`))
    .map((rule) => ({ name: `${rule.name}.md`, text: rule.text, path: rule.path, shipped: true }));
}

// One rule file read and parsed, or the issue that names it by its shown path; a shipped rule's issue
// is marked so.
function loadSource(source, options) {
  const loaded = readSource(source, options);
  return source.shipped && !('sha256' in loaded) ? { ...loaded, shipped: true } : loaded;
}

// One rule file read and parsed, or the issue that names it by its shown path.
function readSource(source, options) {
  const { name, path } = source;
  // A name with a line break cannot be one pointer-block line; reject it like any invalid rule.
  if (name.includes('\n') || name.includes('\r'))
    return { path, message: 'its file name contains a line break, which the AGENTS.md pointer block cannot represent' };
  try {
    return parseRule(name, source.text ?? readRuleText(source.file), options, path);
  } catch (error) {
    if (error instanceof RuleError) return { path, message: error.message };
    return { path, message: `cannot be read: ${messageOf(error)}` };
  }
}

/** The text of the regular UTF-8 rule file at `file`, or RuleError. */
export function readRuleText(file) {
  const raw = readRuleFile(file);
  try {
    return decoder.decode(raw);
  } catch (error) {
    throw new RuleError(`is not valid UTF-8: ${messageOf(error)}`);
  }
}

/** The loader options of a parsed config section and what the loaded plug-ins ship and offer. */
export function ruleOptions(config, plugins) {
  return { stops: config.stops, offeredStops: plugins.stops, shipped: plugins.shipped, enabled: config.rules };
}

// The issues of the stops a valid rule lost: it works without them, and `check` still fails.
const lostStops = (rule) =>
  (rule.lost ?? []).map((stop) => ({
    path: rule.path,
    message: `stop ${JSON.stringify(stop)} is switched on, but no loaded plug-in offers it; the rest of the rule works`,
    dropped: true,
  }));

/**
 * The rules of repoRoot's `.agents/hooked-rules/` folder merged with the enabled shipped rules, a repository
 * file winning over a shipped rule of the same file name, sorted by name, with one error per invalid
 * file. A failure to read the folder itself is the only error then.
 */
export function loadRules(repoRoot, options = {}) {
  const { names, failure } = repositoryNames(repoRoot);
  if (failure !== null) return { rules: [], errors: [failure] };
  const local = names.filter((name) => name.endsWith('.md'));
  const sources = [
    ...local.map((name) => ({
      name,
      file: join(repoRoot, RULES_DIR, name),
      path: `${RULES_DIR}/${name}`,
      shipped: false,
    })),
    ...shippedSources(options, new Set(local)),
  ].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const rules = [];
  const errors = [];
  for (const source of sources) {
    const loaded = loadSource(source, options);
    if (!('sha256' in loaded)) errors.push(loaded);
    else {
      rules.push(loaded);
      errors.push(...lostStops(loaded));
    }
  }
  return { rules, errors };
}
