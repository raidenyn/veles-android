import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

function failure(path, reason) {
  const error = new Error(`remote-code policy rejected ${path}: ${reason}`);
  error.exitCode = 1;
  return error;
}

const QUOTES = new Set(['"', "'", '`']);

// The index after the string that opens at `start`, at or beyond the end of the text when it never closes.
function stringEnd(text, start) {
  let index = start + 1;
  while (index < text.length && text[index] !== text[start]) index += text[index] === '\\' ? 2 : 1;
  return index + 1;
}

// The comment that starts at `start`, or null: `end` is the index after it (-1 when it never ends) and
// `kept` is what stays of it, the newline that ends a line comment.
function commentAt(text, start) {
  const opening = text.slice(start, start + 2);
  if (opening !== '//' && opening !== '/*') return null;
  const [terminator, kept] = opening === '//' ? ['\n', '\n'] : ['*/', ''];
  const close = text.indexOf(terminator, start + 2);
  return { end: close < 0 ? -1 : close + terminator.length, kept };
}

// The text without its comments: `string` renders each string literal, `block` stands for a block
// comment. An unterminated comment ends the text.
function withoutComments(text, { string, block }) {
  let output = '';
  let index = 0;
  while (index < text.length) {
    const comment = commentAt(text, index);
    if (comment?.end < 0) break;
    let end = comment?.end ?? index + 1;
    if (comment) output += comment.kept || block;
    else if (QUOTES.has(text[index])) {
      end = stringEnd(text, index);
      output += string(text.slice(index, end));
    } else output += text[index];
    index = end;
  }
  return output;
}

// Each character of a string literal becomes one space, an escape sequence too.
function codeWithoutStringsAndComments(text) {
  return withoutComments(text, { string: (literal) => literal.replace(/\\[^]|[^]/g, ' '), block: ' ' });
}

function codeWithoutComments(text) {
  return withoutComments(text, { string: (literal) => literal, block: '' });
}

const PIPED_DOWNLOAD = /(?:curl|wget)\b[^\n|]*\|\s*(?:sh|bash|zsh)\b/;

