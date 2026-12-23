// Generated from modules/commits/src/commits/lib/range.mts by scripts/build.mts. Do not edit.
// The --range walk (design D1, D2): every commit of `git rev-list --reverse --no-merges <range>` in
// the repo, oldest first, each checked through the same lint and printed with the commit's short sha
// and header. A failing git command prints one error line and exits 1; findings already printed for
// earlier commits of the range stay.
import { lintMessage } from './lint.mjs';
import { printFindings } from './output.mjs';
import { parseMessage } from './parse.mjs';

// The share of the commit id every finding line starts with (spec "Output and exit codes").
const SHORT_SHA = 7;

/** The first line of a git stream, for the error text. */
function firstLine(text) {
  return (text ?? '').split('\n')[0] ?? '';
}

/**
 * Runs one git command in repo and returns its stdout, or null after printing
 * `error: git <args joined by space>: <first stderr line>`. A spawn error without stderr uses its
 * own message, so a missing git binary is still named.
 */
function git(run, repo, args, err) {
  const result = run('git', args, { cwd: repo });
  if (result.error !== undefined || result.status !== 0) {
    const reason = firstLine(result.stderr) || result.error?.message || 'git failed';
    err(`error: git ${args.join(' ')}: ${reason}\n`);
    return null;
  }
  return result.stdout;
}

/**
 * Lints every commit of range in repo, oldest first, each finding prefixed by the commit's first
 * seven id characters and the header git stored (design D2, spec "Output and exit codes"). The
 * prefix comes from the same parse as the findings, so a CRLF stored message cannot leave a stray
 * carriage return before the colon.
 */
export function lintRange(repo, range, s, io) {
  const list = git(io.run, repo, ['rev-list', '--reverse', '--no-merges', '--end-of-options', range], io.err);
  if (list === null) return 1;
  let code = 0;
  for (const sha of list.split('\n').filter((line) => line !== '')) {
    const message = git(io.run, repo, ['log', '-1', '--format=%B', sha], io.err);
    if (message === null) return 1;
    const header = parseMessage(message, 'range').header ?? '';
    const prefix = `${sha.slice(0, SHORT_SHA)} ${header}: `;
    if (printFindings(lintMessage(message, 'range', s), io.err, prefix) !== 0) code = 1;
  }
  return code;
}
