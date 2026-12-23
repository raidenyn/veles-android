// Generated from modules/instruction-files/src/instruction-files/lib/frontmatter.mts by scripts/build.mts. Do not edit.
// The restricted rule-frontmatter grammar (design D7), a port of veles `parse_frontmatter`
// (`docs/checks/check_agent_files.py`): `key: scalar`, `key: ["a", "b"]` or `key:` with
// `  - "a"` items. A BOM and CRLF (and a lone CR) are tolerated; every other YAML construct is
// rejected with veles's message, whose `%r` is rendered by pyRepr.
import { pyRepr } from './py-repr.mjs';

const ALLOWED_KEYS = ['trigger', 'globs', 'paths'];
// A key line: `key:` starts a block list, `key: value` a scalar, and a second space belongs to the
// value, so `key:  x` is a padded scalar and fails.
const KEY_LINE = /^([A-Za-z][A-Za-z0-9_-]*):(?: (.*))?$/;
const DOUBLE_QUOTED = '"(?:[^"\\\\]|\\\\.)*"';
const FLOW_LIST = new RegExp(`^\\[(${DOUBLE_QUOTED}(?:, ${DOUBLE_QUOTED})*)\\]$`);
const BLOCK_ITEM = new RegExp(`^  - (${DOUBLE_QUOTED})$`);
const ANY_ITEM = new RegExp(DOUBLE_QUOTED, 'g');
const UNSUPPORTED_START = '\'"[]{}|>!%@`#,';

/** Frontmatter outside the restricted grammar; the message is veles's. */
export class FrontmatterError extends Error {}

/** The values by key, block lists as arrays; throws FrontmatterError on any other form. */
export function parseFrontmatter(text) {
  const lines = frontmatterLines(text);
  const start = openingLine(lines);
  const values = {};
  let blockKey = null;
  for (const line of lines.slice(start + 1)) {
    if (line === '---') {
      requireBlockItems(values, blockKey);
      return values;
    }
    if (blockKey !== null) {
      if (readBlockItem(line, values, blockKey)) continue;
      requireBlockItems(values, blockKey);
      blockKey = null;
    }
    if (line !== '') blockKey = readKeyLine(line, values);
  }
  throw new FrontmatterError('frontmatter is missing its closing `---` line');
}

/** The text with a leading BOM removed, CRLF and lone CR normalised, and every line rstripped. */
function frontmatterLines(text) {
  const body = text.startsWith('\ufeff') ? text.slice(1) : text;
  return body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').map(rstrip);
}

/** Python's `str.isspace()` set: JS whitespace plus the C0 separators and NEL, but not a BOM. */
function pythonSpace(char) {
  if (char === '\ufeff') return false;
  return /\s/u.test(char) || (char >= '\u001c' && char <= '\u001f') || char === '\u0085';
}

/** Python's `str.rstrip()` with no argument, so a padded key line is trimmed as veles trims it. */
function rstrip(line) {
  let end = line.length;
  while (end > 0 && pythonSpace(line[end - 1])) end -= 1;
  return line.slice(0, end);
}

/** Python's `str.strip()` with no argument, for the plain-scalar padding check. */
function stripSpace(value) {
  let start = 0;
  let end = value.length;
  while (start < end && pythonSpace(value[start])) start += 1;
  while (end > start && pythonSpace(value[end - 1])) end -= 1;
  return value.slice(start, end);
}

/** The index of the opening `---` line, after any leading blank lines. */
function openingLine(lines) {
  const start = lines.findIndex((line) => line !== '');
  if (start < 0 || lines[start] !== '---') throw new FrontmatterError('frontmatter must start with a `---` line');
  return start;
}

/** A block list's key must hold an item before the list ends or another key starts. */
function requireBlockItems(values, blockKey) {
  if (blockKey === null) return;
  if (values[blockKey].length > 0) return;
  throw new FrontmatterError(`\`${blockKey}\` has no list items`);
}

/** Appends one `  - "item"` line to the open block list; false when the line is not one. */
function readBlockItem(line, values, blockKey) {
  const match = BLOCK_ITEM.exec(line);
  if (match === null) return false;
  values[blockKey].push(quotedItem(match[1]));
  return true;
}

/** Stores one `key: …` line; returns the key when it opens a block list, else null. */
function readKeyLine(line, values) {
  if (line.includes('\t')) throw new FrontmatterError(`tabs are not allowed in frontmatter: ${pyRepr(line)}`);
  if (line.startsWith(' ')) {
    throw new FrontmatterError(`nested mappings and indentation are not supported: ${pyRepr(line)}`);
  }
  const match = KEY_LINE.exec(line);
  if (match === null) {
    throw new FrontmatterError(`expected \`key: value\` or \`key:\` in frontmatter: ${pyRepr(line)}`);
  }
  return storeValue(match[1], match[2], values);
}

function storeValue(key, value, values) {
  if (!ALLOWED_KEYS.includes(key)) throw new FrontmatterError(`unsupported frontmatter key ${pyRepr(key)}`);
  if (Object.hasOwn(values, key)) throw new FrontmatterError(`duplicate frontmatter key ${pyRepr(key)}`);
  if (value === undefined) {
    values[key] = [];
    return key;
  }
  values[key] = value.startsWith('[') ? flowList(value) : plainScalar(value);
  return null;
}

/** One plain, unquoted scalar; every other YAML form is outside the grammar. */
function plainScalar(value) {
  if (value === '' || value !== stripSpace(value)) {
    throw new FrontmatterError(`a plain scalar must not be empty or padded with whitespace: ${pyRepr(value)}`);
  }
  if (value.includes(':')) throw new FrontmatterError(`a plain scalar must not contain \`:\`: ${pyRepr(value)}`);
  if (value.includes('&') || value.includes('*')) {
    throw new FrontmatterError(`anchors and aliases are not supported: ${pyRepr(value)}`);
  }
  if (UNSUPPORTED_START.includes(value[0])) {
    throw new FrontmatterError(`unsupported YAML construct: ${pyRepr(value)}`);
  }
  return value;
}

/** A one-line list of double-quoted strings, for example `["a", "b"]`. */
function flowList(value) {
  if (value === '[]') throw new FrontmatterError('a list must hold at least one item');
  const match = FLOW_LIST.exec(value);
  if (match === null) {
    throw new FrontmatterError(`a list must be written as double-quoted strings, got ${pyRepr(value)}`);
  }
  return [...match[1].matchAll(ANY_ITEM)].map((item) => quotedItem(item[0]));
}

/** One double-quoted list item, accepting only the `\"` and `\\` escapes. */
function quotedItem(item) {
  const body = item.slice(1, -1);
  let out = '';
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char !== '\\') {
      out += char;
      continue;
    }
    const escaped = body[index + 1];
    if (escaped !== '"' && escaped !== '\\') throw new FrontmatterError(`unsupported escape sequence \\${escaped}`);
    out += escaped;
    index += 1;
  }
  return out;
}
