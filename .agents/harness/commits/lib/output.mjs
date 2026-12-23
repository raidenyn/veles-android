// Generated from modules/commits/src/commits/lib/output.mts by scripts/build.mts. Do not edit.
// How lint prints its findings (spec "Output and exit codes"): an error as its text, a warning with
// a `warning: ` label that never changes the exit code, and every line of a multi-line text after
// the caller's prefix (a range's `<sha> <header>: `), so a finding is always one line per reason.

/** Prints each finding, returns 1 for any error and 0 for warnings alone. */
export function printFindings(findings, err, prefix = '') {
  let code = 0;
  for (const finding of findings) {
    const label = finding.severity === 'warning' ? 'warning: ' : '';
    const lines = finding.text.split('\n').map((line, index) => `${prefix}${index === 0 ? label : ''}${line}`);
    err(`${lines.join('\n')}\n`);
    if (finding.severity === 'error') code = 1;
  }
  return code;
}
