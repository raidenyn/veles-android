import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { verifyCargoBuildScripts, withoutComments } from '../check-cargo-build-scripts.mjs';
import { lifecycleHooks, verifyNpmInstallScripts } from '../check-npm-install-scripts.mjs';
import { crate } from './tar-fixture.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex');

// One locked package with the install mark. `scripts` and `files` are what it holds, `reviewed` the hooks
// of its policy entry (none when it is null).
async function npmFixture({
  scripts = { install: 'node install.js' }, files = {}, manifest = {}, source = 'console.log("verified")',
  reviewed = { install: 'node install.js' },
} = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'veles-install-script-'));
  const packageDirectory = join(directory, 'node_modules', 'fixture');
  await mkdir(packageDirectory, { recursive: true });
  const contents = { 'install.js': source, 'package.json': JSON.stringify({ name: 'fixture', version: '1.0.0', scripts, ...manifest }), ...files };
  for (const [name, text] of Object.entries(contents)) await writeFile(join(packageDirectory, name), text);
  await writeFile(join(directory, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: {
    'node_modules/fixture': { version: '1.0.0', integrity: 'sha512-fixture', hasInstallScript: true },
  } }));
  const policy = { policyPath: 'test-policy.json', exceptions: reviewed ? [{
    project: 'fixture-project', package: 'fixture', version: '1.0.0', integrity: 'sha512-fixture', hooks: reviewed,
    referencedFile: 'install.js', referencedFileSha256: hash('console.log("verified")'),
  }] : [] };
  return { directory, policy };
}

const inspect = async (options) => {
  const { directory, policy } = await npmFixture(options);
  return verifyNpmInstallScripts({ root: directory, project: 'fixture-project', policy });
};

test('accepts only the exact reviewed lifecycle hooks and referenced bytes', async () => {
  await assert.doesNotReject(inspect());
});

test('rejects a changed command, changed script bytes, or an unlisted package', async () => {
  for (const options of [{ scripts: { install: 'node changed.js' } }, { source: 'console.log("changed")' }, { reviewed: null }]) {
    await assert.rejects(inspect(options), /test-policy\.json/);
  }
});

test('a hook that nobody reviewed fails beside a reviewed one', async () => {
  await assert.rejects(inspect({ scripts: { install: 'node install.js', postinstall: 'node more.js' } }), /fixture@1\.0\.0[\s\S]*postinstall/);
  await assert.rejects(inspect({ scripts: { preinstall: 'node first.js', install: 'node install.js' } }), /preinstall/);
});

test('a reviewed hook that is gone fails', async () => {
  await assert.rejects(inspect({ reviewed: { install: 'node install.js', postinstall: 'node more.js' } }), /postinstall/);
});

test('a marked package without a hook needs an entry all the same', async () => {
  await assert.doesNotReject(inspect({ scripts: { test: 'node test.js' }, reviewed: {} }));
  await assert.rejects(inspect({ scripts: {}, reviewed: null }), /fixture@1\.0\.0/);
});

test('the implicit native build of npm is a hook', () => {
  const gyp = { install: 'node-gyp rebuild' };
  assert.deepEqual(lifecycleHooks({ gypfile: true }), gyp);
  assert.deepEqual(lifecycleHooks({}, true), gyp);
  assert.deepEqual(lifecycleHooks({ scripts: { postinstall: 'x' } }, true), { ...gyp, postinstall: 'x' });
  assert.deepEqual(lifecycleHooks({ scripts: { preinstall: 'x' } }, true), { preinstall: 'x' });
  assert.deepEqual(lifecycleHooks({ scripts: { install: 'x', test: 'y' } }, true), { install: 'x' });
  assert.deepEqual(lifecycleHooks({ gypfile: false }, true), {});
  assert.deepEqual(lifecycleHooks({}), {});
});

test('a binding.gyp in the package is the implicit hook', async () => {
  await assert.rejects(inspect({ scripts: {}, files: { 'binding.gyp': '{}' }, reviewed: {} }), /node-gyp rebuild/);
});

const cargoPolicy = (...exceptions) => ({ policyPath: 'cargo-policy.json', exceptions });
const DOWNLOAD = 'fn main() { std::process::Command::new("curl").arg("https://example.test/x"); }\n';

// One locked crate from its archive; `manifest` is added to the `[package]` table of its Cargo.toml.
function locked(files, { manifest = '', name = 'fixture' } = {}) {
  const bytes = crate(`${name}-1.0.0`, { 'Cargo.toml': `[package]\nname = "${name}"\nversion = "1.0.0"\n${manifest}\n[dependencies]\n`, ...files });
  return { name, version: '1.0.0', checksum: hash(bytes), bytes };
}

const check = (archive, policy = cargoPolicy(), trees = []) => verifyCargoBuildScripts({ archives: archive ? [archive] : [], trees, policy });

test('reads the build script under the name the crate gives it', async () => {
  const archive = locked({ 'src-rs/build.rs': DOWNLOAD }, { manifest: 'build = "src-rs/build.rs"' });
  await assert.rejects(check(archive), /fixture@1\.0\.0\/src-rs\/build\.rs[\s\S]*cargo-policy\.json/);
});

