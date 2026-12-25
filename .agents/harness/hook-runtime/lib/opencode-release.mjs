// Generated from modules/hook-runtime/src/hook-runtime/lib/opencode-release.mts by scripts/build.mts. Do not edit.
// The OpenCode skill cache (design D5): the newest release stamped into a published SKILL.md under
// $XDG_CACHE_HOME/opencode/skills, or undefined when the cache holds no release. Never throws: any
// unreadable folder or file just says nothing about the release.
import { closeSync, constants, fstatSync, openSync, readSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SKILL_MARKETPLACE } from './claude-release.mjs';
import { newestRelease } from './release.mjs';

export const OPENCODE_STAMP_KEY = `${SKILL_MARKETPLACE}-release`;

const SKILL_FILE = 'SKILL.md';
const MAX_CATALOGS = 32;
const MAX_SKILLS = 256;
// One budget for the whole walk: a cache with many catalogs must not turn into unbounded reads.
const MAX_READS = 512;
const MAX_SKILL_BYTES = 65536;
// Read with the size limit, never past it: one extra byte tells a grown file from a capped one.
const READ_BYTES = MAX_SKILL_BYTES + 1;
// Opening a path that was replaced by a FIFO must not wait for a writer.
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NONBLOCK;
// OpenCode downloads a skill into `<skill>.tmp-<uuid>` and renames it over the installed copy, so a
// staging folder is not an installed skill and its half-written stamp must not outrank one.
const STAGING = '.tmp-';

const BLANK = /^[ \t]*$/;
const COMMENT = /^[ \t]*#/;
const CLOSING = /^---[ \t]*$/;
// The publisher writes the metadata key literally, as plain, double-quoted or single-quoted text; the
// guard in scripts/skills/pages.mts refuses escapes and explicit keys. A leading byte order mark is
// stripped at the start of the parsed region (and the publisher keeps it, so it stays here). The colon
// must end the key, so `metadata:legacy:` and `metadata:value` are different keys.
const HEADER = /^\uFEFF?(?:"metadata"|'metadata'|metadata)[ \t]*:(?=[ \t]|$)/;
// A node property token (`&anchor`, `!tag`) and the whitespace that ends it.
const PROPERTY = /^[&!][^ \t]*[ \t]*/;
// A stamp value is double-quoted, single-quoted or plain. The key is a marketplace name, never a pattern.
const STAMP = new RegExp(`^${OPENCODE_STAMP_KEY}:[ \\t]*(?:"([^"]*)"|'([^']*)'|(\\S+))[ \\t]*$`);

const indentOf = (line) => line.search(/[^ \t]/);

// The length of the node properties that lead a line's content (`&details owner:` starts its entry at
// 9), so a property-led mapping entry is not mistaken for a standalone property line.
function propertyPrefix(text) {
  let at = 0;
  for (;;) {
    const match = PROPERTY.exec(text.slice(at));
    if (match === null || match[0].length === 0) return at;
    at += match[0].length;
  }
}

// A line's content under the header: 'scalar' for a block scalar or flow value, [indent, body] for a
// mapping entry, undefined for a blank line, a comment or a line holding only node properties.
function contentOf(line) {
  if (BLANK.test(line) || COMMENT.test(line)) return undefined;
  const indent = indentOf(line);
  const rest = line.slice(indent);
  const body = rest.slice(propertyPrefix(rest)).trimEnd();
  if (body === '' || body.startsWith('#')) return undefined;
  return /^[|>{[]/.test(body) ? 'scalar' : [indent, body];
}

// The stamp value on an entry line, or undefined when the line holds another entry.
function stampValue(body) {
  const match = STAMP.exec(body);
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3]);
}

// The header's remainder decides the value's style: empty, a comment or node properties (`&anchor`,
// `!tag`) leave a block mapping on the following lines, whose indented children can be entries. Any
// other inline text (`|`, `>`, `{`, `[`, a scalar) makes the value a scalar or a flow value, so its
// indented lines are content, never metadata entries.
function blockValue(rest) {
  const text = rest.trimStart();
  if (text === '' || text.startsWith('#')) return true;
  const length = propertyPrefix(text);
  if (length === 0) return false;
  const after = text.slice(length).trimEnd();
  return after === '' || after.startsWith('#');
}

