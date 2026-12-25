// Generated from modules/hook-runtime/src/hook-runtime/lib/claude-adapter.mts by scripts/build.mts. Do not edit.
// Claude Code adapter (design D2 tool kinds, D3 event mapping and result delivery): hook payload to
// normalized event, and merged dispatch result to the host's hook JSON.
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { skillFromPath } from './skill-path.mjs';

export const HOST = 'claude-code';

// The environment requirements (requirements.mts) this adapter meets, live-verified on this version.
export const ADAPTER = Object.freeze({
  host: HOST,
  verified: '2.1.332',
  meets: Object.freeze([
    'deny-tool-call', // PreToolUse permissionDecision "deny"
    'identify-tool-calls', // tool_name, tool_input, tool_use_id; PostToolUse vs PostToolUseFailure
    'context-after-tool', // PostToolUse additionalContext
    'context-on-prompt', // UserPromptSubmit additionalContext
    'block-turn-end', // Stop and SubagentStop decision "block"
    'report-compaction', // PreCompact
    'context-at-session-start', // SessionStart additionalContext
    'redeliver-after-compaction', // SessionStart source "compact"
    'identify-subagents', // agent_id
    'track-background-work', // Agent and Bash results, Stop background_tasks, task-notification prompts
  ]),
});

// Event -> host timeout in seconds, written by install into .claude/settings.json.
export const CLAUDE_EVENTS = Object.freeze({
  PreToolUse: 30,
  PostToolUse: 1800,
  PostToolUseFailure: 1800,
  UserPromptSubmit: 10,
  Stop: 1800,
  SubagentStop: 1800,
  PreCompact: 10,
  SessionStart: 10,
});

const TYPES = {
  PreToolUse: 'tool.before',
  PostToolUse: 'tool.after',
  PostToolUseFailure: 'tool.after',
  UserPromptSubmit: 'prompt',
  Stop: 'turn.end',
  SubagentStop: 'turn.end',
  PreCompact: 'compact',
  SessionStart: 'session.start',
};

