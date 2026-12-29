import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { tarFiles } from './lib/tar.mjs';

const sha256 = (contents) => createHash('sha256').update(contents).digest('hex');

async function optionalTarball(packageName, version, integrity) {
  const directory = await mkdtemp(join(tmpdir(), 'veles-npm-tarball-'));
  try {
    // Acquisition phase: fetch the locked optional tarball (e.g. the macOS-only
    // fsevents optional dep) so the supply-chain verifier does not require it
    // to already be in the local npm cache. On a Linux CI host, `npm ci` does
    // not download fsevents at all, so an `--offline` pack would fail with
    // ENOTCACHED. `--ignore-scripts` keeps the acquisition safe (no lifecycle
    // scripts run); the sha512 integrity check below is the security gate that
    // binds the fetched bytes to the lockfile, so allowing the network fetch
    // here is consistent with the plan's "offline product packaging after
    // acquisition" boundary.
    const packed = spawnSync('npm', ['pack', '--ignore-scripts', '--pack-destination', directory, `${packageName}@${version}`], { encoding: 'utf8' });
    if (packed.status !== 0) throw new Error(`Cannot acquire locked optional package ${packageName}@${version}: ${packed.stderr}`);
    const tarball = join(directory, (await readdir(directory))[0]);
    const bytes = await readFile(tarball);
    const [algorithm, expected] = integrity.split('-', 2);
    if (algorithm !== 'sha512' || createHash(algorithm).update(bytes).digest('base64') !== expected) {
      throw new Error(`Integrity mismatch for optional package ${packageName}@${version}`);
    }
    return tarFiles(gunzipSync(bytes));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function failure(policy, message) {
  const error = new Error(`${message}; policy: ${policy.policyPath}`);
  error.exitCode = 1;
  return error;
}

const HOOKS = ['preinstall', 'install', 'postinstall'];

// The hooks that npm runs when it installs the package. A package with native sources and neither of the
// first two gets a build that npm adds itself.
export function lifecycleHooks(pkg, hasBindingGyp = false) {
  const scripts = pkg.scripts ?? {};
  const hooks = Object.fromEntries(HOOKS.filter((hook) => scripts[hook] !== undefined).map((hook) => [hook, scripts[hook]]));
  const native = pkg.gypfile !== false && (pkg.gypfile || hasBindingGyp);
  if (native && !hooks.install && !hooks.preinstall) hooks.install = 'node-gyp rebuild';
  return hooks;
}

// The hooks whose command is not the reviewed one, on either side.
const changedHooks = (hooks, reviewed) => HOOKS.filter((hook) => hooks[hook] !== reviewed[hook]);

const describe = (hooks, names) => names.map((hook) => `${hook}: ${hooks[hook] ?? '(gone)'}`).join(', ');

// The manifest of a locked package and a reader for its files: the installed copy, or for an optional
// package that is not installed here, its locked tarball.
async function readLifecyclePackage({ root, path, entry, policy }) {
  const packagePath = join(root, path);
  try {
    const pkg = JSON.parse(await readFile(join(packagePath, 'package.json'), 'utf8'));
    return { pkg, fileBytes: async (file) => readFile(join(packagePath, file)), bindingGyp: existsSync(join(packagePath, 'binding.gyp')) };
  } catch {
    if (!entry.optional) throw failure(policy, `Cannot inspect lifecycle package ${path}@${entry.version}`);
    const files = await optionalTarball(path.replace(/^node_modules\//, ''), entry.version, entry.integrity);
    const pkg = JSON.parse((files.get('package/package.json') ?? files.get('package.json'))?.toString('utf8') ?? '');
    const fileBytes = async (file) => files.get(`package/${file}`) ?? files.get(file) ?? Buffer.alloc(0);
    return { pkg, fileBytes, bindingGyp: files.has('package/binding.gyp') || files.has('binding.gyp') };
  }
}

// The reviewed entry of a marked package, which has to name its integrity and every hook it has.
function reviewedEntry({ reviewed, pkg, entry, hooks, policy }) {
  const identity = `${pkg.name}@${entry.version}`;
  const exception = reviewed.find((item) => item.package === pkg.name && item.version === entry.version);
  if (!exception || exception.integrity !== entry.integrity) {
    throw failure(policy, `Unreviewed or changed package with an install mark ${identity}: ${describe(hooks, Object.keys(hooks))}`);
  }
  const changed = changedHooks(hooks, exception.hooks);
  if (changed.length > 0) throw failure(policy, `Unreviewed or changed lifecycle hooks of ${identity}: ${describe(hooks, changed)}`);
  return exception;
}

export async function verifyNpmInstallScripts({ root, project, policy }) {
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
  const reviewed = policy.exceptions.filter((entry) => entry.project.split(',').includes(project));
  const reviewedKeys = new Set(reviewed.map((entry) => `${entry.package}@${entry.version}`));
  const findings = [];
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!entry.hasInstallScript) continue;
    const { pkg, fileBytes, bindingGyp } = await readLifecyclePackage({ root, path, entry, policy });
    // npm also marks a package that has no hook, so every marked package needs a reviewed entry.
    const hooks = lifecycleHooks(pkg, bindingGyp);
    const exception = reviewedEntry({ reviewed, pkg, entry, hooks, policy });
    const bytes = await fileBytes(exception.referencedFile);
    if (sha256(bytes) !== exception.referencedFileSha256) {
      throw failure(policy, `Changed lifecycle file ${pkg.name}@${entry.version}:${exception.referencedFile}`);
    }
    findings.push(`${pkg.name}@${entry.version} ${JSON.stringify(hooks)} ${exception.referencedFile}`);
    reviewedKeys.delete(`${pkg.name}@${entry.version}`);
  }
  if (reviewedKeys.size > 0) throw failure(policy, `Reviewed lifecycle package missing from lockfile: ${[...reviewedKeys].join(', ')}`);
  return findings;
}

async function main() {
  const repository = process.cwd();
  const policy = JSON.parse(await readFile(join(repository, 'verify', 'install-script-policy.json'), 'utf8'));
  const reports = join(repository, 'build', 'verification', 'supply-chain');
  const results = [];
  for (const project of ['web-extension', 'native-bridge', 'protocol']) {
    const findings = await verifyNpmInstallScripts({ root: join(repository, project), project, policy });
    results.push(`${project}\n${findings.join('\n')}\n`);
  }
  await writeFile(join(reports, 'npm-install-scripts.txt'), results.join('\n'));
}

if (import.meta.main) main().catch((error) => { console.error(error.message); process.exitCode = error.exitCode ?? 2; });
