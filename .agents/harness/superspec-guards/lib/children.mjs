// Generated from modules/superspec-guards/src/superspec-guards/lib/children.mts by scripts/build.mts. Do not edit.
// Child classification (spec "Calls that start a child", "Child roles", "Continuing a child"; design
// D2, D6c): a pure function of the event, the repo root, the agent definitions on disk and the
// session's known children. It says whether a tool call starts a child and with which role; the
// guard records and denies elsewhere.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { isChildTool } from './child-tool.mjs';
import { maskCommand } from './mask.mjs';

const CLAUDE_SEARCH_TYPES = new Set(['Explore', 'Plan', 'claude-code-guide', 'web-fetch']);
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
// The markers are the Superspec child-role markers of raidenyn/superspec.
const MARKER_ROLES = new Map([
  ['<!-- superspec:child-role=reviewer-docs -->', 'review'],
  ['<!-- superspec:child-role=reviewer-implementation -->', 'review'],
  ['<!-- superspec:child-role=writer -->', 'writer'],
]);
// An agent name that is a plain file name: no path, no plugin prefix (`plug:agent`), no leading dot.
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
// The leading words the shipped gate patterns step over before the program.
const PREFIX_WORDS = new Set([
  'env',
  'command',
  'sudo',
  'time',
  'nohup',
  'exec',
  'if',
  'elif',
  'while',
  'until',
  'then',
  'do',
  'else',
  '!',
]);
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const CONFIG_ASSIGNMENT = 'OPENCODE_CONFIG_CONTENT=';

/** The child a call starts, with `target` for a continuation of a known child; null for none. */
export function classifyChild(event, repoRoot, known, home = homedir()) {
  const tool = event.tool;
  if (tool === undefined) return null;
  if (tool.kind === 'shell') return shellStart(event, tool.name);
  const continued = continuation(event, known);
  if (continued !== undefined) return continued;
  if (!isChildTool(event)) return null;
  const input = tool.input ?? {};
  const role =
    markedRole(input) ??
    (event.host === 'opencode' ? opencodeAgentRole(input, repoRoot, home) : claudeAgentRole(input, repoRoot, home));
  return { role, tool: tool.name, ampersand: false };
}

// The role a subagent prompt declares on its first non-whitespace line; null when it declares none.
function markedRole(input) {
  if (typeof input.prompt !== 'string') return null;
  return MARKER_ROLES.get(input.prompt.trimStart().split('\n', 1)[0].trimEnd()) ?? null;
}

function shellStart(event, tool) {
  if (typeof event.command !== 'string') return null;
  const child = shellChildRole(event.command);
  return child === null ? null : { role: child.role, tool, ampersand: child.ampersand };
}

// A continuation addresses a child by id: Claude Code `SendMessage` input `to`, OpenCode the subagent
// tool's input `sessionID`. A known target wins; a `SendMessage` to anything else is no child start,
// and an OpenCode call naming an unknown session falls through to its agent (undefined).
function continuation(event, known) {
  const tool = event.tool;
  if (event.host === 'claude-code' && tool.kind === 'other' && tool.name === 'SendMessage') {
    return knownStart(known, tool.input?.to, tool.name) ?? null;
  }
  if (event.host === 'opencode' && isChildTool(event)) {
    return knownStart(known, tool.input?.sessionID, tool.name) ?? undefined;
  }
  return undefined;
}

function knownStart(known, target, tool) {
  if (typeof target !== 'string' || target === '') return null;
  const match = known.find((child) => child.id === target);
  return match === undefined ? null : { role: match.role, tool, ampersand: false, target };
}

// --- Shell children ---

/** The strongest child role of a shell command's segments, from the command text alone. */
export function shellChildRole(command) {
  return shellRoleAt(command, false);
}

function shellRoleAt(command, nested) {
  const masked = maskCommand(command);
  const closers = closerIndexes(masked);
  let result = null;
  for (const segment of splitSegments(masked)) {
    result = strongest(result, segmentChild(command, masked, closers, segment, nested));
  }
  return result;
}

function strongest(a, b) {
  if (a === null || b === null) return a ?? b;
  return {
    role: a.role === 'writer' || b.role === 'writer' ? 'writer' : 'review',
    ampersand: a.ampersand || b.ampersand,
  };
}

