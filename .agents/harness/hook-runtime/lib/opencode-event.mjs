// Generated from modules/hook-runtime/src/hook-runtime/lib/opencode-event.mts by scripts/build.mts. Do not edit.
// Pure OpenCode adapter helpers: the identifier/event constants, the deadline rule, and the tool
// input to normalized tool event mapping. Everything here is a plain function of its arguments.
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { skillFromPath } from './skill-path.mjs';
import { CLEANUP_MS, DEFAULT_DEADLINE_MS } from './runtime.mjs';

export const HOST = 'opencode';
export const LOOKUP_MS = 2000; // budget of one ctx.session.get call
export const MAX_DEPTH = 16; // parentID walk cap
export const CALLBACK_MS = CLEANUP_MS; // bound on synthetic, ack and release
// Streamed events never start a session from `onEvent`, so they never start a session record lookup.
// Every other event (a turn end, a compaction, the terminal failures) keeps the `knownOwn` start.
export const STREAMED = /^session\.(?:text|step|tool)\./;
export const JOIN = '\n\n';

const KINDS = {
  shell: 'shell',
  bash: 'shell',
  patch: 'edit',
  edit: 'edit',
  write: 'edit',
  read: 'read',
  glob: 'read',
  grep: 'read',
  skill: 'skill',
};

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const errText = (err) => (err instanceof Error ? err.message : String(err));
export const isId = (v) => typeof v === 'string' && v !== '';
export const unique = (list) => [...new Set(list.flat().filter((t) => typeof t === 'string' && t))];
const positive = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

// One deadline rule for every OpenCode event: the work budget is the largest declared budget of the
// subscribed handlers (timeouts[event], else hook-runtime.deadlines[event], else 5000 ms), and the
// host deadline adds the 6 s cleanup budget. `startedAt` is receipt, or dequeue for a turn end.
export function eventDeadlines(handlers, event, startedAt, deadlines = {}) {
  const type = typeof event === 'string' ? event : event?.type;
  let work = 0;
  for (const h of handlers ?? []) {
    if (!Array.isArray(h?.events) || !h.events.includes(type)) continue;
    work = Math.max(work, positive(h.timeouts?.[type]) ?? positive(deadlines?.[type]) ?? DEFAULT_DEADLINE_MS);
  }
  if (!work) work = DEFAULT_DEADLINE_MS;
  return { workDeadline: startedAt + work, hostDeadline: startedAt + work + CLEANUP_MS };
}

function repoRelative(path, repoRoot) {
  if (!isId(path)) return null;
  const rel = relative(repoRoot, resolve(repoRoot, path));
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

// The paths the file headers of a `patch` call's text name, in patch order. Inside an update section
// an indented line is file content, so only there leading spaces stop a line from being a header.
const PATCH_HEADER = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/;

function patchPaths(patchText) {
  if (typeof patchText !== 'string') return [];
  const paths = [];
  let updating = false;
  for (const line of patchText.split(/\r?\n/)) {
    const match = PATCH_HEADER.exec(updating ? line.trimEnd() : line.trim());
    if (!match) continue;
    updating = match[1] === 'Update File' || match[1] === 'Move to';
    paths.push(match[2].trim());
  }
  return paths;
}

// OpenCode's file tools read a leading `~` as the home folder.
const fromHome = (p) => (p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p);

// A native relative path, including a path from a patch's text, is relative to the session folder;
// patch metadata (`fromMetadata`) and absolute paths keep resolving against the repo root. An empty
// path is not a path, and a known folder outside the checkout (a worktree-only instance) makes the
// resolved path outside it, never repo-local.
function inFolder(fromMetadata, p, subPrefix, base, repoRoot) {
  if (fromMetadata || !isId(p)) return p;
  const path = fromHome(p);
  if (isAbsolute(path)) return path;
  if (subPrefix) return join(subPrefix, path);
  return base === repoRoot ? path : resolve(base, path);
}

const metadataPaths = (input) => {
  const files = input?.result?.metadata?.files;
  return Array.isArray(files) ? files.map((f) => f?.file) : [];
};

// `patch` files come from the patch text before the call and from the result's metadata after it,
// `edit` and `write` files from input.path (OpenCode 2.4.1's native tools, relative to the session
// directory) or input.filePath.
function editPaths(type, name, input, toolInput, repoRoot, subPrefix, base) {
  const fromMetadata = name === 'patch' && type !== 'tool.before';
  const paths = fromMetadata
    ? metadataPaths(input)
    : name === 'patch'
      ? patchPaths(toolInput.patchText)
      : [toolInput.path ?? toolInput.filePath];
  return [
    ...new Set(
      paths
        .map((p) => repoRelative(inFolder(fromMetadata, p, subPrefix, base, repoRoot), repoRoot))
        .filter((p) => p !== null),
    ),
  ];
}

// A skill's name is the arguments' id, then name, never the call id; a `read` of a SKILL.md carries
// the skill, while grep and glob (the same kind) never do. `base` is the folder a relative `read`
// path resolves against for the skill check.
function addSkill(event, toolInput, name, base) {
  if (name === 'skill') {
    event.skillVia = 'call';
    const skill = isId(toolInput.id) ? toolInput.id : isId(toolInput.name) ? toolInput.name : null;
    if (skill) event.skill = skill;
  }
  if (name === 'read') {
    const skill = skillFromPath(toolInput.path ?? toolInput.filePath, base);
    if (skill) {
      event.skill = skill;
      event.skillVia = 'read';
    }
  }
}

// Tool hook input to a normalized tool event. `subPrefix` is the session folder below `repoRoot`: a
// relative native path joins it.
export function toToolEvent(type, input, repoRoot, subPrefix = '', base = repoRoot) {
  const name = String(input?.tool ?? '');
  const toolInput = isObject(input?.input) ? input.input : {};
  const kind = Object.hasOwn(KINDS, name) ? KINDS[name] : 'other';
  const event = { type, host: HOST, tool: { name, kind, input: toolInput, callId: input?.id } };
  if (kind === 'shell' && typeof toolInput.command === 'string') event.command = toolInput.command;
  if (kind === 'edit') event.files = editPaths(type, name, input, toolInput, repoRoot, subPrefix, base);
  if (kind === 'skill' || name === 'read') addSkill(event, toolInput, name, base);
  // A shell call also needs a zero exit code; any other tool's status is the whole answer.
  if (type === 'tool.after')
    event.ok = input?.status === 'completed' && (kind !== 'shell' || input?.result?.metadata?.exit === 0);
  return event;
}
