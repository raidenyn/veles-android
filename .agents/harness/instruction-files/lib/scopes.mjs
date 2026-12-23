// Generated from modules/instruction-files/src/instruction-files/lib/scopes.mts by scripts/build.mts. Do not edit.
// The scoped-rule scopes (design D7), veles's `SCOPES` and `SCOPE_AGENTS` built from the settings:
// `repo` is always on and has no folder, and each node folder is a scope named by its last segment
// with `<folder>/<root.path>` as its listing file.

/** The last segment of a folder, as `folder.split('/').at(-1)`. */
function lastSegment(folder) {
  return folder.slice(folder.lastIndexOf('/') + 1);
}

function nodeScope(folder, rootPath) {
  return { name: lastSegment(folder), folder, agents: `${folder}/${rootPath}` };
}

/** `repo` first, then a scope per configured node folder, in settings order (veles's `SCOPES`). */
export function scopes(s) {
  return [
    { name: 'repo', folder: null, agents: s.root.path },
    ...s.nodes.paths.map((folder) => nodeScope(folder, s.root.path)),
  ];
}

/**
 * The longest known scope that prefixes `name` followed by `-`, or null (veles's `_scope_for`).
 * Longest-match, never a split on the first `-`: `web-extension-x` is a `web-extension` rule.
 */
export function scopeFor(name, all) {
  let best = null;
  for (const scope of all) {
    if (!name.startsWith(`${scope.name}-`)) continue;
    if (best === null || scope.name.length > best.name.length) best = scope;
  }
  return best;
}
