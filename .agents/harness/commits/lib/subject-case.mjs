// Generated from modules/commits/src/commits/lib/subject-case.mts by scripts/build.mts. Do not edit.
// The subject-case detection (design D6 and D7): config-conventional's four forbidden cases
// (sentence-case, start-case, pascal-case, upper-case), without es-toolkit. Each transform leaves a
// subject unchanged only when its first letter is already upper case, and sentence-case (upper-first)
// is implied by the other three, so the rule reduces to the upperFirst test on the first UTF-16 unit
// after quoted and backticked spans go.
//
// A cased letter first: caseless scripts, digits and punctuation pass before any transform (D7).
const CASED_FIRST = /^[\p{Ll}\p{Lu}\p{Lt}]/u;
// The quoted and backticked spans design D7 removes before the upperFirst test. The gate above keeps
// a letter first, so no span can cover it: parity and defence, not what makes a case pass.
const QUOTED_SPANS = /`.*?`|".*?"|'.*?'/g;
// A digit is not an upper-case letter even though toUpperCase leaves it alone (D7).
const DIGIT_FIRST = /^\d/u;

/**
 * True when the subject is sentence-case, start-case, pascal-case or upper-case (design D7). The raw
 * first character decides: a caseless script, a digit or punctuation passes, and so does a title-case
 * letter, which upperFirst changes.
 */
export function subjectCaseFails(subject) {
  if (!CASED_FIRST.test(subject)) return false;
  const stripped = subject.replace(QUOTED_SPANS, '').trim();
  // D7 fails an empty or digit first word; the gate above keeps a letter first, so this is unreachable.
  if (stripped === '' || DIGIT_FIRST.test(stripped)) return true;
  const first = stripped[0];
  return first === first.toUpperCase();
}
