// Generated from modules/commits/src/commits/lib/lint.mts by scripts/build.mts. Do not edit.
// The lint core (design D4): one message in, its findings in the order the base check, the body rules
// and the conventional rules report them. Pure: no file system and no git, so every rule has a unit
// test over an in-memory message.
import { checkBase } from './base.mjs';
import { bodyFindings } from './body.mjs';
import { conventionalFindings } from './conventional.mjs';
import { parseMessage } from './parse.mjs';
import { passPatterns } from './settings.mjs';

/**
 * The findings of one message, in design D4's order. A message with no header passes (git aborts an
 * empty one itself), and so does a file or range header matching a pass pattern; title mode applies
 * no pass patterns (design D2).
 */
export function lintMessage(text, mode, s, commentChar = '#') {
  const parsed = parseMessage(text, mode, commentChar);
  const header = parsed.header;
  if (header === null) return [];
  if (mode !== 'title' && passPatterns(s).some((pattern) => pattern.test(header))) return [];
  const limit = mode === 'title' ? s.titleMax : s.headerMax;
  return [
    ...checkBase(header, limit, s),
    ...bodyFindings(parsed, s, header),
    ...conventionalFindings(parsed, header, limit, s),
  ];
}