/**
 * Split the masked command into segments at every nesting depth, keeping each segment's offsets. A
 * segment runs to the next separator at its own depth or the close of its group, so an outer segment
 * contains the segments of the groups inside it.
 */
export function splitSegments(masked) {
  const segments = [];
  const stack = [{ closer: null, segStart: 0, firstIndex: 0 }];
  let i = 0;
  while (i < masked.length) i = splitStep(masked, i, stack, segments);
  while (stack.length > 0) finishSegment(masked, stack.pop(), masked.length, segments, false);
  return segments;
}

function splitStep(masked, i, stack, segments) {
  const frame = stack[stack.length - 1];
  if (isEscaped(masked, i)) return i + 1;
  if (frame.closer !== null && closesGroup(masked, i, frame.closer)) {
    stack.pop();
    finishSegment(masked, frame, i, segments, false);
    return i + 1;
  }
  const closer = groupOpener(masked, i);
  if (closer !== null) {
    stack.push({ closer, segStart: i + 1, firstIndex: segments.length });
    return i + 1;
  }
  const separator = separatorAt(masked, i);
  if (separator === null) return i + 1;
  finishSegment(masked, frame, i, segments, separator.lone);
  frame.segStart = i + separator.length;
  frame.firstIndex = segments.length;
  return i + separator.length;
}

// A lone `&` backgrounds the segment before it and every segment found inside it (a group's).
function finishSegment(masked, frame, end, segments, lone) {
  const text = masked.slice(frame.segStart, end);
  if (text.trim() === '') return;
  segments.push({ text, start: frame.segStart, end, backgrounded: false });
  if (!lone) return;
  for (let k = frame.firstIndex; k < segments.length; k += 1) segments[k].backgrounded = true;
}

function closesGroup(masked, i, closer) {
  if (masked[i] !== closer) return false;
  return closer !== '}' || isStandalone(masked, i);
}

function groupOpener(masked, i) {
  const ch = masked[i];
  if (ch === '(') return ')';
  if (ch === '`') return '`';
  if (ch === '{' && isStandalone(masked, i)) return '}';
  return null;
}

// A reserved `{` or `}` is a word of its own: a blank or a separator on both sides.
function isStandalone(masked, i) {
  const before = i === 0 ? ' ' : masked[i - 1];
  const after = masked[i + 1] ?? ' ';
  return ' \t\n;&|(`'.includes(before) && ' \t\n;&|)'.includes(after);
}

function separatorAt(masked, i) {
  const ch = masked[i];
  const next = masked[i + 1];
  if (ch === ';' || ch === '\n') return { length: 1, lone: false };
  if (ch === '|') return { length: next === '|' || next === '&' ? 2 : 1, lone: false };
  if (ch !== '&') return null;
  if (next === '&') return { length: 2, lone: false };
  const previous = masked[i - 1];
  if (previous === '>' || previous === '<' || next === '>') return null;
  return { length: 1, lone: true };
}

function isEscaped(text, i) {
  let count = 0;
  for (let j = i - 1; j >= 0 && text[j] === '\\'; j -= 1) count += 1;
  return count % 2 === 1;
}

function segmentChild(command, masked, closers, segment, nested) {
  const words = readWords(masked, closers, segment.start, segment.end);
  const index = programIndex(words);
  if (index < 0) return null;
  const word = words[index].text;
  const program = word.slice(word.lastIndexOf('/') + 1);
  const args = () => words.slice(index + 1).map((w) => unquote(command.slice(w.start, w.end)));
  let child = null;
  if (program === 'claude') child = cliChild(claudeRole(args()));
  else if (program === 'opencode') child = cliChild(opencodeRunRole(args(), command, words.slice(0, index)));
  else if ((program === 'bash' || program === 'sh') && !nested) child = heredocChild(command, masked, words, index);
  if (child === null) return null;
  return { role: child.role, ampersand: child.ampersand || segment.backgrounded };
}

function cliChild(role) {
  return role === null ? null : { role, ampersand: false };
}

