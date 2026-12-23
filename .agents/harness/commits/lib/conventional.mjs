// Generated from modules/commits/src/commits/lib/conventional.mts by scripts/build.mts. Do not edit.
// The twelve config-conventional rules (design D6), one small function each, all over the permissive
// header parse and the body/footer split of the message. Only the rules the settings turn on report,
// in CONVENTIONAL_RULES order, each as `<commitlint message> [<rule>]` with the setting's severity.
import { checkedHeader } from './base.mjs';
import { headerParts } from './parse.mjs';
import { CONVENTIONAL_RULES } from './settings.mjs';
import { subjectCaseFails } from './subject-case.mjs';

// The line-length rules' limits and messages, and the URL a long line may carry instead (design D6).
const LINE_LIMIT = 100;
const BODY_LINE = "body's lines must not be longer than 100 characters";
const FOOTER_LINE = "footer's lines must not be longer than 100 characters";
const URL = /\bhttps?:\/\/\S+/u;
const SUBJECT_CASE = 'subject must not be sentence-case, start-case, pascal-case, upper-case';

/** A body exists and the line after the header is not empty (design D6; not trimmed). */
function bodyLeadingBlank(p) {
  if (p.body.length === 0) return null;
  return (p.secondLine ?? '') === '' ? null : 'body must have leading blank line';
}

/** A line longer than the limit that carries no URL fails (design D6). */
function lineTooLong(lines, message) {
  return lines.some((line) => line.length > LINE_LIMIT && !URL.test(line)) ? message : null;
}

/** A footer exists and the line before its first line is not empty (design D6; not trimmed). */
function footerLeadingBlank(p) {
  if (p.footer.length === 0) return null;
  // The footer runs to the end of the message, so its first line follows the one at this index; when
  // that is the header itself, the header is the line before the footer.
  const before = p.lines[p.lines.length - p.footer.length - 1];
  return before === undefined || before === '' ? null : 'footer must have leading blank line';
}

/** The header measured in UTF-16 code units, after squashSuffix, against the mode's limit (design D6). */
function headerMaxLength(header, limit, s) {
  const length = checkedHeader(header, s).length;
  return length > limit ? `header must not be longer than ${limit} characters, current length is ${length}` : null;
}

/** White space at either end of the header, named by side (design D6). */
function headerTrim(header) {
  const starts = /^\s/u.test(header);
  const ends = /\s$/u.test(header);
  if (!starts && !ends) return null;
  if (starts && ends) return 'header must not be surrounded by whitespace';
  return starts ? 'header must not start with whitespace' : 'header must not end with whitespace';
}

/** The subject-case detection of design D7; an empty subject has nothing to check. */
function subjectCase(header) {
  const { subject } = headerParts(header);
  return subject !== '' && subjectCaseFails(subject) ? SUBJECT_CASE : null;
}

/** The subject may not be empty; a header without a subject is empty (design D6). */
function subjectEmpty(header) {
  return headerParts(header).subject === '' ? 'subject may not be empty' : null;
}

/** A header ending in one full stop fails; an ellipsis and a header ending at its colon pass (design D6). */
function subjectFullStop(header) {
  const last = header.at(-1);
  if (last === undefined || last === ':') return null;
  return last === '.' && !header.endsWith('...') ? 'subject may not end with full stop' : null;
}

/** A type that is not lower case fails; an empty type has nothing to check (design D6). */
function typeCase(header) {
  const { type } = headerParts(header);
  return type !== '' && type !== type.toLowerCase() ? 'type must be lower-case' : null;
}

/** The type may not be empty; a header without a type is empty (design D6). */
function typeEmpty(header) {
  return headerParts(header).type === '' ? 'type may not be empty' : null;
}

/** A type outside the configured list fails; an empty type is type-empty's business (design D6). */
function typeEnum(header, s) {
  const { type } = headerParts(header);
  if (type === '' || s.types.includes(type)) return null;
  return `type must be one of [${s.types.join(', ')}]`;
}

/** One check per rule, reading only what that rule needs (design D6). */
function ruleChecks(p, header, limit, s) {
  return {
    'body-leading-blank': () => bodyLeadingBlank(p),
    'body-max-line-length': () => lineTooLong(p.body, BODY_LINE),
    'footer-leading-blank': () => footerLeadingBlank(p),
    'footer-max-line-length': () => lineTooLong(p.footer, FOOTER_LINE),
    'header-max-length': () => headerMaxLength(header, limit, s),
    'header-trim': () => headerTrim(header),
    'subject-case': () => subjectCase(header),
    'subject-empty': () => subjectEmpty(header),
    'subject-full-stop': () => subjectFullStop(header),
    'type-case': () => typeCase(header),
    'type-empty': () => typeEmpty(header),
    'type-enum': () => typeEnum(header, s),
  };
}

/**
 * The findings of the conventional rules that are on (design D4 and D6), alphabetically. The header
 * is the one the mode picked, before trimming for header-trim; header-max-length reads it after
 * squashSuffix against the mode's limit.
 */
export function conventionalFindings(p, header, limit, s) {
  const checks = ruleChecks(p, header, limit, s);
  const findings = [];
  for (const rule of CONVENTIONAL_RULES) {
    const severity = s.conventional[rule];
    if (severity === undefined || severity === 'off') continue;
    const text = checks[rule]();
    if (text !== null) findings.push({ severity, text: `${text} [${rule}]` });
  }
  return findings;
}
