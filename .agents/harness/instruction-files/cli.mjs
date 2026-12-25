// Generated from modules/instruction-files/src/instruction-files/cli.mts by scripts/build.mts. Do not edit.
// instruction-files CLI (design D3 config section, D4 lint, D8 install/update/check).
//   node <skill>/assets/instruction-files/cli.mjs install [--repo DIR]
//   node <skill>/assets/instruction-files/cli.mjs update [--repo DIR]
//   node .agents/harness/instruction-files/cli.mjs check [--repo DIR]
//   node .agents/harness/instruction-files/cli.mjs lint [--repo DIR]
import { realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkTool, ensureSection, installTool, requireNode24 } from './lib/install.mjs';
import { isWorkTree, showToplevel } from './lib/state.mjs';
import { runLint } from './lib/lint.mjs';
import { readSettings, TOOL } from './lib/settings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG = '.agents/harness.json';
const USAGE = 'usage: node cli.mjs install|update|check|lint [--repo DIR]\n';
const errText = (err) => (err instanceof Error ? err.message : String(err));

// From the copied folder (<repo>/.agents/harness/instruction-files) the repo is three levels up;
// otherwise the git checkout around the working directory.
function defaultRepo() {
  const harness = resolve(HERE, '..');
  if (basename(harness) === 'harness' && basename(resolve(harness, '..')) === '.agents')
    return resolve(harness, '..', '..');
  return showToplevel(process.cwd()) ?? process.cwd();
}

// Every refusal is decided before anything is written; the copies, the lock and the section come
// last. This tool is not a handler, so install needs no other tool.
function install(repoRoot, mode, io) {
  const node = requireNode24();
  if (node) return io.fail([node]);
  if (!isWorkTree(repoRoot)) return io.fail([`${repoRoot} is not a git work tree`]);
  const { missing, errors } = readSettings(repoRoot);
  if (!missing && errors.length) return io.fail(errors.map((e) => `${CONFIG}: ${e}`));
  const res = installTool({ sourceDir: HERE, repoRoot, mode });
  if (res.code !== 0) return io.fail(res.messages);
  const messages = [...res.messages];
  if (ensureSection(repoRoot, TOOL, {})) messages.push(`added "${TOOL}": {} to ${CONFIG}`);
  return io.ok(messages);
}

// The installed copies and the config section; a section that is missing is named with its fix.
function check(repoRoot, io) {
  const issues = [];
  try {
    issues.push(...checkTool({ toolDir: HERE, repoRoot }));
  } catch (err) {
    issues.push(errText(err));
  }
  issues.push(...readSettings(repoRoot).errors.map((e) => `${CONFIG}: ${e}`));
  if (issues.length) return io.fail(issues.map((issue) => `${TOOL}: ${issue}`));
  return io.ok([`${TOOL}: ok`]);
}

// The only option is `--repo DIR`; an argument it does not take, or a missing value, is an error.
function parseArgs(rest) {
  const parsed = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const value = rest[i + 1];
    if (arg === '--repo' && value !== undefined) parsed.dir = resolve(rest[++i]);
    else return { error: `unknown argument ${arg}` };
  }
  return parsed;
}

// main(argv, {out, err}) -> exit code
export async function main(argv, { out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s) } = {}) {
  const io = {
    out,
    ok: (lines) => {
      for (const l of lines) out(`${l}\n`);
      return 0;
    },
    fail: (lines) => {
      for (const l of lines) err(`${l}\n`);
      return 1;
    },
  };
  const [command, ...rest] = argv;
  const parsed = parseArgs(rest);
  if ('error' in parsed) return io.fail([parsed.error, USAGE.trim()]);
  const repoRoot = parsed.dir ?? defaultRepo();
  switch (command) {
    case 'install':
    case 'update':
      return install(repoRoot, command, io);
    case 'check':
      return check(repoRoot, io);
    case 'lint':
      return runLint(repoRoot, out);
    default:
      err(USAGE);
      return 2;
  }
}

const isScript = (() => {
  try {
    return process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (isScript) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(`${TOOL}: ${errText(e)}\n`);
      process.exitCode = 1;
    },
  );
}
