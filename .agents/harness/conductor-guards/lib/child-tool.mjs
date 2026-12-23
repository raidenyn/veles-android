// Generated from modules/superspec-guards/api/lib/child-tool.mts by scripts/build.mts. Do not edit.
// Which tool calls start a child agent, on each host.

const SUBAGENT_TOOLS = {
  'claude-code': ['Agent', 'Task'],
  opencode: ['subagent', 'task'],
};

/** Whether the call is the host's in-session subagent tool, not isolated in a worktree or remotely. */
export function isChildTool(event) {
  const tool = event.tool;
  if (tool === undefined || tool.kind !== 'other') return false;
  if (!(SUBAGENT_TOOLS[event.host] ?? []).includes(tool.name)) return false;
  const isolation = tool.input?.isolation;
  return isolation !== 'worktree' && isolation !== 'remote';
}
