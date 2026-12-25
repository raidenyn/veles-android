// Generated from modules/execution/src/conductor-guards/cli.mts by scripts/build.mts. Do not edit.
// conductor-guards CLI: a plug-in of the rule engine, installed, updated and checked like every plug-in (design D8).
//   node <skill>/assets/conductor-guards/cli.mjs install|update [--repo DIR]
//   node .agents/harness/conductor-guards/cli.mjs check [--repo DIR]
//   node .agents/harness/conductor-guards/cli.mjs head-review [--pr X] [--ci] [--repo DIR]
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runPluginCli } from './lib/plugin-cli.mjs';
import { execRunner } from './lib/exec-runner.mjs';
import { checkHeadReview } from './lib/head-review.mjs';

const HEAD_REVIEW_MS = 60000;
const HEAD_REVIEW_USAGE = 'usage: node cli.mjs head-review [--pr X] [--ci] [--repo DIR]';

// The options of `head-review`; `--repo DIR` is already taken out.
function parseTarget(rest) {
  const target = { pr: null, ci: false };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const value = rest[i + 1];
    if (arg === '--ci') target.ci = true;
    else if (arg === '--pr' && value !== undefined && !value.startsWith('-')) target.pr = rest[++i];
    else return { error: `unknown argument ${arg}` };
  }
  return target;
}

// The head-review check of one PR (the current branch's without `--pr`); `gh` reads GH_REPO itself.
async function headReview(rest, repoRoot, io) {
  const target = parseTarget(rest);
  if ('error' in target) return io.fail([target.error, HEAD_REVIEW_USAGE]);
  const result = await checkHeadReview({
    selector: target.pr,
    ghRepo: null,
    runner: execRunner(repoRoot),
    deadline: Date.now() + HEAD_REVIEW_MS,
    ciDraftPass: target.ci,
  });
  if (!result.ok) return io.fail([result.text]);
  return io.ok(result.notice === undefined ? [] : [result.notice]);
}

const isScript = (() => {
  try {
    return process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (isScript) {
  const options = {
    toolDir: import.meta.dirname,
    tool: 'conductor-guards',
    minEngine: '0.1.0',
    commands: { 'head-review': headReview },
  };
  process.exitCode = await runPluginCli(process.argv.slice(2), options);
}
