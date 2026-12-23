// Generated from modules/instruction-files/src/instruction-files/lib/links.mts by scripts/build.mts. Do not edit.
// The `.claude/` link group (design D8), porting veles's `check_links` without its settings-file and
// documented-skill-list parts: `.claude/rules` points at the rules folder, every top-level skill under
// `.agents/skills/` (except the `.openspec-target` marker) has a link under `.claude/skills/`, and any
// other name under `.claude/skills/` is an orphan. Order: the rules link, then the skill links sorted
// by name, then the orphans sorted by name, as veles emits them.
import { requiredLink } from './required-link.mjs';

const RULES_LINK = '.claude/rules';
const CLAUDE_SKILLS = '.claude/skills';
const SKILLS_DIR = '.agents/skills';
const MARKER = '.openspec-target';

function error(path, message) {
  return { severity: 'error', path, message };
}

/**
 * The immediate child names under `dir`, sorted. A real directory has no entry of its own, so its
 * names must come from the first path segment of its contents; a link is an entry and counts too.
 */
function childNames(snap, dir) {
  const prefix = `${dir}/`;
  const names = new Set();
  for (const path of snap.files) {
    if (!path.startsWith(prefix)) continue;
    const name = path.slice(prefix.length).split('/')[0] ?? '';
    if (name !== '') names.add(name);
  }
  return [...names].sort();
}

/** The skill names: every top-level name under `.agents/skills/` except the OpenSpec target marker. */
function skillNames(snap) {
  return childNames(snap, SKILLS_DIR).filter((name) => name !== MARKER);
}

function skillTarget(name) {
  return `../../${SKILLS_DIR}/${name}`;
}

/** The required skill links, then an orphan finding for every name under `.claude/skills/` with no skill. */
function skillFindings(snap) {
  const names = skillNames(snap);
  const known = new Set(names);
  const links = names.flatMap((name) => requiredLink(snap, `${CLAUDE_SKILLS}/${name}`, skillTarget(name)));
  const orphans = childNames(snap, CLAUDE_SKILLS)
    .filter((name) => !known.has(name))
    .map((name) => error(`${CLAUDE_SKILLS}/${name}`, `is an orphan entry; \`${SKILLS_DIR}/${name}\` does not exist`));
  return [...links, ...orphans];
}

/** The `.claude/` link group (design D8); `links` absent turns every check off. */
export function linkFindings(s, snap) {
  if (s.links === null) return [];
  const findings = [];
  if (s.links.rules && s.rules !== null) findings.push(...requiredLink(snap, RULES_LINK, `../${s.rules.dir}`));
  if (s.links.skills) findings.push(...skillFindings(snap));
  return findings;
}
