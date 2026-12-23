// Generated from modules/instruction-files/src/instruction-files/lib/rules.mts by scripts/build.mts. Do not edit.
// The scoped-rule group (design D7), porting veles's `check_rules`, `_check_rule_frontmatter`,
// `_rule_references` and `_scope_for`: every file under `rules.dir` is a flat `<scope>-<topic>.md`
// with a known, longest-match scope, a size cap (`repoCap` for `repo`), parsed frontmatter with
// per-kind rules, and a mention in its scope's instruction file. A moved rule is skipped here so its
// old path is not reported twice (Task 12 reports the moved group).
import { FrontmatterError, parseFrontmatter } from './frontmatter.mjs';
import { scopeFor, scopes } from './scopes.mjs';

const MD = '.md';
const KEYS = ['globs', 'paths'];
// A rule path that is not the tail of a longer path or name (veles's `RULE_REFERENCE_RE`).
const REFERENCE_PREFIX = '(?<![A-Za-z0-9_./\\\\~-])';
const REFERENCE_NAME = '/([A-Za-z0-9._-]+\\.md)(?![A-Za-z0-9._-])';

function error(path, message) {
  return { severity: 'error', path, message };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The scope file's reference regex, `<dir>` escaped and the name's whole-path boundaries intact. */
function referenceRegex(dir) {
  return new RegExp(`${REFERENCE_PREFIX}${escapeRegExp(dir)}${REFERENCE_NAME}`, 'g');
}

/** The file's scope, or the first naming finding that stops it (veles's name/scope/topic order). */
function classifyRule(path, dir, relative, all) {
  if (relative.includes('/')) return { finding: error(path, `is in a subdirectory; \`${dir}/\` is flat`) };
  if (!relative.endsWith(MD)) {
    return { finding: error(path, `does not end with \`${MD}\`; name rules \`<scope>-<topic>.md\``) };
  }
  const name = relative.slice(0, -MD.length);
  const scope = scopeFor(name, all);
  if (scope === null) return { finding: error(path, 'has no known scope; name rules `<scope>-<topic>.md`') };
  if (name.length === scope.name.length + 1) {
    return { finding: error(path, 'has an empty topic; name rules `<scope>-<topic>.md`') };
  }
  return { scope };
}

/** `repo` rules are always on: `trigger: always_on` and no patterns. */
function repoFrontmatterFindings(path, frontmatter) {
  const findings = [];
  if (frontmatter.trigger !== 'always_on') findings.push(error(path, 'must have frontmatter `trigger: always_on`'));
  for (const key of KEYS) {
    if (Object.hasOwn(frontmatter, key)) {
      findings.push(error(path, `must not set \`${key}\`; \`repo\` rules are always on`));
    }
  }
  return findings;
}

/** One `globs`/`paths` pattern list, or the finding that rejects it. */
function patternFinding(path, key, value, prefix) {
  if (value === undefined) return error(path, `must set \`${key}\` to patterns under \`${prefix}\``);
  if (!Array.isArray(value)) return error(path, `\`${key}\` must be a YAML list, not a scalar`);
  if (value.some((item) => item.includes('{') || item.includes('}'))) {
    return error(path, `\`${key}\` must not use brace expansion`);
  }
  if (value.some((item) => item.split('/').includes('..'))) {
    return error(path, `\`${key}\` must not use parent-directory traversal`);
  }
  const outside = value.filter((item) => !item.startsWith(prefix));
  if (outside.length > 0) {
    const got = outside.map((item) => `"${item}"`).join(', ');
    return error(path, `\`${key}\` must list patterns under \`${prefix}\`, got ${got}`);
  }
  return null;
}

function sameList(left, right) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

/** A node rule globs its folder: `trigger: glob`, equal `globs` and `paths` lists under the folder. */
function nodeFrontmatterFindings(path, folder, frontmatter) {
  const findings = [];
  if (frontmatter.trigger !== 'glob') findings.push(error(path, 'must have frontmatter `trigger: glob`'));
  const prefix = `${folder}/`;
  const values = {};
  for (const key of KEYS) {
    const problem = patternFinding(path, key, frontmatter[key], prefix);
    if (problem !== null) {
      findings.push(problem);
      continue;
    }
    values[key] = frontmatter[key];
  }
  const globs = values.globs;
  const paths = values.paths;
  if (globs !== undefined && paths !== undefined && !sameList(globs, paths)) {
    findings.push(error(path, '`paths` must match `globs`'));
  }
  return findings;
}

function frontmatterFindings(path, scope, frontmatter) {
  if (scope.folder === null) return repoFrontmatterFindings(path, frontmatter);
  return nodeFrontmatterFindings(path, scope.folder, frontmatter);
}

/**
 * A named rule's size, text and frontmatter: the size comes from the snapshot and an oversized rule
 * is never read, so its content cannot add a second finding (veles's own comment says this).
 */
function contentFindings(rules, snap, path, scope) {
  const cap = scope.folder === null ? rules.repoCap : rules.cap;
  const size = snap.size(path);
  if (size !== null && size > cap) return [error(path, `is ${size} bytes; the rule size cap is ${cap} bytes`)];
  const text = snap.read(path);
  if (text === null) return [error(path, 'cannot be read')];
  try {
    return frontmatterFindings(path, scope, parseFrontmatter(text));
  } catch (err) {
    if (err instanceof FrontmatterError) return [error(path, `has invalid frontmatter: ${err.message}`)];
    throw err;
  }
}

/** Map each scope's instruction file to the rule paths it mentions (veles's `_rule_references`). */
export function ruleReferences(s, snap) {
  const references = new Map();
  const dir = s.rules?.dir;
  if (dir === undefined) return references;
  const regex = referenceRegex(dir);
  for (const scope of scopes(s)) {
    const text = snap.read(scope.agents);
    if (text === null) continue;
    const paths = new Set([...text.matchAll(regex)].map((match) => `${dir}/${match[1]}`));
    if (paths.size > 0) references.set(scope.agents, paths);
  }
  return references;
}

/** Each checked rule must be listed by its scope's instruction file. */
function listingFindings(scoped, references) {
  const findings = [];
  for (const path of [...scoped.keys()].sort()) {
    const scope = scoped.get(path);
    if (references.get(scope.agents)?.has(path)) continue;
    findings.push(error(path, `is not listed in ${scope.agents}`));
  }
  return findings;
}

/** A mentioned rule path that does not exist, unless it is a moved rule's old path. */
function missingReferenceFindings(references, known, moved, dir) {
  const findings = [];
  const movedPaths = new Set([...moved].map((name) => `${dir}/${name}`));
  for (const agents of [...references.keys()].sort()) {
    for (const path of [...references.get(agents)].sort()) {
      if (known.has(path) || movedPaths.has(path)) continue;
      findings.push(error(path, `is referenced by ${agents} but does not exist`));
    }
  }
  return findings;
}

function movedNames(rules) {
  return new Set(Object.keys(rules.moved ?? {}));
}

/**
 * The scoped-rule group: naming, size, frontmatter and listings per scope file, then a mentioned
 * rule that does not exist. Empty when `rules` is absent; a moved rule is skipped by both halves.
 */
export function ruleFindings(s, snap) {
  const rules = s.rules;
  if (rules === null) return [];
  const all = scopes(s);
  const findings = [];
  const scoped = new Map();
  const moved = movedNames(rules);
  for (const path of snap.files) {
    if (!path.startsWith(`${rules.dir}/`)) continue;
    const relative = path.slice(rules.dir.length + 1);
    const classified = classifyRule(path, rules.dir, relative, all);
    if ('finding' in classified) {
      findings.push(classified.finding);
      continue;
    }
    if (moved.has(relative)) continue;
    scoped.set(path, classified.scope);
    findings.push(...contentFindings(rules, snap, path, classified.scope));
  }
  const references = ruleReferences(s, snap);
  findings.push(...listingFindings(scoped, references));
  findings.push(...missingReferenceFindings(references, new Set(snap.files), moved, rules.dir));
  return findings;
}