// Words of the masked text; a quoted region, `$(…)` or backticks stay inside one word. A word jumps
// over a group to its closer, so the enclosing segments do not read a nested group again.
function readWords(masked, closers, start, end) {
  const words = [];
  let i = start;
  while (i < end) {
    if (isBlank(masked[i])) {
      i += 1;
      continue;
    }
    let wordEnd = i;
    while (wordEnd < end && !isBlank(masked[wordEnd])) {
      wordEnd = closers[wordEnd] >= 0 ? Math.min(closers[wordEnd] + 1, end) : wordEnd + 1;
    }
    words.push({ text: masked.slice(i, wordEnd), start: i, end: wordEnd });
    i = wordEnd;
  }
  return words;
}

// For each opener of a quoted region, `(` or backtick, the index of its closer (the command length
// when it never closes); -1 elsewhere. Masking leaves only spaces inside quotes, so a quote
// character closes the region it opened, and a substitution inside double quotes nests its own.
function closerIndexes(masked) {
  const closers = new Int32Array(masked.length).fill(-1);
  const open = [];
  for (let i = 0; i < masked.length; i += 1) {
    const ch = masked[i];
    const top = open[open.length - 1];
    const topChar = top === undefined ? undefined : masked[top];
    if ((ch === ')' && topChar === '(') || (isQuoteOrTick(ch) && topChar === ch)) closers[open.pop()] = i;
    else if (ch === '(' || isQuoteOrTick(ch)) open.push(i);
  }
  for (const index of open) closers[index] = masked.length;
  return closers;
}

function isQuoteOrTick(ch) {
  return ch === '`' || ch === "'" || ch === '"';
}

// The program is the first word at a command position as the gate patterns define it; a segment that
// opens a group has its program found by the group's own segments.
function programIndex(words) {
  let k = 0;
  for (let next = skipPrefix(words, k); next !== k; next = skipPrefix(words, k)) k = next;
  const first = words[k]?.text;
  if (first === undefined || first.startsWith('(') || first === '{') return -1;
  return k;
}

function skipPrefix(words, k) {
  const word = words[k]?.text;
  if (word === undefined) return k;
  if (PREFIX_WORDS.has(word) || ASSIGNMENT.test(word)) return k + 1;
  if (word === 'timeout') return Math.min(k + 2, words.length);
  if (word === 'nice') return k + 1 + niceOptionWords(words[k + 1]?.text);
  return k;
}

function niceOptionWords(option) {
  if (option === '-n') return 2;
  if (option !== undefined && /^-(?:n[^-\s]\S*|\d+)$/.test(option)) return 1;
  return 0;
}

function claudeRole(args) {
  if (!args.some((arg) => arg === '-p' || arg === '--print')) return null;
  return flagValue(args, '--permission-mode') === 'plan' ? 'review' : 'writer';
}

// A review only when the segment's own OPENCODE_CONFIG_CONTENT denies edits to the agent `--agent` names.
function opencodeRunRole(args, command, prefix) {
  if (!args.includes('run')) return null;
  const agent = flagValue(args, '--agent');
  const assignment = prefix.findLast((w) => w.text.startsWith(CONFIG_ASSIGNMENT));
  if (agent === undefined || assignment === undefined) return 'writer';
  const value = unquote(command.slice(assignment.start + CONFIG_ASSIGNMENT.length, assignment.end));
  try {
    const config = JSON.parse(value);
    const definition = ownValue(config?.agent, agent);
    return definition?.permission?.edit === 'deny' ? 'review' : 'writer';
  } catch {
    return 'writer';
  }
}

// The last value of a flag, in either `--flag value` or `--flag=value` form.
function flagValue(args, flag) {
  let value;
  args.forEach((arg, k) => {
    if (arg === flag) value = args[k + 1];
    else if (arg.startsWith(`${flag}=`)) value = arg.slice(flag.length + 1);
  });
  return value;
}

// A `bash` or `sh` segment fed a heredoc: its unmasked body is classified as a command, one level deep.
function heredocChild(command, masked, words, index) {
  const operator = words.slice(index + 1).find((w) => w.text.startsWith('<<') && !w.text.startsWith('<<<'));
  if (operator === undefined) return null;
  let raw = command.slice(operator.start + 2, operator.end);
  const stripTabs = raw.startsWith('-');
  if (stripTabs) raw = raw.slice(1);
  if (raw === '') {
    const next = words[words.indexOf(operator) + 1];
    raw = next === undefined ? '' : command.slice(next.start, next.end);
  }
  const delimiter = unquote(raw);
  const bodyStart = masked.indexOf('\n', operator.end) + 1;
  if (delimiter === '' || bodyStart === 0) return null;
  return shellRoleAt(command.slice(bodyStart, heredocBodyEnd(command, bodyStart, delimiter, stripTabs)), true);
}

