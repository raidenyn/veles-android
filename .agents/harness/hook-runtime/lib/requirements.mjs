// Generated from modules/hook-runtime/src/hook-runtime/lib/requirements.mts by scripts/build.mts. Do not edit.
// Environment requirements: what the hook runtime and its handlers need from any agent host, one
// stable id each. A host adapter declares the ids it meets in its own module (claude-adapter.mts,
// opencode-adapter.mts); this module checks the installed handlers against the running adapter's
// declaration and prints the report. It names no host.

export const REQUIREMENTS = Object.freeze(
  [
    {
      id: 'deny-tool-call',
      description: 'Refuse a tool call before it runs and give the model the reason.',
      events: ['tool.before'],
    },
    {
      id: 'identify-tool-calls',
      description:
        'Name the tool, its input and one call id, the same before and after the call, and whether it succeeded.',
      events: ['tool.before', 'tool.after'],
    },
    {
      id: 'context-after-tool',
      description: 'Add text to the model context after a tool call.',
      events: ['tool.after'],
    },
    {
      id: 'context-on-prompt',
      description: 'Add text to the model context when a prompt is submitted.',
      events: ['prompt'],
    },
    {
      id: 'block-turn-end',
      description: 'Refuse a turn end and resume the agent with a reason.',
      events: ['turn.end'],
    },
    {
      id: 'report-compaction',
      description: 'Report that the context is about to be compacted.',
      events: ['compact'],
    },
    {
      id: 'context-at-session-start',
      description: 'Add text to the model context when a session starts.',
      events: ['session.start'],
    },
    {
      id: 'redeliver-after-compaction',
      description: 'Add text to the model context again right after a compaction.',
      events: ['session.start'],
    },
    {
      id: 'identify-subagents',
      description: "Tell a subagent's events from its root session's and name the subagent.",
      events: [],
    },
    {
      id: 'track-background-work',
      description:
        'Report the subagents and background tasks a tool call launched, which still run at a turn end, and when one finishes.',
      events: ['tool.after', 'turn.end', 'prompt'],
    },
  ].map((r) => Object.freeze({ ...r, events: Object.freeze(r.events) })),
);

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// The handler events that need `req`: those it lists, or all of the handler's for a general one.
function eventsNeeding(req, events) {
  return req.events.length ? events.filter((e) => req.events.includes(e)) : [...events];
}

// One line per (handler, requirement) that the adapter does not meet, in handler-name order.
export function missingRequirements(adapter, handlers) {
  const unmet = REQUIREMENTS.filter((r) => !adapter.meets.includes(r.id));
  const out = [];
  for (const h of [...(handlers ?? [])].sort(byName)) {
    const events = Array.isArray(h.events) ? h.events : [];
    if (!events.length) continue;
    for (const req of unmet) {
      const needed = eventsNeeding(req, events);
      if (needed.length)
        out.push(`${h.name} needs ${req.id} for ${needed.join(', ')}, which ${adapter.host} does not meet`);
    }
  }
  return out;
}

// The context line added at session.start, or null when nothing is missing.
export function requirementNotice(adapter, handlers) {
  const lines = missingRequirements(adapter, handlers);
  return lines.length ? `hook-runtime: ${lines.join('; ')}. Do these steps by hand.` : null;
}

// The `capabilities` report: the requirements, then per adapter which it meets. It loads no handler.
export function requirementReport(adapters) {
  const width = Math.max(...REQUIREMENTS.map((r) => r.id.length)) + 2;
  const out = ['Environment requirements:'];
  for (const r of REQUIREMENTS) out.push(`  ${r.id.padEnd(width)}${r.description}`);
  for (const a of adapters) {
    out.push(`${a.host} adapter (verified on ${a.verified})`);
    for (const r of REQUIREMENTS) out.push(`  ${r.id.padEnd(width)}${a.meets.includes(r.id) ? 'met' : 'not met'}`);
  }
  out.push('Installed handlers are checked against the running adapter at session.start.');
  return `${out.join('\n')}\n`;
}
