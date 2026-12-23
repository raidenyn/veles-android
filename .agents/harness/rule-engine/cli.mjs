// Generated from modules/rule-engine/src/rule-engine/cli.mts by scripts/build.mts. Do not edit.
// rule-engine CLI (design D7 pointer block, D8 install/update/check).
//   node <skill>/assets/rule-engine/cli.mjs install [--repo DIR]
//   node <skill>/assets/rule-engine/cli.mjs update [--repo DIR]
//   node .agents/harness/rule-engine/cli.mjs check [--repo DIR]
//   node .agents/harness/rule-engine/cli.mjs pointers [--check] [--repo DIR]
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readHarnessConfig } from './lib/config.mjs';
import { checkTool, ensureSection, installTool, readLock, requireNode24 } from './lib/install.mjs';
import { applyBlock, locateBlock, normalizeLineEndings, POINTER_HEADING, renderBlock } from './lib/pointers.mjs';
import { versionAtLeast } from './lib/plugin-cli.mjs';
import { loadRules, ruleOptions, RULES_DIR } from './lib/rules.mjs';
import { offered, setIssues } from './lib/plugin-set.mjs';
import { loadPlugins } from './lib/plugins.mjs';
import { stopsConfig } from './lib/stops-config.mjs';
import { isWorkTree, showToplevel } from './lib/state.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOL = 'rule-engine';
const RUNTIME = 'hook-runtime';
const MIN_RUNTIME = '0.8.0';
const USAGE = 'usage: node cli.mjs install|update|check|pointers [--check] [--repo DIR]\n';
const RUNTIME_OLD = `${TOOL} needs ${RUNTIME} ${MIN_RUNTIME} or newer; update it first, with the harness-setup skill.`;
const NO_RUNTIME =
  'hook-runtime is not installed in this repo (no entry in .agents/harness/lock.json); install hook-runtime first, with the harness-setup skill.';
const AGENTS = 'AGENTS.md';
const FIX = 'run: node .agents/harness/rule-engine/cli.mjs pointers';
// Decode AGENTS.md fatally so invalid bytes are refused instead of being replaced on a rewrite;
// ignoreBOM keeps a leading BOM so the untouched bytes round-trip.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const errText = (err) => (err instanceof Error ? err.message : String(err));

// From the copied folder (<repo>/.agents/harness/rule-engine) the repo is three levels up;
// otherwise the git checkout around the working directory.
function defaultRepo() {
  const harness = resolve(HERE, '..');
  if (basename(harness) === 'harness' && basename(resolve(harness, '..')) === '.agents')
    return resolve(harness, '..', '..');
  return showToplevel(process.cwd()) ?? process.cwd();
}

// The plug-ins installed in the repository, as the handler loads them.
const installed = async (repoRoot) => loadPlugins(join(repoRoot, '.agents', 'harness'), repoRoot);

// The repository's config section against what the installed plug-ins ship and offer.
function readConfig(repoRoot, set) {
  const names = offered(set);
  const config = stopsConfig(readHarnessConfig(repoRoot)[TOOL], names);
  return { config, options: ruleOptions(config, names) };
}

// The rules folder must be a folder or absent; a regular file at its path is a repo error, not an
// empty rules set. An absent folder is created by install and is not an error for check.
function rulesDirError(repoRoot) {
  try {
    if (!statSync(join(repoRoot, RULES_DIR)).isDirectory()) return `${RULES_DIR} is not a directory`;
  } catch (err) {
    if (err.code !== 'ENOENT') return `${RULES_DIR} cannot be read: ${errText(err)}`;
  }
  return null;
}

function install(repoRoot, mode, io) {
  const node = requireNode24();
  if (node) return io.fail([node]);
  if (!isWorkTree(repoRoot)) return io.fail([`${repoRoot} is not a git work tree`]);
  let config = {};
  try {
    const runtime = readLock(repoRoot).tools[RUNTIME];
    if (!runtime) return io.fail([NO_RUNTIME]);
    if (!versionAtLeast(runtime.version, MIN_RUNTIME)) return io.fail([RUNTIME_OLD]);
    config = readHarnessConfig(repoRoot);
  } catch (err) {
    return io.fail([errText(err)]);
  }
  // Only the section's shape is checked: plug-ins are installed after the engine.
  const section = stopsConfig(config[TOOL]);
  if (section.errors.length) return io.fail(section.errors.map((e) => `.agents/harness.json: ${e}`));
  // Every refusal is decided before anything is written; the copies and the lock come last.
  const rulesFailure = rulesDirError(repoRoot);
  if (rulesFailure !== null) return io.fail([rulesFailure]);
  const res = installTool({ sourceDir: HERE, repoRoot, mode });
  if (res.code !== 0) return io.fail(res.messages);
  const messages = [...res.messages];
  if (ensureSection(repoRoot, TOOL, {})) messages.push(`added "${TOOL}": {} to .agents/harness.json`);
  const rulesDir = join(repoRoot, RULES_DIR);
  if (!existsSync(rulesDir)) {
    mkdirSync(rulesDir, { recursive: true });
    messages.push(`created ${RULES_DIR}/`);
  }
  return io.ok(messages);
}

