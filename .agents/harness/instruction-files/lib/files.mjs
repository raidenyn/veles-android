// Generated from modules/instruction-files/src/instruction-files/lib/files.mts by scripts/build.mts. Do not edit.
// The root file, the node files and the root node map (design D5), porting veles's `_check_root`,
// `_check_nested_files`, `_node_map` and `_check_node_map`. The messages follow D5's table, not
// veles's: required lines are whole trimmed lines and the cap names the configured number.
import { hasLine, lineCount } from './text.mjs';

// A root node map line: ``- `<dir>/` — …`` (an em dash), with no whitespace in the folder.
const MAP_LINE = /^-\s+`([^`\s]+)\/`\s+—/;

function nodePath(folder, rootPath) {
  return `${folder}/${rootPath}`;
}

/** The tracked nested files named `root.path`, sorted (veles's `tracked_nested`). */
function trackedNested(s, snap) {
  const suffix = `/${s.root.path}`;
  return snap.files.filter((path) => path !== s.root.path && path.endsWith(suffix) && snap.index.has(path));
}

/** The checked nested files: the configured node files and every tracked nested file, sorted. */
export function nestedFiles(s, snap) {
  const paths = new Set(trackedNested(s, snap));
  for (const folder of s.nodes.paths) paths.add(nodePath(folder, s.root.path));
  return [...paths].sort();
}

/** A file's required lines (in settings order) and then its cap, as veles emits them. */
function lineFindings(path, text, lines, cap) {
  const findings = [];
  for (const line of lines) {
    if (!hasLine(text, line))
      findings.push({ severity: 'error', path, message: `is missing the required line "${line}"` });
  }
  const count = lineCount(text);
  if (count > cap) findings.push({ severity: 'error', path, message: `has ${count} lines; the cap is ${cap} lines` });
  return findings;
}

function rootFindings(s, snap) {
  const text = snap.read(s.root.path);
  if (text === null) return [{ severity: 'error', path: s.root.path, message: 'is missing' }];
  return lineFindings(s.root.path, text, s.root.lines, s.root.cap);
}

function nodeFindings(s, snap) {
  const required = new Set(s.nodes.paths.map((folder) => nodePath(folder, s.root.path)));
  const findings = [];
  for (const path of nestedFiles(s, snap)) {
    const text = snap.read(path);
    if (text === null) {
      if (required.has(path))
        findings.push({ severity: 'error', path, message: `is a required ${s.root.path} and is missing` });
      continue;
    }
    findings.push(...lineFindings(path, text, s.nodes.lines, s.nodes.cap));
  }
  return findings;
}

/** The nested files the root node map claims, as veles's `_node_map` reads them. */
function listedNodes(text, rootPath) {
  const listed = new Set();
  if (text === null) return listed;
  for (const line of text.split('\n')) {
    const match = MAP_LINE.exec(line);
    if (match === null) continue;
    const name = match[1].replace(/^\/+|\/+$/g, '');
    if (name !== '') listed.add(nodePath(name, rootPath));
  }
  return listed;
}

function mapFindings(s, snap) {
  const listed = listedNodes(snap.read(s.root.path), s.root.path);
  const tracked = new Set(trackedNested(s, snap));
  const findings = [];
  for (const path of [...listed].filter((entry) => !tracked.has(entry)).sort()) {
    findings.push({
      severity: 'error',
      path,
      message: `is listed in the root node map but is not a tracked ${s.root.path}`,
    });
  }
  for (const path of [...tracked].filter((entry) => !listed.has(entry)).sort()) {
    findings.push({ severity: 'error', path, message: 'is not listed in the root node map' });
  }
  return findings;
}

/** The root group, then the nodes, then the node map, in design D4's group order. */
export function fileFindings(s, snap) {
  return [...rootFindings(s, snap), ...nodeFindings(s, snap), ...mapFindings(s, snap)];
}
