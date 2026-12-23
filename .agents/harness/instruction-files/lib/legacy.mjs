// Generated from modules/instruction-files/src/instruction-files/lib/legacy.mts by scripts/build.mts. Do not edit.
// Legacy paths (design D5), porting veles's `_check_legacy`: for each checked file, the first matching
// `legacy` pattern in config order gives `is a legacy path; <hint>`. A pattern ending in `/` is a folder
// prefix, one without `/` a basename anywhere, any other an exact path. `CLAUDE.md` belongs to the
// `claudeMd` mode (D6), so a file named `CLAUDE.md` never gets a legacy finding.

const CLAUDE = 'CLAUDE.md';

function basename(path) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** A folder prefix, a basename anywhere or an exact path, as the pattern spells it. */
function matches(pattern, path, name) {
  if (pattern.endsWith('/')) return path.startsWith(pattern);
  if (!pattern.includes('/')) return name === pattern;
  return path === pattern;
}

/** The message of the first matching pattern, or null when no pattern matches. */
function legacyMessage(settings, path, name) {
  for (const [pattern, hint] of Object.entries(settings.legacy)) {
    if (matches(pattern, path, name)) return `is a legacy path; ${hint}`;
  }
  return null;
}

/** The legacy paths among the snapshot's files, in file order (the snapshot sorts them). */
export function legacyFindings(settings, snap) {
  const findings = [];
  for (const path of snap.files) {
    const name = basename(path);
    if (name === CLAUDE) continue;
    const message = legacyMessage(settings, path, name);
    if (message !== null) findings.push({ severity: 'error', path, message });
  }
  return findings;
}
