import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, sep } from 'node:path';

import { gunzipOne, tarFiles } from './lib/tar.mjs';

const sha256 = (contents) => createHash('sha256').update(contents).digest('hex');
const dangerous = /(?:reqwest|ureq|curl|wget|Command::new\s*\(\s*["'](?:curl|wget|sh|bash)|https?:\/\/)/;

function failure(policy, message) {
  const error = new Error(`${message}; policy: ${policy.policyPath}`);
  error.exitCode = 1;
  return error;
}

// Comments, the literals that may hold comment signs, and the rest of Rust source token by token.
const TOKEN = /\/\/[^\n]*|\/\*|[bc]?r(#*)"[\s\S]*?"\1|[bc]?"(?:[^"\\]|\\[\s\S])*"|b?'(?:\\[\s\S][^']*|[^\\'])'|[A-Za-z_]\w*|[\s\S]/uy;

// The position after the block comment that opens before `from`; block comments nest. Without an end
// there is no comment, and the text stays to be searched.
function blockCommentEnd(source, from) {
  const signs = /\/\*|\*\//g;
  signs.lastIndex = from;
  let depth = 1;
  for (let sign = signs.exec(source); sign; sign = signs.exec(source)) {
    depth += sign[0] === '/*' ? 1 : -1;
    if (depth === 0) return signs.lastIndex;
  }
  return undefined;
}

// What one token leaves in the source: a comment leaves a space.
function scanToken(source, at) {
  TOKEN.lastIndex = at;
  const [token] = TOKEN.exec(source);
  if (token.startsWith('//')) return { keep: ' ', next: at + token.length };
  if (token !== '/*') return { keep: token, next: at + token.length };
  const end = blockCommentEnd(source, at + token.length);
  return end === undefined ? { keep: token, next: at + token.length } : { keep: ' ', next: end };
}

export function withoutComments(source) {
  const kept = [];
  for (let at = 0; at < source.length;) {
    const { keep, next } = scanToken(source, at);
    kept.push(keep);
    at = next;
  }
  return kept.join('');
}

// The `[package]` table of a manifest as cargo normalizes it, without the text of multi-line strings.
function packageTable(manifest) {
  const bare = manifest.replace(/("{3}|'{3})[\s\S]*?\1/g, '""');
  return bare.match(/^\[(?:package|project)\]\s*?\n([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1];
}

// The `build` value: a path, false, or true when the manifest says nothing.
function buildValue(manifest, root) {
  const table = packageTable(manifest);
  if (table === undefined) throw new Error(`No [package] table in ${root}/Cargo.toml`);
  const line = table.match(/^build\s*=\s*(.*?)\s*$/m);
  if (!line) return true;
  const value = line[1].match(/^(?:"([^"\\]*)"|'([^']*)'|(true|false))$/);
  if (!value) throw new Error(`Unreadable build value in ${root}/Cargo.toml: ${line[1]}`);
  return value[3] ? value[3] === 'true' : value[1] ?? value[2];
}

// The build script of the package below `root`, or null when it has none. `files` maps a path to bytes.
export function buildScriptOf(files, root) {
  const manifest = files.get(`${root}/Cargo.toml`);
  if (!manifest) throw new Error(`Missing ${root}/Cargo.toml`);
  const value = buildValue(manifest.toString('utf8'), root);
  if (value === false) return null;
  const file = posix.normalize(value === true ? 'build.rs' : value);
  const bytes = files.get(`${root}/${file}`);
  if (bytes) return { file, bytes };
  if (value === true) return null;
  throw new Error(`Missing build script ${root}/${file}`);
}

// The files of a folder, read when asked for.
const folderFiles = (folder) => ({
  get: (path) => {
    try { return readFileSync(join(folder, path)); } catch { return undefined; }
  },
});

function scriptIn(files, root, policy) {
  try { return buildScriptOf(files, root); } catch (error) { throw failure(policy, error.message); }
}

// The files of a locked crate, taken from its archive after the checksum matched.
function archiveFiles({ name, version, checksum, bytes }, policy) {
  if (!bytes || sha256(bytes) !== checksum) throw failure(policy, `Missing or mismatched locked Cargo archive ${name}@${version}`);
  try { return tarFiles(gunzipOne(bytes)); } catch (error) { throw failure(policy, `${name}@${version}: ${error.message}`); }
}

// The build script that `cargo metadata` names for a package, relative to its folder; null without one.
export function buildScriptByCargo({ name, manifest_path: manifest, targets }) {
  const scripts = targets.filter((target) => target.kind.includes('custom-build'));
  if (scripts.length > 1) throw new Error(`Cargo package ${name} has more than one build script`);
  return scripts.length === 0 ? null : relative(dirname(manifest), scripts[0].src_path);
}

// The script found here must be the one cargo builds: this reader of archives and manifests is not
// cargo's, and wherever the two differ, the checked bytes are not the ones that run.
function checkedScript({ identity, script, buildScript, locked, policy }) {
  if (buildScript === undefined) throw failure(policy, `Cargo package ${identity} that cargo metadata does not list`);
  const found = script?.file ?? null;
  if (found !== buildScript) throw failure(policy, `Cargo build script of ${identity}: cargo names ${buildScript}, the check read ${found}`);
  if (locked) checkUnpacked({ identity, ...locked, policy });
  return script;
}

// The marker that cargo writes beside the files of an archive once it has unpacked them.
const CARGO_MARKER = '.cargo-ok';

// Everything but the folders below `folder`, by its path there.
function unpackedEntries(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      const full = join(entry.parentPath, entry.name);
      return { path: relative(folder, full).split(sep).join('/'), full, isFile: entry.isFile() };
    });
}

// The first path at which the unpacked folder and the archive's files differ; undefined when none does.
function unpackedDifference(files, root, folder) {
  const missing = new Map([...files].filter(([name]) => name.startsWith(`${root}/`)).map(([name, bytes]) => [name.slice(root.length + 1), bytes]));
  missing.delete(CARGO_MARKER);
  for (const { path, full, isFile } of unpackedEntries(folder)) {
    if (path === CARGO_MARKER && isFile) continue;
    if (!isFile || !missing.get(path)?.equals(readFileSync(full))) return path;
    missing.delete(path);
  }
  return missing.keys().next().value;
}

// Cargo compiles what it unpacked: the build script, the modules of it and the library. So the folder
// must hold exactly the files of the archive.
function checkUnpacked({ identity, files, root, unpacked, policy }) {
  if (!unpacked) throw failure(policy, `Cargo package ${identity}: the unpacked folder is unknown`);
  const path = unpackedDifference(files, root, unpacked);
  if (path !== undefined) throw failure(policy, `Cargo package ${identity}: the unpacked ${path} is not as in the archive`);
}

// The reviewed exception for a script that names a download; undefined for a harmless script.
function reviewedException({ identity, script, checksum, policy }) {
  const text = script.bytes.toString('utf8');
  if (!dangerous.test(withoutComments(text))) return undefined;
  const digest = sha256(script.bytes);
  const exception = checksum && policy.exceptions.find((item) => item.packageChecksum === checksum && item.file === script.file && item.sha256 === digest);
  if (!exception) throw failure(policy, `Suspicious Cargo build script ${identity}/${script.file} (sha256 ${digest}): ${text.trim()}`);
  return exception;
}

function scriptsToCheck({ archives, trees, policy }) {
  const locked = archives.map((archive) => {
    const root = `${archive.name}-${archive.version}`;
    const files = archiveFiles(archive, policy);
    const script = scriptIn(files, root, policy);
    return { identity: `${archive.name}@${archive.version}`, checksum: archive.checksum, script, buildScript: archive.buildScript, locked: { files, root, unpacked: archive.unpacked } };
  });
  const own = trees.map(({ name, folder, buildScript }) => ({ identity: name, script: scriptIn(folderFiles(folder), '.', policy), buildScript }));
  return [...locked, ...own].filter((entry) => checkedScript({ ...entry, policy }));
}

export async function verifyCargoBuildScripts({ archives, trees, policy }) {
  const findings = [];
  const unused = new Set(policy.exceptions);
  for (const entry of scriptsToCheck({ archives, trees, policy })) {
    const exception = reviewedException({ ...entry, policy });
    if (!exception) continue;
    unused.delete(exception);
    findings.push(`${entry.identity}/${entry.script.file}`);
  }
  if (unused.size > 0) throw failure(policy, `Cargo build script exception that nothing uses: ${[...unused].map((item) => `${item.package} ${item.file}`).join(', ')}`);
  return findings;
}

// Run one cargo command for every manifest and return what each printed; `label` starts the message
// when it fails.
function runCargo(repository, manifests, args, label) {
  return manifests.map((manifest) => {
    const result = spawnSync('cargo', [...args, '--manifest-path', join(repository, manifest)], { cwd: repository, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (result.status !== 0) throw new Error(`${label} failed for ${manifest}: ${result.stderr}`);
    return result.stdout;
  });
}

// `<name>@<version>` -> every locked package that has a registry checksum.
async function readLockedPackages(repository, manifests) {
  const lockedPackages = new Map();
  for (const manifest of manifests) {
    const lock = await readFile(join(repository, manifest.replace(/Cargo\.toml$/, 'Cargo.lock')), 'utf8');
    for (const block of lock.split('[[package]]').slice(1)) {
      const name = block.match(/^\s*name = "([^"]+)"/m)?.[1];
      const version = block.match(/^\s*version = "([^"]+)"/m)?.[1];
      const checksum = block.match(/^\s*checksum = "([^"]+)"/m)?.[1];
      if (name && version && checksum) lockedPackages.set(`${name}@${version}`, { name, version, checksum });
    }
  }
  return lockedPackages;
}

// Every locked package with the bytes of its cached archive (none when it is not in the cache).
async function readArchives(lockedPackages, cache) {
  const cached = (await readdir(cache, { recursive: true }).catch(() => [])).filter((path) => path.endsWith('.crate'));
  const byName = new Map(cached.map((path) => [basename(path), join(cache, path)]));
  return Promise.all([...lockedPackages.values()].map(async (locked) => {
    const path = byName.get(`${locked.name}-${locked.version}.crate`);
    return { ...locked, bytes: path && await readFile(path) };
  }));
}

// The crates of this repository, which no archive holds. A source other than a registry has no locked
// checksum, so that its build script could not be bound to reviewed bytes.
function pathCrates(packages, policy) {
  const trees = new Map();
  for (const pkg of packages) {
    if (pkg.source === null) trees.set(pkg.manifest_path, { name: pkg.name, folder: dirname(pkg.manifest_path), buildScript: buildScriptByCargo(pkg) });
    else if (!pkg.source.startsWith('registry+')) throw failure(policy, `Cargo package ${pkg.name} has an unchecked source ${pkg.source}`);
  }
  return [...trees.values()];
}

// `<name>@<version>` -> the build script that cargo names and the folder that it unpacked, for every
// package from a registry.
const registryViews = (packages) => new Map(packages.filter((pkg) => pkg.source !== null)
  .map((pkg) => [`${pkg.name}@${pkg.version}`, { buildScript: buildScriptByCargo(pkg), unpacked: dirname(pkg.manifest_path) }]));

async function main() {
  const repository = process.cwd();
  const policy = JSON.parse(await readFile(join(repository, 'verify', 'cargo-build-script-policy.json'), 'utf8'));
  const cargoHome = process.env.CARGO_HOME ?? join(process.env.HOME ?? '', '.cargo');
  const manifests = ['rust/Cargo.toml', 'native-bridge/src-tauri/Cargo.toml', 'native-bridge/host/Cargo.toml', 'native-bridge/installer/Cargo.toml'];
  runCargo(repository, manifests, ['fetch', '--locked'], 'Locked Cargo fetch');
  const archives = await readArchives(await readLockedPackages(repository, manifests), join(cargoHome, 'registry', 'cache'));
  const metadata = runCargo(repository, manifests, ['metadata', '--locked', '--offline', '--all-features', '--format-version', '1'], 'Offline Cargo analysis');
  const packages = metadata.flatMap((text) => JSON.parse(text).packages);
  const trees = pathCrates(packages, policy);
  const views = registryViews(packages);
  const seen = archives.map((archive) => ({ ...archive, ...views.get(`${archive.name}@${archive.version}`) }));
  const findings = await verifyCargoBuildScripts({ archives: seen, trees, policy });
  await writeFile(join(repository, 'build', 'verification', 'supply-chain', 'cargo-build-scripts.txt'), `${findings.join('\n')}\n`);
}

if (import.meta.main) main().catch((error) => { console.error(error.message); process.exitCode = error.exitCode ?? 2; });
