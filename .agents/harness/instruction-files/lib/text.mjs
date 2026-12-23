// Generated from modules/instruction-files/src/instruction-files/lib/text.mts by scripts/build.mts. Do not edit.
// The root and node groups' primitives (design D5): veles's line count for `_check_line_cap` and its
// whole trimmed-line match for the notices and the `## Rules` section.
import { normalizeText } from './snapshot.mjs';

/**
 * The line count of design D5: CRLF and lone CR are line breaks, one trailing newline is dropped,
 * and an empty text has no lines (Python's `splitlines`, minus its extra separators).
 */
export function lineCount(text) {
  if (text === '') return 0;
  const normalised = normalizeText(text);
  const withoutTrailer = normalised.endsWith('\n') ? normalised.slice(0, -1) : normalised;
  return withoutTrailer.split('\n').length;
}

/** The text holds the required line as a whole trimmed line (veles's `_has_rules_section` form). */
export function hasLine(text, line) {
  const wanted = line.trim();
  return normalizeText(text)
    .split('\n')
    .some((entry) => entry.trim() === wanted);
}
