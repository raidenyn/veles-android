// Generated from modules/commits/src/commits/cli.mts by scripts/build.mts. Do not edit.
// commits CLI (design D1 module layout, D2 inputs, D10 install/update/check).
//   node <skill>/assets/commits/cli.mjs install|update [--repo DIR]
//   node .agents/harness/commits/cli.mjs check [--repo DIR]
//   node .agents/harness/commits/cli.mjs lint (--file PATH | --title TEXT | --range A..B) [--repo DIR]
import { realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkTool, ensureSection, installTool, requireNode24 } from './lib/install.mjs';
import { isWorkTree, showToplevel } from './lib/state.mjs';
import { lintMessage } from './lib/lint.mjs';
import { gitCommentChar, readCommitFile } from './lib/message.mjs';
import { printFindings } from './lib/output.mjs';
import { lintRange } from './lib/range.mjs';
import { realRun } from './lib/run.mjs';
import { NO_SECTION, readSettings, TOOL } from './lib/settings.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG = '.agents/harness.json';
const USAGE = 'usage: node cli.mjs install|update|check|lint [--repo DIR]';
const LINT_USAGE = 'usage: node cli.mjs lint (--file PATH | --title TEXT | --range A..B) [--repo DIR]';
const errText = (err) => (err instanceof Error ? err.message : String(err));

const print = (write, lines) => {
  for (const line of lines) write(`${line}\n`);
};

// instruction-files' io.ok and io.fail, kept as two small helpers over this CLI's out and err; a
// usage line is the third exit code, 2 (design D2).
const ok = (out, lines) => {
  print(out, lines);
  return 0;
};
const fail = (err, lines) => {
  print(err, lines);
  return 1;
};
const usage = (err, lines) => {
  print(err, lines);
  return 2;
};
const usageLines = (parsed) => (parsed.error === undefined ? [parsed.usage] : [parsed.error, parsed.usage]);

// From the copied folder (<repo>/.agents/harness/commits) the repo is three levels up; otherwise
// the git checkout around the working directory.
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
  if (node) return fail(io.err, [node]);
  if (!isWorkTree(repoRoot)) return fail(io.err, [`${repoRoot} is not a git work tree`]);
  const { missing, errors } = readSettings(repoRoot);
  if (!missing && errors.length)
    return fail(
      io.err,
      errors.map((e) => `${CONFIG}: ${e}`),
    );
  const res = installTool({ sourceDir: HERE, repoRoot, mode });
  if (res.code !== 0) return fail(io.err, res.messages);
  const messages = [...res.messages];
  if (ensureSection(repoRoot, TOOL, {})) messages.push(`added "${TOOL}": {} to ${CONFIG}`);
  return ok(io.out, messages);
}

// The installed copies, the section and its problems; a missing section is named with its fix.
function check(repoRoot, io) {
  const issues = [];
  try {
    issues.push(...checkTool({ toolDir: HERE, repoRoot }));
  } catch (err) {
    issues.push(errText(err));
  }
  const { missing, errors } = readSettings(repoRoot);
  issues.push(...errors.map((e) => `${CONFIG}: ${e}`));
  if (missing) issues.push(NO_SECTION);
  if (issues.length)
    return fail(
      io.err,
      issues.map((issue) => `${TOOL}: ${issue}`),
    );
  return ok(io.out, [`${TOOL}: ok`]);
}

// Any settings problem prints one `error: .agents/harness.json: <problem>` line per problem and
// checks nothing (design D3).
function settingsError(errors, io) {
  return fail(
    io.err,
    errors.map((e) => `error: ${CONFIG}: ${e}`),
  );
}