test('a crate that switches its build script off has none', async () => {
  await assert.doesNotReject(check(locked({ 'build.rs': DOWNLOAD }, { manifest: 'build = false' })));
});

test('without a build key, a build.rs that is there is read', async () => {
  await assert.rejects(check(locked({ 'build.rs': DOWNLOAD })), /fixture@1\.0\.0\/build\.rs/);
  await assert.doesNotReject(check(locked({ 'src/lib.rs': DOWNLOAD })));
});

test('a text of the description is not the build key', async () => {
  const manifest = 'description = """\n[x]\nbuild = false\n"""';
  await assert.rejects(check(locked({ 'build.rs': DOWNLOAD }, { manifest })), /build\.rs/);
});

test('a named script that is missing and a build value that cannot be read fail', async () => {
  await assert.rejects(check(locked({}, { manifest: 'build = "gone.rs"' })), /gone\.rs/);
  await assert.rejects(check(locked({ 'a.rs': '' }, { manifest: 'build = ["a.rs"]' })), /cargo-policy\.json/);
});

test('a wrong checksum or a missing archive fails before a script is read', async () => {
  const archive = locked({ 'build.rs': 'fn main() {}' });
  await assert.rejects(check({ ...archive, checksum: 'other' }), /archive fixture@1\.0\.0/);
  await assert.rejects(check({ ...archive, bytes: undefined }), /archive fixture@1\.0\.0/);
});

test('a web address in a comment is not a download', async () => {
  const script = '// https://a.test\n/// see https://b.test\n/* https://c.test\n /* nested */ curl */\nfn main() {}\n';
  await assert.doesNotReject(check(locked({ 'build.rs': script })));
});

test('comment signs inside literals open no comment', async () => {
  const scripts = String.raw`let a = "/*"; get("https://x.test"); // */
let a = "\"/*"; get("https://x.test"); /* */
let a = r#"say "/*" now"#; get("https://x.test"); /* */
let a = br"\"; get("https://x.test");
let q = '"'; let a = "/*"; get("https://x.test");
let q = '\''; let a = "/*"; get("https://x.test");
fn f<'a>(x: &'a str) {} let u = "//"; get("https://x.test");`.split('\n');
  for (const script of scripts) {
    await assert.rejects(check(locked({ 'build.rs': script })), /Suspicious/, script);
  }
  assert.doesNotMatch(withoutComments(`let a = '"'; // https://x.test`), /https/);
  assert.match(withoutComments('r#"x /* "# https://x.test'), /https/);
});

test('an exception holds for one package checksum, file and hash, and an unused one fails', async () => {
  const archive = locked({ 'build.rs': DOWNLOAD });
  const exception = { packageChecksum: archive.checksum, file: 'build.rs', sha256: hash(DOWNLOAD), reason: 'reviewed' };
  assert.deepEqual(await check(archive, cargoPolicy(exception)), ['fixture@1.0.0/build.rs']);
  for (const change of [{ packageChecksum: 'x' }, { file: 'other.rs' }, { sha256: 'x' }]) {
    await assert.rejects(check(archive, cargoPolicy({ ...exception, ...change })), /Suspicious/);
  }
  await assert.rejects(check(null, cargoPolicy(exception)), /exception/i);
  await assert.rejects(check(locked({ 'build.rs': 'fn main() {}' }), cargoPolicy(exception)), /exception/i);
});

test('the build script of a crate of this repository is read from its folder', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'veles-path-crate-'));
  await writeFile(join(folder, 'Cargo.toml'), '[package]\nname = "own"\nversion = "1.0.0"\n');
  const trees = [{ name: 'own', folder }];
  await assert.doesNotReject(check(null, cargoPolicy(), trees));
  await writeFile(join(folder, 'build.rs'), DOWNLOAD);
  await assert.rejects(check(null, cargoPolicy(), trees), /own\/build\.rs/);
});

test('acquires optional npm tarballs online-without-scripts then verifies lockfile integrity', async () => {
  const source = await readFile(join(import.meta.dirname, '..', 'check-npm-install-scripts.mjs'), 'utf8');
  // Acquisition is the networked phase: `npm pack` must NOT use --offline,
  // because a macOS-only optional dep (fsevents) is never installed by
  // `npm ci` on a Linux CI host and would fail with ENOTCACHED. The plan's
  // "offline product packaging after acquisition" boundary lets us fetch
  // the locked tarball here.
  assert.match(source, /npm',\s*\['pack',\s*'--ignore-scripts',\s*'--pack-destination'/);
  assert.doesNotMatch(source, /'pack',\s*'--ignore-scripts',\s*'--offline'/, 'optional tarball acquisition must not require the package to be cached offline');
  // The sha512 integrity check is the security gate that binds the fetched
  // bytes to the lockfile, so the network fetch is safe.
  assert.match(source, /algorithm !== 'sha512' \|\| createHash\(algorithm\)\.update\(bytes\)\.digest\('base64'\) !== expected/);
});