async function check(repoRoot, io) {
  const issues = [];
  let options = {};
  try {
    issues.push(...checkTool({ toolDir: HERE, repoRoot }));
  } catch (err) {
    issues.push(errText(err));
  }
  try {
    const runtime = readLock(repoRoot).tools[RUNTIME];
    if (!runtime) issues.push(NO_RUNTIME);
    else if (!versionAtLeast(runtime.version, MIN_RUNTIME)) issues.push(RUNTIME_OLD);
  } catch (err) {
    issues.push(errText(err));
  }
  try {
    const set = await installed(repoRoot);
    issues.push(...setIssues(set).map((issue) => `${issue.path}: ${issue.message}`));
    const read = readConfig(repoRoot, set);
    issues.push(...[...read.config.errors, ...read.config.unknown].map((e) => `.agents/harness.json: ${e}`));
    options = read.options;
  } catch (err) {
    issues.push(errText(err));
  }
  try {
    for (const issue of loadRules(repoRoot, options).errors) issues.push(`${issue.path}: ${issue.message}`);
  } catch (err) {
    issues.push(errText(err));
  }
  if (issues.length) return io.fail(issues.map((issue) => `${TOOL}: ${issue}`));
  return io.ok([`${TOOL}: ok`]);
}

async function pointers(repoRoot, checkOnly, io) {
  let read;
  try {
    read = readConfig(repoRoot, await installed(repoRoot));
  } catch (err) {
    return io.fail([errText(err)]);
  }
  const { rules, errors: all } = loadRules(repoRoot, read.options);
  // A stop a rule lost changes no pointer line; an enabled rule nobody ships would drop one.
  const missing = read.config.unknown.filter((line) => line.startsWith('unknown rule'));
  const errors = [
    ...all.filter((issue) => !issue.dropped),
    ...missing.map((message) => ({ path: '.agents/harness.json', message })),
  ];
  if (errors.length) {
    const lines = errors.map((issue) => `${issue.path}: ${issue.message}`);
    // A check must still name the fix, even when the rules themselves are invalid.
    if (checkOnly) lines.push(FIX);
    return io.fail(lines);
  }
  let block;
  try {
    block = renderBlock(rules);
  } catch (err) {
    return io.fail([errText(err)]);
  }
  const path = join(repoRoot, AGENTS);
  let current;
  try {
    current = utf8.decode(readFileSync(path));
  } catch (err) {
    const lines = [`${AGENTS} cannot be read: ${errText(err)}`];
    // An unreadable file has no block, so a check still names the fix.
    if (checkOnly) lines.push(FIX);
    return io.fail(lines);
  }
  if (checkOnly) {
    let location;
    try {
      location = locateBlock(current);
    } catch (err) {
      return io.fail([errText(err)]);
    }
    if (location === null) return io.fail([`${AGENTS} has no hooked-rules block; ${FIX}`]);
    if (!location.headingOk)
      return io.fail([
        `${AGENTS} lacks the \`${POINTER_HEADING}\` heading on the line before the hooked-rules block; ${FIX}`,
      ]);
    if (normalizeLineEndings(current.slice(location.begin, location.end)) !== block)
      return io.fail([`the hooked-rules block in ${AGENTS} is stale; ${FIX}`]);
    return io.ok([`${TOOL}: pointers ok`]);
  }
  let updated;
  try {
    updated = applyBlock(current, block);
  } catch (err) {
    return io.fail([errText(err)]);
  }
  if (updated !== current) writeFileSync(path, updated);
  return io.ok([`${TOOL}: pointers written`]);
}

// The options of one command; an option the command does not take, or a value that is missing, is an error.
function parseArgs(command, rest) {
  const parsed = { checkOnly: false };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--repo' && rest[i + 1] !== undefined) parsed.dir = resolve(rest[++i]);
    else if (arg === '--check' && command === 'pointers') parsed.checkOnly = true;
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
  const parsed = parseArgs(command, rest);
  if ('error' in parsed) return io.fail([parsed.error, USAGE.trim()]);
  const { checkOnly } = parsed;
  const repoRoot = parsed.dir ?? defaultRepo();
  switch (command) {
    case 'install':
    case 'update':
      return install(repoRoot, command, io);
    case 'check':
      return check(repoRoot, io);
    case 'pointers':
      return pointers(repoRoot, checkOnly, io);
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