// --file reads and decodes its file before anything else, so a read error wins over a settings one,
// and only then looks up git's comment character in the working directory (design D2).
function lintFile(path, repoRoot, io) {
  let text;
  try {
    text = readCommitFile(path);
  } catch (err) {
    return fail(io.err, [`error: cannot read ${path}: ${errText(err)}`]);
  }
  const { settings, errors } = readSettings(repoRoot);
  if (errors.length) return settingsError(errors, io);
  const findings = lintMessage(text, 'file', settings, gitCommentChar(process.cwd(), io.run));
  return printFindings(findings, io.err);
}

// --title checks the argument itself: no pass patterns, no comment lines and no git (design D2), so
// only a settings problem can come before its findings.
function lintTitle(text, repoRoot, io) {
  const { settings, errors } = readSettings(repoRoot);
  if (errors.length) return settingsError(errors, io);
  return printFindings(lintMessage(text, 'title', settings), io.err);
}

// --range walks the commits in the repo; as in --title mode, a settings problem comes before git.
function lintRangeMode(range, repoRoot, io) {
  const { settings, errors } = readSettings(repoRoot);
  if (errors.length) return settingsError(errors, io);
  return lintRange(repoRoot, range, settings, io);
}

// Exactly one input reaches here; the parser has already refused none or two.
function lint(input, repoRoot, io) {
  if (input?.kind === 'file') return lintFile(input.value, repoRoot, io);
  if (input?.kind === 'title') return lintTitle(input.value, repoRoot, io);
  if (input?.kind === 'range') return lintRangeMode(input.value, repoRoot, io);
  return usage(io.err, [LINT_USAGE]);
}

/** The kind of input a lint flag names, or null for another flag. */
function lintKind(flag) {
  if (flag === '--file') return 'file';
  if (flag === '--title') return 'title';
  if (flag === '--range') return 'range';
  return null;
}

// install, update and check take only `--repo DIR`; the next argument is always its value, and an
// argument they do not take (a value-less `--repo` included) is named before the usage line.
function parseRepoArgs(rest, command) {
  const parsed = { command };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg !== '--repo' || rest[i + 1] === undefined) return { usage: USAGE, error: `unknown argument ${arg}` };
    parsed.repo = resolve(rest[++i]);
  }
  return parsed;
}

// `lint` takes exactly one input plus an optional repo. The argument after a flag is always its
// value, even when it starts with `-`, so a PR title of `--help` stays data.
function parseLintArgs(rest) {
  const parsed = { command: 'lint' };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (value === undefined) return { usage: LINT_USAGE, error: `unknown argument ${flag}` };
    const kind = lintKind(flag);
    if (kind !== null) {
      if (parsed.input !== undefined) return { usage: LINT_USAGE, error: 'at most one of --file, --title and --range' };
      parsed.input = { kind, value };
    } else if (flag === '--repo') parsed.repo = resolve(value);
    else return { usage: LINT_USAGE, error: `unknown argument ${flag}` };
    i++;
  }
  if (parsed.input === undefined) return { usage: LINT_USAGE, error: 'one of --file, --title or --range is required' };
  return parsed;
}

/** The argv, or the usage line that a bad one prints before exiting 2. */
export function parseArgs(argv) {
  const command = argv[0] ?? '';
  const rest = argv.slice(1);
  if (command === 'lint') return parseLintArgs(rest);
  if (command === 'install' || command === 'update' || command === 'check') return parseRepoArgs(rest, command);
  return { usage: USAGE };
}

// main(argv, {out, err, run}) -> exit code
export async function main(
  argv,
  { out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s), run = realRun } = {},
) {
  const io = { out, err, run };
  const parsed = parseArgs(argv);
  if ('usage' in parsed) return usage(io.err, usageLines(parsed));
  const repoRoot = parsed.repo ?? defaultRepo();
  switch (parsed.command) {
    case 'install':
    case 'update':
      return install(repoRoot, parsed.command, io);
    case 'check':
      return check(repoRoot, io);
    case 'lint':
      return lint(parsed.input, repoRoot, io);
    default:
      return usage(io.err, [USAGE]);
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
