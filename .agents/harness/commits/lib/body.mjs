// Generated from modules/commits/src/commits/lib/body.mts by scripts/build.mts. Do not edit.
// The body rules (design D5), both off by default: veles's blank second line and the bang a
// BREAKING CHANGE footer needs. The header is read after the same squash suffix the base check drops,
// so the example names the header's own type and scope.
import { checkedHeader } from './base.mjs';
import { headerPattern } from './settings.mjs';

// The second-line reason, veles's text (design D5).
const SECOND_LINE = 'the second line must be blank (separate header from body)';
// A footer line that needs the bang, anchored and case-sensitive as design D5 states.
const BREAKING_CHANGE = /^(BREAKING CHANGE|BREAKING-CHANGE):/u;
// The example's type and scope when the header does not match the pattern.
const ANY_HEADER = '<type>(<scope>)';

/** The bang message, with the header's own type and scope when it matches the pattern (design D5). */
function bangText(match) {
  const groups = match?.groups ?? {};
  const example = match === null ? ANY_HEADER : `${groups.type ?? ''}${groups.scope ?? ''}`;
  return `a BREAKING CHANGE footer requires '!' in the header, e.g. '${example}!: ...'`;
}

/** A second line that is not blank, or none: a whitespace-only line is blank, a missing one passes. */
function secondLineFinding(p) {
  if (p.secondLine === null || p.secondLine.trim() === '') return null;
  return { severity: 'error', text: SECOND_LINE };
}

/** The bang a BREAKING CHANGE footer needs, or none: a bang in the header, or no such line, passes. */
function bangFinding(p, s, header) {
  const match = headerPattern(s).exec(checkedHeader(header, s));
  if (match !== null && match.groups?.bang !== undefined) return null;
  // Every line after the header counts, the footer split included, as design D5's own line test does.
  const needsBang = p.lines.slice(p.headerIndex + 1).some((line) => BREAKING_CHANGE.test(line));
  if (!needsBang) return null;
  return { severity: 'error', text: bangText(match) };
}

/** The body rules of design D5, in the base check's order after it: the second line, then the bang. */
export function bodyFindings(p, s, header) {
  const findings = [];
  if (s.blankSecondLine) {
    const finding = secondLineFinding(p);
    if (finding !== null) findings.push(finding);
  }
  if (s.breakingNeedsBang) {
    const finding = bangFinding(p, s, header);
    if (finding !== null) findings.push(finding);
  }
  return findings;
}
