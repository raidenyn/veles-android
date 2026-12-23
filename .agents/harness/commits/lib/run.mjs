// Generated from modules/commits/src/commits/lib/run.mts by scripts/build.mts. Do not edit.
// The default Runner (design D1): the one spawnSync call the shipped tool makes, shared by the CLI
// and the compatibility layer. Lint's --file mode reads only status, stdout and error; --range also
// reads stderr for a failing git command's reason.
import { spawnSync } from 'node:child_process';

export const realRun = (cmd, args, opts) => {
  const res = spawnSync(cmd, args, { cwd: opts.cwd, encoding: 'utf8' });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '', error: res.error };
};