function heredocBodyEnd(command, start, delimiter, stripTabs) {
  let i = start;
  while (i < command.length) {
    const found = command.indexOf('\n', i);
    const lineEnd = found === -1 ? command.length : found;
    let line = command.slice(i, lineEnd).replace(/\r$/, '');
    if (stripTabs) line = line.replace(/^\t+/, '');
    if (line === delimiter) return i;
    i = lineEnd + 1;
  }
  return command.length;
}

// Shell quote removal for one word: single quotes literal, double quotes with their escapes, a bare
// backslash escaping the next character.
function unquote(raw) {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "'") {
      const close = raw.indexOf("'", i + 1);
      const end = close === -1 ? raw.length : close;
      out += raw.slice(i + 1, end);
      i = end + 1;
    } else if (ch === '"') {
      i = readDoubleQuoted(raw, i + 1, (text) => {
        out += text;
      });
    } else {
      out += ch === '\\' && i + 1 < raw.length ? raw[++i] : ch;
      i += 1;
    }
  }
  return out;
}

function readDoubleQuoted(raw, start, emit) {
  let i = start;
  while (i < raw.length && raw[i] !== '"') {
    if (raw[i] === '\\' && '"\\$`\n'.includes(raw[i + 1] ?? 'x')) {
      emit(raw[i + 1]);
      i += 2;
    } else {
      emit(raw[i]);
      i += 1;
    }
  }
  return i + 1;
}