function executableText(path, text) {
  if (path.endsWith('.json')) return text;
  if (path.endsWith('.sh')) return text.replace(/#[^\n]*/g, '');
  // A workflow loses its comment lines only. Telling a trailing `#` from one in a string needs the YAML
  // and the shell read in full; and as JavaScript, the `//` of an address would hide the rest of its line.
  if (path.endsWith('.yml')) return text.replace(/^[ \t]*#.*$/gm, '');
  return codeWithoutStringsAndComments(text);
}

// The command strings that JavaScript hands to a process executor, directly or through `sh -c`.
function executedCommands(text) {
  const source = codeWithoutComments(text);
  const executedStrings = [...source.matchAll(/(?:exec|execSync|execFile|execFileSync|spawn|spawnSync)\s*\(\s*(["'`])([\s\S]*?)\1/g)].map((match) => match[2]).join('\n');
  const shellCommands = [...source.matchAll(/(?:exec|execSync|execFile|execFileSync|spawn|spawnSync)\s*\(\s*(["'`])(?:\/(?:usr\/)?bin\/)?(?:sh|bash|zsh)\1\s*,\s*\[\s*(["'`])-c\2\s*,\s*(["'`])([\s\S]*?)\3/g)].map((match) => match[4]).join('\n');
  return [executedStrings, shellCommands];
}

// Why the policy rejects the file, or null. The first matching rule names the reason.
function forbiddenReason(path, text) {
  const executable = executableText(path, text);
  // A workflow is searched as written: in a string that spans lines a `#` starts no comment.
  const written = path.endsWith('.yml') ? text : executable;
  if (/\bnpx\b/.test(written)) return 'npx is forbidden';
  const codes = [written, ...executedCommands(text)];
  if (codes.some((code) => PIPED_DOWNLOAD.test(code))) return 'shell-pipe download is forbidden';
  if (/content_security_policy[^\n]*https?:\/\//i.test(executable) || /script-src[^;"']*https?:\/\//i.test(executable)) {
    return 'remote CSP script source is forbidden';
  }
  if (/"updater"\s*:|tauri-plugin-updater|plugins\s*\.\s*updater/i.test(written)) return 'Tauri updater wiring is forbidden';
  if (/(?:curl|wget)\s+https?:\/\/[^\s]+(?:latest|releases\/download\/[^/]+\/[^\s]*\.(?:sh|exe|msi))/i.test(written)) {
    return 'floating executable download is forbidden';
  }
  return null;
}

export async function scanRemoteCode(root, paths) {
  const findings = [];
  for (const path of paths) {
    // Guidance prose is not executable: the scan scopes include folders that hold both
    // code and an AGENTS.md, so that one basename is skipped (a script with the same text still fails).
    if (basename(path) === 'AGENTS.md') continue;
    const reason = forbiddenReason(path, await readFile(join(root, path), 'utf8'));
    if (reason) throw failure(path, reason);
    findings.push(path);
  }
  return findings;
}

async function filesUnder(root, directory) {
  const output = [];
  for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
    const relative = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await filesUnder(root, relative));
    else if (entry.isFile()) output.push(relative);
  }
  return output;
}

// Every scope must exist: a renamed or deleted file must be retargeted here, never silently skipped.
export const REMOTE_CODE_SCOPES = [
  'web-extension/src', 'web-extension/scripts', 'web-extension/vite.config.ts',
  'native-bridge/src-tauri', 'native-bridge/scripts', 'native-bridge/package.json',
  'native-bridge/host/src', 'native-bridge/host/scripts', 'native-bridge/host/Cargo.toml',
  // OTP-25 standalone installers: engine, scripts, NSIS and Swift frontends, producer workflows and the publisher.
  'native-bridge/installer/src', 'native-bridge/installer/scripts', 'native-bridge/installer/windows',
  'native-bridge/installer/macos/Package.swift', 'native-bridge/installer/macos/Sources', 'native-bridge/installer/Cargo.toml',
  '.github/workflows/build-native-windows.yml', '.github/workflows/build-native-macos.yml',
  '.github/workflows/publish-release.yml',
  // The other workflows that the publisher calls, what they run, and the comparison of installer builds.
  '.github/workflows/build-supply-chain.yml', '.github/workflows/build-android.yml', '.github/workflows/build-web-extension.yml',
  '.github/workflows/compare-installer-builds.yml', 'web-extension/package.json',
  // Component-tree CI, the PR title check, the release/commit tooling and the commit hook.
  '.github/workflows/ci.yml', '.github/workflows/pr-title.yml',
  '.github/workflows/check-native-host.yml', '.github/workflows/check-installer.yml',
  '.github/workflows/check-complexity.yml',
  'scripts', '.githooks',
  'build.gradle.kts', 'verify',
];

export async function missingScopes(repository, scopes = REMOTE_CODE_SCOPES) {
  const missing = [];
  for (const scope of scopes) {
    try {
      await stat(join(repository, scope));
    } catch {
      missing.push(scope);
    }
  }
  return missing;
}

async function main() {
  const repository = process.cwd();
  const missing = await missingScopes(repository);
  if (missing.length > 0) {
    const error = new Error(`remote-code scan scopes do not exist: ${missing.join(', ')}`);
    error.exitCode = 1;
    throw error;
  }
  const scopes = REMOTE_CODE_SCOPES;
  const paths = [];
  for (const scope of scopes) {
    try {
      const entries = await filesUnder(repository, scope);
      paths.push(...entries.filter((path) => !path.includes('node_modules/') && !path.includes('verify/test/') && !path.includes('installer/scripts/fixtures/') && !path.includes('__pycache__/') && !/installer\/scripts\/test_[^/]*\.py$/.test(path) && !path.endsWith('package-lock.json') && !['verify/check-cargo-build-scripts.mjs', 'verify/check-remote-code.mjs'].includes(path)));
    } catch {
      await readFile(join(repository, scope));
      paths.push(scope);
    }
  }
  const findings = await scanRemoteCode(repository, paths);
  const reports = join(repository, 'build', 'verification', 'supply-chain');
  await writeFile(join(reports, 'remote-code.txt'), `${findings.sort().join('\n')}\n`);
}

if (import.meta.main) main().catch((error) => { console.error(error.message); process.exitCode = error.exitCode ?? 2; });
