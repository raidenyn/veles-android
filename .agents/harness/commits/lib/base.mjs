// Generated from modules/commits/src/commits/lib/base.mts by scripts/build.mts. Do not edit.
// The base header check (design D4): today's two reasons, the code-point length first and only then
// the header pattern. With squashSuffix one trailing " (#N)" is dropped before both checks, while the
// invalid-header message still quotes the header the mode picked.
import { headerPattern } from './settings.mjs';

// The squash suffix GitHub appends, dropped once at the end of the header (design D4).
const SQUASH_SUFFIX = / \(#\d+\)$/u;

/** The header the checks read: one trailing " (#N)" dropped when the setting is on (design D4). */
export function checkedHeader(header, s) {
  return s.squashSuffix ? header.replace(SQUASH_SUFFIX, '') : header;
}

/** The three-line invalid-header message, unchanged from today's checkHeader. */
function invalidHeader(header, types) {
  return (
    `invalid commit header: '${header}'\n` +
    "expected '<type>(<scope>)!: <subject>', e.g. 'feat: add sandbox checks'\n" +
    `types: ${types.join(', ')}`
  );
}

/** The base reason a header fails for, or none: the length first, then the pattern (design D4). */
export function checkBase(header, limit, s) {
  const checked = checkedHeader(header, s);
  const length = [...checked].length;
  if (length > limit) return [{ severity: 'error', text: `header is ${length} characters (max ${limit})` }];
  if (!headerPattern(s).test(checked)) return [{ severity: 'error', text: invalidHeader(header, s.types) }];
  return [];
}