// A line that opens a `metadata:` block mapping, rather than naming another key or holding a value.
function isMetadataHeader(line) {
  const match = HEADER.exec(line);
  return match !== null && blockValue(line.slice(match[0].length));
}

// The first content line inside the block, with its index, or undefined when a top-level line or the
// end of the frontmatter comes first. Blank and comment lines say nothing, even at column zero; a
// scalar first says the metadata value is not a mapping.
function firstContent(lines, start, end) {
  for (let i = start; i < end; i += 1) {
    const line = lines[i];
    if (BLANK.test(line) || COMMENT.test(line)) continue;
    if (indentOf(line) === 0) return undefined;
    const content = contentOf(line);
    if (content === undefined) continue;
    return content === 'scalar' ? 'scalar' : [i, content[0], content[1]];
  }
  return undefined;
}

// The stamp on a direct child of the metadata mapping: the first entry line at the indentation of
// the block's first entry. Nested entries, block scalars and flow values are skipped, blank and
// comment lines say nothing, and the next top-level key ends the block.
function stampAmong(lines, start, end) {
  const first = firstContent(lines, start, end);
  if (first === undefined || first === 'scalar') return undefined;
  const [at, indent] = first;
  for (let i = at; i < end; i += 1) {
    const line = lines[i];
    if (BLANK.test(line) || COMMENT.test(line)) continue;
    if (indentOf(line) === 0) return undefined;
    const content = contentOf(line);
    if (content === undefined || content === 'scalar') continue;
    if (content[0] !== indent) continue;
    const release = stampValue(content[1]);
    if (release !== undefined) return release;
  }
  return undefined;
}

// Only the frontmatter's top-level `metadata:` block counts: a `metadata:` in the body and a
// stamp-shaped line outside the frontmatter say nothing about the release.
function stampOf(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return undefined;
  const end = lines.findIndex((line, i) => i > 0 && CLOSING.test(line));
  if (end === -1) return undefined;
  const header = lines.findIndex((line, i) => i > 0 && i < end && isMetadataHeader(line));
  if (header === -1) return undefined;
  return stampAmong(lines, header + 1, end);
}

// $XDG_CACHE_HOME when set, else .cache under the home folder (the host's own rule).
function cacheRoot(env) {
  const base = env.XDG_CACHE_HOME || join(env.HOME || homedir(), '.cache');
  return join(base, 'opencode', 'skills');
}

// The folder names under `path`, sorted and capped; an unreadable path, or a file in its place, is empty.
// A staging folder is filtered before the cap, so it costs neither a slot nor a read.
function listDirs(path, cap) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.includes(STAGING))
      .map((entry) => entry.name)
      .sort()
      .slice(0, cap);
  } catch {
    return [];
  }
}

// A skill file read once through its own descriptor: the path can be replaced between the listing and
// the read by a FIFO or a device, so the open cannot block, and the size check and the read must see
// the same file. A read past the cap is skipped rather than trusted.
function readSkill(path) {
  let fd;
  try {
    fd = openSync(path, OPEN_FLAGS);
  } catch {
    return undefined;
  }
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile() || stats.size > MAX_SKILL_BYTES) return undefined;
    const buffer = Buffer.allocUnsafe(READ_BYTES);
    const length = readSync(fd, buffer, 0, READ_BYTES, 0);
    if (length > MAX_SKILL_BYTES) return undefined;
    return buffer.toString('utf8', 0, length);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

function stampedReleases(cache) {
  const values = [];
  let reads = 0;
  for (const catalog of listDirs(cache, MAX_CATALOGS)) {
    for (const skill of listDirs(join(cache, catalog), MAX_SKILLS)) {
      if (reads >= MAX_READS) return values;
      reads += 1;
      const text = readSkill(join(cache, catalog, skill, SKILL_FILE));
      const release = text === undefined ? undefined : stampOf(text);
      if (release !== undefined) values.push(release);
    }
  }
  return values;
}

/** The newest release stamped into a cached SKILL.md, else undefined. Never throws. */
export function opencodeSkillRelease(env = process.env) {
  try {
    return newestRelease(stampedReleases(cacheRoot(env)));
  } catch {
    return undefined;
  }
}
