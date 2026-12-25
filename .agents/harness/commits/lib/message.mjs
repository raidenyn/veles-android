// Generated from modules/commits/src/commits/lib/message.mts by scripts/build.mts. Do not edit.
// The compatibility layer (design D8): today's names with today's signatures over the default
// settings, so scripts/skills/commit-msg.mts and its callers keep their verdict and message. It is
// the default path, not a second implementation: checkCommitMsg is lintMessage over defaultSettings.
import { readFileSync } from 'node:fs';

import { checkBase } from './base.mjs';
import { lintMessage } from './lint.mjs';
import { pyRepr } from './py-repr.mjs';
import { realRun } from './run.mjs';
import { defaultSettings } from './settings.mjs';

export { SCISSORS_TAIL } from './parse.mjs';
export { realRun };

// Today's limits and type list, read from the default settings so a change there cannot leave the old
// names behind; the rule itself reads them from the settings.
const DEFAULTS = defaultSettings();
export const HEADER_LIMIT = DEFAULTS.headerMax;
export const TITLE_LIMIT = DEFAULTS.titleMax;
export const COMMIT_TYPES = DEFAULTS.types.join(', ');

/** Checks one commit header or PR title, returning an error message or null. */
export function checkHeader(header, limit) {
  return checkBase(header, limit, defaultSettings())[0]?.text ?? null;
}

/** Checks a commit message file (file) or a PR title (title), returning the findings' text or null. */
export function checkCommitMsg(text, mode, commentChar = '#') {
  if (mode !== 'file' && mode !== 'title') throw new Error(`unknown mode: ${pyRepr(mode)}`);
  const findings = lintMessage(text, mode, defaultSettings(), commentChar);
  return findings.length > 0 ? findings.map((finding) => finding.text).join('\n') : null;
}

/** Returns the comment character git will use for a commit message in cwd. */
export function gitCommentChar(cwd, run = realRun) {
  for (const key of ['core.commentString', 'core.commentChar']) {
    const result = run('git', ['config', '--get', key], { cwd });
    if (result.error) return '#';
    if (result.status !== 0) continue;
    const value = result.stdout.trim();
    // `auto` means git picks a character itself; the hook cannot know which.
    return value !== '' && value !== 'auto' ? value : '#';
  }
  return '#';
}

/** Reads a commit message file, keeping a BOM and normalizing CRLF and lone CR to LF. */
export function readCommitFile(path) {
  const bytes = readFileSync(path);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}
