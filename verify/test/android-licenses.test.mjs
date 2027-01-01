// D.sbom and D.licences for the Android app: what fails when the list or the policy is broken.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { allowedLicences, directDependencyProblems, licenceProblems } from '../check-android-licenses.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const allowed = new Set(['Apache-2.0', 'MIT']);
const policy = { names: { 'The Apache Software License, Version 2.0': 'Apache-2.0', 'GPL v2': 'GPL-2.0-only' }, exceptions: [] };
const purl = 'pkg:maven/com.example/lib@1.0';
const bom = (licenses) => ({ components: [{ purl, ...(licenses === null ? {} : { licenses }) }] });
const named = (name) => ({ license: { name } });

test('an allowed licence with a reviewed name passes', () => {
  assert.deepEqual(licenceProblems(bom([named('The Apache Software License, Version 2.0')]), policy, allowed), []);
});

test('a component without a licence, with an unknown name or with a licence that is not allowed fails', () => {
  assert.deepEqual(licenceProblems(bom(null), policy, allowed), [`${purl}: no licence is declared`]);
  assert.deepEqual(licenceProblems(bom([]), policy, allowed), [`${purl}: no licence is declared`]);
  assert.deepEqual(licenceProblems(bom([named('Apache-ish')]), policy, allowed), [`${purl}: unknown licence name "Apache-ish"`]);
  assert.deepEqual(licenceProblems(bom([named('GPL v2')]), policy, allowed), [`${purl}: GPL-2.0-only is not allowed by licenses.toml`]);
  assert.deepEqual(licenceProblems(bom([named('The Apache Software License, Version 2.0'), named('GPL v2')]), policy, allowed),
    [`${purl}: GPL-2.0-only is not allowed by licenses.toml`]);
});

test('an exception is one component with an allowed licence and a reason', () => {
  const exception = (over) => ({ ...policy, exceptions: [{ purl, license: 'MIT', reason: 'read in its repository', ...over }] });
  assert.deepEqual(licenceProblems(bom(null), exception(), allowed), []);
  assert.deepEqual(licenceProblems(bom(null), exception({ license: 'GPL-2.0-only' }), allowed), [`${purl}: GPL-2.0-only is not allowed by licenses.toml`]);
  assert.deepEqual(licenceProblems(bom(null), exception({ reason: ' ' }), allowed), [`exception ${purl}: a reason is required`]);
  assert.deepEqual(licenceProblems({ components: [] }, exception(), allowed), [`exception ${purl}: the component is not in the list`]);
});

test('the allowed set is the one of licenses.toml', async () => {
  const set = await allowedLicences(repository);
  assert.ok(set.has('Apache-2.0') && set.has('MPL-2.0'));
  assert.ok(!set.has('GPL-2.0-only'));
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'veles-android-sbom-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'android', 'app'), { recursive: true });
  await mkdir(join(root, 'android', 'gradle'), { recursive: true });
  await writeFile(join(root, 'android', 'gradle', 'libs.versions.toml'),
    '[libraries]\nandroidx-core-ktx = { module = "androidx.core:core-ktx", version = "1" }\nrunner = "androidx.test:runner:1"\n');
  await writeFile(join(root, 'android', 'app', 'build.gradle.kts'),
    'dependencies {\n    implementation(libs.androidx.core.ktx)\n    testImplementation(libs.runner)\n}\n');
  return root;
}

test('the list holds every library that the app declares for a release', async (t) => {
  const root = await fixture(t);
  const listed = { components: [{ purl: 'pkg:maven/androidx.core/core-ktx@1' }] };
  assert.deepEqual(await directDependencyProblems(root, listed), []);
  assert.deepEqual(await directDependencyProblems(root, { components: [] }), ['androidx.core:core-ktx is declared but not in the list']);
});

for (const line of [
  'implementation(files("libs/a.jar"))',
  'implementation(fileTree("libs"))',
  'implementation(project(":other"))',
  'releaseImplementation(libs.androidx.core.ktx)',
  'runtimeOnly("com.example:lib:1")',
  'api(libs.androidx.core.ktx)',
  '"implementation"(libs.androidx.core.ktx)',
  'add("implementation", files("a.aar"))',
  'coreLibraryDesugaring(libs.androidx.core.ktx)',
  'constraints { implementation(files("a.jar")) }',
]) {
  test(`${line} fails the check`, async (t) => {
    const root = await fixture(t);
    await writeFile(join(root, 'android', 'app', 'build.gradle.kts'), `dependencies {\n    ${line}\n}\n`);
    await assert.rejects(directDependencyProblems(root, { components: [] }), /cannot read/);
  });
}

test('the app build file still declares libraries that this check can read', async () => {
  const problems = await directDependencyProblems(repository, { components: [] });
  assert.ok(problems.length > 20, `${problems.length}`);
  assert.ok(problems.includes('com.google.dagger:hilt-android is declared but not in the list'));
});

// The task itself needs a Gradle build, which these tests do not run.
test('the SBOM task refuses an unresolved dependency and a POM with a DTD', async () => {
  const build = await readFile(join(repository, 'android', 'app', 'build.gradle.kts'), 'utf8');
  assert.match(build, /check\(unresolved\.isEmpty\(\)\)/);
  assert.ok(build.includes('features/disallow-doctype-decl", true)'));
});