function isBlank(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

// --- Subagent definitions ---

// A Claude Code subagent type is a search when built in as one, or when its agent file (project, else
// user) lists tools without an edit tool or disallows all four; anything else, or unreadable, is a writer.
function claudeAgentRole(input, repoRoot, home) {
  const type = input.subagent_type;
  if (typeof type !== 'string' || !SAFE_NAME.test(type)) return 'writer';
  if (CLAUDE_SEARCH_TYPES.has(type)) return 'search';
  for (const dir of [repoRoot, home]) {
    const source = readSource(join(dir, '.claude', 'agents', `${type}.md`));
    if (source === 'error') return 'writer';
    if (source !== 'absent') return claudeFileDeniesEdits(source.text) ? 'search' : 'writer';
  }
  return 'writer';
}

function claudeFileDeniesEdits(text) {
  const lines = frontmatterLines(text);
  const tools = frontmatterList(lines, 'tools');
  if (tools !== null && tools.length > 0 && !tools.includes('*')) {
    if (!tools.some((tool) => EDIT_TOOLS.includes(tool.replace(/\(.*$/s, '').trim()))) return true;
  }
  const disallowed = frontmatterList(lines, 'disallowedTools');
  return disallowed !== null && EDIT_TOOLS.every((tool) => disallowed.includes(tool));
}

// An OpenCode agent is a search when it is `explore` or its first definition (project, else user)
// denies edits; a definition that cannot be read or parsed counts as one that allows them.
function opencodeAgentRole(input, repoRoot, home) {
  const agent = typeof input.agent === 'string' ? input.agent : input.subagent_type;
  if (typeof agent !== 'string' || !SAFE_NAME.test(agent)) return 'writer';
  if (agent === 'explore') return 'search';
  const places = [
    { config: repoRoot, agents: join(repoRoot, '.opencode') },
    { config: join(home, '.config', 'opencode'), agents: join(home, '.config', 'opencode') },
  ];
  for (const place of places) {
    const denies = opencodeDefinition(place.config, place.agents, agent);
    if (denies !== undefined) return denies ? 'search' : 'writer';
  }
  return 'writer';
}

// Whether the first definition found in one place denies edits; undefined when it defines none.
function opencodeDefinition(configDir, agentsDir, agent) {
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    const denies = jsonDefinition(join(configDir, name), agent);
    if (denies !== undefined) return denies;
  }
  for (const folder of ['agent', 'agents']) {
    const source = readSource(join(agentsDir, folder, `${agent}.md`));
    if (source === 'error') return false;
    if (source !== 'absent') return markdownDeniesEdits(source.text);
  }
  return undefined;
}

function jsonDefinition(path, agent) {
  const source = readSource(path);
  if (source === 'absent') return undefined;
  if (source === 'error') return false;
  try {
    const config = JSON.parse(stripJsonComments(source.text));
    const definition = ownValue(config?.agent, agent);
    if (definition === undefined) return undefined;
    return definitionDeniesEdits(definition?.permission?.edit, definition?.tools);
  } catch {
    return false;
  }
}

function markdownDeniesEdits(text) {
  const lines = frontmatterLines(text);
  return definitionDeniesEdits(frontmatterMapping(lines, 'permission')?.edit, frontmatterMapping(lines, 'tools'));
}

function definitionDeniesEdits(edit, tools) {
  if (edit === 'deny') return true;
  return ['edit', 'write', 'patch'].every((tool) => tools?.[tool] === false || tools?.[tool] === 'false');
}

function ownValue(object, key) {
  return object !== null && typeof object === 'object' && Object.hasOwn(object, key) ? object[key] : undefined;
}

function readSource(path) {
  try {
    return { text: readFileSync(path, 'utf8') };
  } catch (error) {
    return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 'absent' : 'error';
  }
}

// --- Small readers: frontmatter keys and JSONC comments ---

function frontmatterLines(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return [];
  const end = lines.findIndex((line, k) => k > 0 && line.trim() === '---');
  return end === -1 ? [] : lines.slice(1, end);
}

// A top-level key's inline value and the indented (or `- item`) lines under it; null when absent.
function frontmatterKey(lines, key) {
  const index = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (index === -1) return null;
  const block = [];
  for (let k = index + 1; k < lines.length && /^(?:\s|-|$)/.test(lines[k]); k += 1) block.push(lines[k]);
  return { inline: lines[index].slice(key.length + 1).trim(), block };
}

// A comma list, a flow `[a, b]` list or a YAML `- item` list.
function frontmatterList(lines, key) {
  const entry = frontmatterKey(lines, key);
  if (entry === null) return null;
  const items =
    entry.inline === ''
      ? entry.block.map((line) => /^\s*-\s*(.*)$/.exec(line)?.[1] ?? '')
      : entry.inline.replace(/^\[|\]$/g, '').split(',');
  return items.map(cleanScalar).filter((item) => item !== '');
}

// A flow `{ a: b }` mapping or a block mapping at the first indentation under the key.
function frontmatterMapping(lines, key) {
  const entry = frontmatterKey(lines, key);
  if (entry === null) return null;
  const pairs = entry.inline.startsWith('{')
    ? entry.inline.replace(/^\{|\}$/g, '').split(',')
    : blockPairs(entry.block);
  const mapping = {};
  for (const pair of pairs) {
    const colon = pair.indexOf(':');
    if (colon !== -1) mapping[cleanScalar(pair.slice(0, colon))] = cleanScalar(pair.slice(colon + 1));
  }
  return mapping;
}

function blockPairs(block) {
  const indent = /^\s*/.exec(block.find((line) => line.trim() !== '') ?? '')?.[0] ?? '';
  return block.filter((line) => line.startsWith(indent) && !/^\s/.test(line.slice(indent.length)));
}

function cleanScalar(value) {
  return value.trim().replace(/^(['"])(.*)\1$/, '$2');
}

function stripJsonComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const end = text[i] === '"' ? jsonStringEnd(text, i) : i + 1;
    const skip = commentEnd(text, i);
    if (skip === i) out += text.slice(i, end);
    i = skip === i ? end : skip;
  }
  return out;
}

// The index after a `//` or `/* */` comment that starts at i, or i when none starts there.
function commentEnd(text, i) {
  if (text[i] !== '/') return i;
  if (text[i + 1] === '/') {
    const newline = text.indexOf('\n', i);
    return newline === -1 ? text.length : newline;
  }
  if (text[i + 1] !== '*') return i;
  const close = text.indexOf('*/', i + 2);
  return close === -1 ? text.length : close + 2;
}

function jsonStringEnd(text, start) {
  let i = start + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
  return Math.min(i + 1, text.length);
}
