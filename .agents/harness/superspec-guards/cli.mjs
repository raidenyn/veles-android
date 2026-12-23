// Generated from modules/superspec-guards/src/superspec-guards/cli.mts by scripts/build.mts. Do not edit.
// superspec-guards CLI: a plug-in of the rule engine, installed, updated and checked like every plug-in (design D8).
//   node <skill>/assets/superspec-guards/cli.mjs install|update [--repo DIR]
//   node .agents/harness/superspec-guards/cli.mjs check [--repo DIR]
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runPluginCli } from './lib/plugin-cli.mjs';

const isScript = (() => {
  try {
    return process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (isScript) {
  const options = { toolDir: import.meta.dirname, tool: 'superspec-guards', minEngine: '0.1.0' };
  process.exitCode = await runPluginCli(process.argv.slice(2), options);
}
