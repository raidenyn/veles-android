// Generated from modules/instruction-files/src/instruction-files/lib/claude-md.mts by scripts/build.mts. Do not edit.
// The CLAUDE.md mode (design D6): `none` rejects every CLAUDE.md, `import` wants a one-line import
// next to each checked instruction file, and `symlink` wants a required link (design D8) to the root
// file there. A place is the folder of the root file or of a checked node file the snapshot holds;
// a CLAUDE.md anywhere else is a stray. Order: the places' findings by sorted path, then the strays.
import { nestedFiles } from './files.mjs';
import { requiredLink } from './required-link.mjs';

const CLAUDE = 'CLAUDE.md';

function error(path, message) {
  return { severity: 'error', path, message };
}

function basename(path) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The CLAUDE.md files the snapshot holds, sorted (its file list is). */
function claudeFiles(snap) {
  return snap.files.filter((path) => basename(path) === CLAUDE);
}

/** The CLAUDE.md path in the folder of an instruction file. */
function claudeNextTo(instructionPath) {
  const folder = instructionPath.slice(0, instructionPath.lastIndexOf('/'));
  return folder === '' ? CLAUDE : `${folder}/${CLAUDE}`;
}

/**
 * The CLAUDE.md paths the places require, sorted: the root file's folder and every nested file's
 * folder, skipping a configured node folder whose own file is absent (D5 already reports it).
 */
function places(s, snap) {
  const present = new Set(snap.files);
  const paths = [];
  if (present.has(s.root.path)) paths.push(CLAUDE);
  for (const path of nestedFiles(s, snap)) if (present.has(path)) paths.push(claudeNextTo(path));
  return paths.sort();
}

/** `none`: no CLAUDE.md may exist anywhere, in the snapshot's (sorted) file order. */
function noneFindings(snap) {
  return claudeFiles(snap).map((path) => error(path, 'must not exist; claudeMd is "none"'));
}

/**
 * `import`: a regular file whose LF-normalised text, one trailing newline removed, is `@<root.path>`.
 * Presence comes from the file list, so an ignored CLAUDE.md counts as missing; a link is caught next
 * (a real snapshot reads through it); an unreadable file counts as missing too.
 */
function importFinding(s, snap, path) {
  const expected = `@${s.root.path}`;
  const quoted = `"${expected}"`;
  const missing = error(path, `is missing; expected the one-line import ${quoted}`);
  if (!snap.files.includes(path)) return [missing];
  if (snap.links.has(path)) return [error(path, `must be a regular file holding ${quoted}, not a symlink`)];
  const text = snap.read(path);
  if (text === null) return [missing];
  const line = text.endsWith('\n') ? text.slice(0, -1) : text;
  return line === expected ? [] : [error(path, `must be exactly ${quoted}`)];
}

/** `symlink`: design D8's required-link judgement, the target being the root file's name. */
function placeFindings(s, snap, path) {
  if (s.claudeMd === 'import') return importFinding(s, snap, path);
  if (s.claudeMd === 'symlink') return requiredLink(snap, path, s.root.path);
  return [];
}

/** In `import` and `symlink`, a CLAUDE.md outside the places (sorted file order) is a stray. */
function strayFindings(s, snap, placePaths) {
  const places = new Set(placePaths);
  return claudeFiles(snap)
    .filter((path) => !places.has(path))
    .map((path) => error(path, `is not next to a checked ${s.root.path}`));
}

/** The CLAUDE.md group (design D6) for the configured mode. */
export function claudeMdFindings(s, snap) {
  if (s.claudeMd === 'none') return noneFindings(snap);
  const placePaths = places(s, snap);
  const findings = placePaths.flatMap((path) => placeFindings(s, snap, path));
  return [...findings, ...strayFindings(s, snap, placePaths)];
}