const KINDS = {
  Bash: 'shell',
  Edit: 'edit',
  Write: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Read: 'read',
  Glob: 'read',
  Grep: 'read',
  Skill: 'skill',
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const JOIN = '\n\n';

// Repo-relative path with forward slashes, or null when it lies outside the root.
function repoRelative(path, repoRoot, base) {
  if (typeof path !== 'string' || !path) return null;
  const rel = relative(repoRoot, resolve(base, path));
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

function editFiles(input, repoRoot, base) {
  const paths = [input.file_path, input.notebook_path].filter((p) => typeof p === 'string');
  return [...new Set(paths.map((p) => repoRelative(p, repoRoot, base)).filter((p) => p !== null))];
}

// The parts every event needs, or null when the payload is not one this host maps.
function payloadIdentity(payload) {
  if (!isObject(payload)) return null;
  const name = payload.hook_event_name;
  const type = Object.hasOwn(TYPES, name) ? TYPES[name] : undefined;
  if (!type) return null;
  if (typeof payload.session_id !== 'string' || !payload.session_id) return null;
  // Compaction's own internal agent stops with an empty agent_type; it is not a subagent's turn end.
  if (name === 'SubagentStop' && payload.agent_type === '') return null;
  const agentId = typeof payload.agent_id === 'string' && payload.agent_id ? payload.agent_id : 'main';
  return { name, type, sessionId: payload.session_id, agentId };
}

function skillCallFields(input, event) {
  event.skillVia = 'call';
  if (typeof input.skill === 'string' && input.skill) event.skill = input.skill;
}

function skillReadFields(input, event, base) {
  const skill = skillFromPath(input.file_path, base);
  if (skill) {
    event.skill = skill;
    event.skillVia = 'read';
  }
}

const AGENT_TOOLS = new Set(['Agent', 'Task']);
const stringId = (v) => (typeof v === 'string' && v ? v : undefined);

// tool.after of a subagent call or a backgrounded Bash call: whether the child runs on in the
// background, and its id from the result fields the spike recorded (a foreground agent's too).
function launchFields(payload, event, toolName, input) {
  const agent = AGENT_TOOLS.has(toolName);
  if (!agent && !(toolName === 'Bash' && input.run_in_background === true)) return;
  const response = isObject(payload.tool_response) ? payload.tool_response : {};
  if (!event.ok) {
    event.launch = { background: false };
    return;
  }
  const id = stringId(agent ? response.agentId : response.backgroundTaskId);
  event.launch = { background: !agent || response.status === 'async_launched' };
  if (id) event.launch.id = id;
}

function toolFields(payload, event, repoRoot) {
  const toolName = String(payload.tool_name ?? '');
  const input = isObject(payload.tool_input) ? payload.tool_input : {};
  const kind = Object.hasOwn(KINDS, toolName) ? KINDS[toolName] : 'other';
  const base = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : repoRoot;
  event.tool = { name: toolName, kind, input, callId: payload.tool_use_id };
  if (kind === 'shell' && typeof input.command === 'string') event.command = input.command;
  if (kind === 'edit') event.files = editFiles(input, repoRoot, base);
  if (kind === 'skill') skillCallFields(input, event);
  // Only the Read tool can read a skill file: Glob and Grep share the kind but never resolve one.
  if (toolName === 'Read') skillReadFields(input, event, base);
  if (event.type === 'tool.after') {
    event.ok = payload.hook_event_name === 'PostToolUse';
    launchFields(payload, event, toolName, input);
  }
}

const NOTICE = /<task-notification>\s*<task-id>([^<]+)<\/task-id>([\s\S]*?)<\/task-notification>/g;
const SUMMARY = /<summary>([\s\S]*?)<\/summary>/;
const INTERIM = 'is waiting on its own background work';

// A prompt that is the host's background-completion notice: each notice's task id goes to
// finishedIds, or to waitingIds when its summary says the agent waits on its own background work.
function noticeFields(prompt, event) {
  if (!prompt.trimStart().startsWith('<task-notification>')) return;
  const finished = [];
  const waiting = [];
  for (const [, id, body] of prompt.matchAll(NOTICE)) {
    const summary = SUMMARY.exec(body)?.[1]?.trim() ?? '';
    (summary.endsWith(INTERIM) ? waiting : finished).push(id.trim());
  }
  if (finished.length) event.finishedIds = finished;
  if (waiting.length) event.waitingIds = waiting;
}

function promptFields(payload, event, root) {
  event.prompt = typeof payload.prompt === 'string' ? payload.prompt : '';
  if (root) noticeFields(event.prompt, event);
}

function sessionFields(payload, event) {
  event.afterCompact = payload.source === 'compact';
}

function turnEndFields(payload, event, name) {
  // Only Stop reads background_tasks; on SubagentStop the list can include the stopping agent.
  // stop_hook_active is ignored: block counting is the handler's job.
  const tasks = name === 'Stop' && Array.isArray(payload.background_tasks) ? payload.background_tasks : [];
  const running = tasks.filter((t) => isObject(t) && t.status === 'running');
  event.background = running.filter((t) => t.type === 'subagent').length;
  // The ids of every running task, of any type, only when Stop gave the list.
  if (name === 'Stop' && Array.isArray(payload.background_tasks))
    event.backgroundIds = running.map((t) => stringId(t.id)).filter((id) => id !== undefined);
}

export function toEvent(payload, repoRoot) {
  const identity = payloadIdentity(payload);
  if (!identity) return null;
  const { name, type, sessionId, agentId } = identity;
  const event = { type, host: HOST };
  const body = payload;

  if (type === 'tool.before' || type === 'tool.after') toolFields(body, event, repoRoot);
  else if (type === 'prompt') promptFields(body, event, agentId === 'main');
  else if (type === 'session.start') sessionFields(body, event);
  else if (type === 'turn.end') turnEndFields(body, event, name);
  return { event, sessionId, agentId };
}

const unique = (list) => [...new Set(list.filter((t) => typeof t === 'string' && t))];

// The host's hook JSON for a merged dispatch result, or null for no output.
export function toOutput(hookEventName, merged = {}) {
  const notices = unique(merged.notices ?? []);
  const text = (...parts) => unique(parts.flat()).join(JOIN);
  const specific = (fields) => ({
    hookSpecificOutput: { hookEventName, ...fields },
  });
  switch (hookEventName) {
    case 'PreToolUse': {
      if (typeof merged.deny === 'string') {
        const out = specific({ permissionDecision: 'deny', permissionDecisionReason: merged.deny });
        if (notices.length) out.hookSpecificOutput.additionalContext = text(notices);
        return out;
      }
      // A failure notice goes out without a permissionDecision, so the command still runs.
      return notices.length ? specific({ additionalContext: text(notices) }) : null;
    }
    case 'PostToolUse':
    case 'PostToolUseFailure':
    case 'UserPromptSubmit':
    case 'SessionStart': {
      const all = text(merged.context ?? [], notices);
      return all ? specific({ additionalContext: all }) : null;
    }
    case 'Stop':
    case 'SubagentStop': {
      // systemMessage reaches the user only; a block's reason reaches the model.
      const message = text(merged.context ?? [], notices);
      if (typeof merged.block === 'string') {
        const out = { decision: 'block', reason: merged.block };
        if (message) out.systemMessage = message;
        return out;
      }
      return message ? { systemMessage: message } : null;
    }
    default:
      return null; // PreCompact has no channel; its notices are dropped.
  }
}

// The deny JSON a crash writes when a handler armed a tool.before call but the entry never wrote the
// merged result. `armed` maps handler name to its armed text; order follows the name.
export function crashOutput({ armed, written, reason = 'unknown error' }) {
  if (written) return null;
  const texts = Object.keys(armed)
    .sort()
    .map((name) => armed[name])
    .filter((text) => typeof text === 'string' && text !== '');
  if (!texts.length) return null;
  const denial = `${texts.join(JOIN)}${JOIN}hook-runtime failed on tool.before: ${String(reason)}`;
  const out = toOutput('PreToolUse', { deny: denial });
  return out ? JSON.stringify(out) : null;
}
