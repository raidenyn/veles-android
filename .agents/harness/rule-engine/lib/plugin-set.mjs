// Generated from modules/rule-engine/src/rule-engine/lib/plugin-set.mts by scripts/build.mts. Do not edit.
// What the loaded plug-ins offer by name (design D3): a stop or proof name two plug-ins offer is
// kept out of that name, with an issue that names both tools.

function collect(set, kind, issues) {
  const owners = new Map();
  for (const { tool, plugin } of set.plugins) {
    for (const [name, value] of Object.entries(plugin?.[kind] ?? {})) {
      owners.set(name, [...(owners.get(name) ?? []), { tool, value }]);
    }
  }
  const offered = new Map();
  for (const [name, list] of owners) {
    if (list.length === 1) offered.set(name, list[0]);
    else {
      const tools = list.map((entry) => entry.tool).join(' and ');
      issues.push({ path: list[0].tool, message: `${kind.slice(0, -1)} "${name}" is offered by ${tools}` });
    }
  }
  return offered;
}

export function offers(set) {
  const issues = [];
  const stops = collect(set, 'stops', issues);
  const proofs = collect(set, 'proofs', issues);
  return {
    stops: new Map([...stops].map(([name, { tool, value }]) => [name, { tool, stop: value }])),
    proofs: new Map([...proofs].map(([name, { tool, value }]) => [name, { tool, proof: value }])),
    issues,
  };
}

/**
 * The rules the plug-ins ship, each shown at the path of the installed tool that holds it. A name two
 * plug-ins ship is read from neither, with an issue that names both.
 */
export function shippedRules(set) {
  const owners = new Map();
  for (const { tool, rules } of set.plugins) {
    for (const { name, text } of rules) owners.set(name, [...(owners.get(name) ?? []), { tool, text }]);
  }
  const shipped = [];
  const issues = [];
  for (const [name, list] of owners) {
    const [first] = list;
    if (list.length === 1) {
      shipped.push({ name, text: first.text, path: `.agents/harness/${first.tool}/rules/${name}.md` });
    } else {
      const tools = list.map((entry) => entry.tool).join(' and ');
      issues.push({ path: first.tool, message: `rule "${name}" is shipped by ${tools}` });
    }
  }
  return { shipped, issues };
}

/** What the loader and the settings check need of a set: the shipped rules and the offered names. */
export function offered(set) {
  const { shipped } = shippedRules(set);
  return { rules: shipped.map((rule) => rule.name).sort(), stops: [...offers(set).stops.keys()].sort(), shipped };
}

/** Every issue of a set: a plug-in that could not be loaded and a name two plug-ins offer or ship. */
export const setIssues = (set) => [...set.issues, ...offers(set).issues, ...shippedRules(set).issues];
