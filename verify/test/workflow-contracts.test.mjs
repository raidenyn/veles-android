import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = new URL('../..', import.meta.url);
const repository = fileURLToPath(root);

async function workflow(name) {
  return readFile(new URL(`.github/workflows/${name}`, root), 'utf8');
}

async function workflowFiles() {
  const entries = await readdir(new URL('.github/workflows', root), { withFileTypes: true });
  return entries.filter((entry) => entry.isFile() && entry.name.endsWith('.yml')).map((entry) => entry.name);
}

// Reviewed immutable action pins (Task 12 brief). Every non-local `uses:` must
// reference the exact 40-hex SHA followed by a `# vN` version comment.
const ACTION_PINS = {
  'actions/checkout': { sha: '3d3c42e5aac5ba805825da76410c181273ba90b1', version: 'v7' },
  'actions/setup-java': { sha: 'b6effb05e454b25005698d916606bdc6ffcbf961', version: 'v5' },
  'gradle/actions/setup-gradle': { sha: '4733eaac7c1b0da527e4206b7671e0061de1ce37', version: 'v6' },
  'actions/cache': { sha: 'caa296126883cff596d87d8935842f9db880ef25', version: 'v5' },
  'actions/upload-artifact': { sha: '043fb46d1a93c77aae656e7c1c64a875d1fc6a0a', version: 'v7' },
  'actions/download-artifact': { sha: '37930b1c2abaa49bbe596cd826c3c89aef350131', version: 'v7' },
  // Verified against the upstream v6 tag (git/ref/tags/v6 -> this commit) on 2026-11-01.
  'actions/setup-python': { sha: 'ece7cb06caefa5fff74198d8649806c4678c61a1', version: 'v6' },
  'actions/setup-node': { sha: '249970729cb0ef3589644e2896645e5dc5ba9c38', version: 'v6' },
  'actions/attest-build-provenance': { sha: '43d14bc2b83dec42d39ecae14e916627a18bb661', version: 'v3' },
  'reactivecircus/android-emulator-runner': { sha: '4c44018e59b437e86cdfc41da381398f93ed8808', version: 'v2' },
  'actions/configure-pages': { sha: '983d7736d9b0ae728b81ab479565c72886d7745b', version: 'v5' },
  'actions/upload-pages-artifact': { sha: '7b1f4a764d45c48632c6b24a0339c27f5614fb0b', version: 'v4' },
  'actions/deploy-pages': { sha: 'd6db90164ac5ed86f2b6aed7e0febac5b3c0c03e', version: 'v4' },
};

const SETUP_JAVA = 'actions/setup-java@b6effb05e454b25005698d916606bdc6ffcbf961 # v5';

// Azul Zulu first; Eclipse Temurin only when Zulu failed. Written out in each job: a local action would
// run code from the checked-out commit in the release builders.
const JDK_STEPS = `      - id: zulu
        continue-on-error: true
        uses: ${SETUP_JAVA}
        with:
          distribution: zulu
          java-version-file: .java-version
      - if: steps.zulu.outcome == 'failure'
        uses: ${SETUP_JAVA}
        with:
          distribution: temurin
          java-version-file: .java-version
`;

function escapeRegexp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function usesReferences(source) {
  const refs = [];
  for (const line of source.split('\n')) {
    const entry = mappingEntry(line);
    if (entry?.key === 'uses') refs.push(entry.value.trim());
    for (const value of flowValues(line, 'uses')) refs.push(value.trim());
  }
  return refs;
}

function assertActionsPinned(source, name) {
  const refs = usesReferences(source);
  assert.ok(refs.length > 0, `${name} must declare at least one uses: reference`);
  for (const ref of refs) {
    if (ref.startsWith('./')) continue; // repository-local reusable workflows are exempt
    const match = ref.match(/^([^@]+)@([0-9a-f]{40})(?:\s+#\s*(v\d+))?$/);
    assert.ok(match, `${name} uses "${ref}" which must be <owner>/<repo>@<40-hex SHA> # vN`);
    const [, action, sha, version] = match;
    const pin = ACTION_PINS[action];
    assert.ok(pin, `${name} uses "${ref}" whose action ${action} is not in the reviewed pin snapshot`);
    assert.equal(sha, pin.sha, `${name} uses "${ref}" which must pin ${action} to the reviewed SHA ${pin.sha}`);
    assert.equal(version, pin.version, `${name} uses "${ref}" which must carry the # ${pin.version} comment`);
  }
}

function callerJobKeys(source) {
  // Caller jobs reuse ./.github/workflows/*.yml; collect their top-level job keys.
  const jobs = {};
  let currentJob = null;
  let inJobsBlock = false;
  for (const line of source.split('\n')) {
    if (/^(?:on|jobs):\s*$/.test(line)) {
      inJobsBlock ||= line.startsWith('jobs:');
      currentJob = null;
      continue;
    }
    if (!inJobsBlock) continue;
    const jobMatch = line.match(/^  ([A-Za-z0-9_-]+):\s*$/);
    if (jobMatch) {
      currentJob = jobMatch[1];
      jobs[currentJob] = new Set();
      continue;
    }
    // Top-level keys within a job sit at indent 4 (job key is at indent 2).
    const entry = currentJob && mappingEntry(line);
    if (entry?.indent === 4) jobs[currentJob].add(entry.key);
  }
  for (const key of Object.keys(jobs)) jobs[key] = [...jobs[key]];
  return jobs;
}

function mappingEntry(line) {
  const match = line.match(/^([ \t]*)(?:-\s+)?(?:"([^"]+)"|'([^']+)'|([A-Za-z][A-Za-z0-9_-]*))\s*:\s*(.*)$/);
  if (!match) return null;
  return { indent: match[1].length, key: match[2] ?? match[3] ?? match[4], value: match[5] };
}

function skipWhile(line, index, pattern) {
  while (pattern.test(line[index] ?? '')) index += 1;
  return index;
}

// The quoted or plain key at `index` with its colon: its name and the index after the colon, or null.
function flowKey(line, index) {
  const match = line.slice(index).match(/^(?:"([^"]*)"|'([^']*)'|([A-Za-z][A-Za-z0-9_-]*))\s*:/);
  return match && { name: match[1] ?? match[2] ?? match[3], end: index + match[0].length };
}

const FLOW_DEPTH = { '{': 1, '}': -1 };

// The index of the comma or closing brace that ends the flow value at `index`, or the end of the line.
function flowValueEnd(line, index) {
  let quote = null;
  let depth = 1;
  for (; index < line.length; index += 1) {
    const character = line[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === ',' && depth === 1) break;
    if (character === '"' || character === "'") quote = character;
    depth += FLOW_DEPTH[character] ?? 0;
    if (depth === 0) break;
  }
  return index;
}

// Values of the wanted key in the flow mapping whose content starts at `index`.
function flowMappingValues(line, index, wantedKey) {
  const values = [];
  while (index < line.length) {
    const key = flowKey(line, skipWhile(line, index, /[\s,]/));
    if (!key) break;
    const valueStart = skipWhile(line, key.end, /\s/);
    const valueEnd = flowValueEnd(line, valueStart);
    if (key.name === wantedKey) values.push(line.slice(valueStart, valueEnd).trim());
    if (line[valueEnd] !== ',') break;
    index = valueEnd + 1;
  }
  return values;
}

function flowValues(line, wantedKey) {
  const values = [];
  for (let start = line.indexOf('{'); start !== -1; start = line.indexOf('{', start + 1)) {
    values.push(...flowMappingValues(line, start + 1, wantedKey));
  }
  return values;
}

function steps(source) {
  const result = [];
  let step = [];
  for (const line of source.split('\n')) {
    if (/^[ \t]*-\s/.test(line) && step.length > 0) {
      result.push(step);
      step = [];
    }
    step.push(line);
  }
  if (step.length > 0) result.push(step);
  return result;
}

function isUploadArtifact(value) {
  return /^['"]?actions\/upload-artifact@/.test(value?.trim() ?? '');
}

// Reviewed input allowlists for the pinned artifact actions. `actions/
// download-artifact` has NO `if-no-files-found` input (that belongs to
// upload-artifact); downloading a missing named artifact fails on its own.
// Every `with:` key declared next to these actions must appear here, so an
// unknown input fails loudly instead of being silently ignored by the action.
const ARTIFACT_ACTION_INPUTS = {
  'actions/upload-artifact': ['name', 'path', 'if-no-files-found', 'retention-days', 'compression-level', 'include-hidden-files'],
  'actions/download-artifact': ['name', 'pattern', 'path', 'merge-multiple', 'run-id', 'github-token'],
};

function stepUses(step) {
  return step.flatMap((line) => {
    const entry = mappingEntry(line);
    return [entry?.key === 'uses' ? entry.value : null, ...flowValues(line, 'uses')];
  }).filter((value) => value !== null).map((value) => value.trim());
}

function stepWithKeys(step) {
  const withIndex = step.findIndex((line) => {
    const entry = mappingEntry(line);
    return entry?.key === 'with' && entry.value.trim() === '';
  });
  if (withIndex === -1) return null;
  const withIndent = mappingEntry(step[withIndex]).indent;
  const keys = [];
  for (let index = withIndex + 1; index < step.length; index += 1) {
    const line = step[index];
    if (line.trim() && line.match(/^\s*/)[0].length <= withIndent) break;
    const entry = mappingEntry(line);
    if (entry && entry.indent === withIndent + 2) keys.push(entry.key);
  }
  return keys;
}

function uploadPaths(source, name) {
  const uploads = steps(source).filter((step) => {
    const uses = step.flatMap((line) => {
      const entry = mappingEntry(line);
      return [entry?.key === 'uses' ? entry.value : null, ...flowValues(line, 'uses')];
    });
    return uses.some(isUploadArtifact);
  });
  assert.ok(uploads.length > 0, `${name} must upload an artifact`);
  return uploads.map((step, index) => {
    const pathIndex = step.findIndex((line) => mappingEntry(line)?.key === 'path');
    assert.notEqual(pathIndex, -1, `${name} upload ${index + 1} must declare explicit upload paths`);
    const path = mappingEntry(step[pathIndex]);
    if (path.value.startsWith('|')) {
      const paths = [];
      for (let lineIndex = pathIndex + 1; lineIndex < step.length; lineIndex += 1) {
        const line = step[lineIndex];
        if (line.trim() && line.match(/^\s*/)[0].length <= path.indent) break;
        if (line.trim()) paths.push(line.trim());
      }
      return paths;
    }
    return [path.value.trim()];
  });
}

function assertExactUploadPaths(source, name, expected) {
  assert.deepEqual(uploadPaths(source, name), [expected], `${name} must have exactly one upload with only the allowed paths`);
}

function runCommands(source) {
  const lines = source.split('\n');
  const commands = [];
  for (let index = 0; index < lines.length; index += 1) {
    const flowRuns = flowValues(lines[index], 'run');
    if (flowRuns.length > 0) {
      commands.push(...flowRuns);
      continue;
    }
    const entry = mappingEntry(lines[index]);
    if (entry?.key !== 'run') continue;
    let command = entry.value;
    if (/^[>|]/.test(command)) {
      while (index + 1 < lines.length) {
        const next = lines[index + 1];
        if (next.trim() && next.match(/^\s*/)[0].length <= entry.indent) break;
        command += `\n${next}`;
        index += 1;
      }
    }
    commands.push(command);
  }
  return commands;
}

function assertNoSecretRunInterpolation(source, name) {
  for (const command of runCommands(source)) {
    assert.doesNotMatch(command, /\$\{\{\s*secrets\./, `${name} run commands must not interpolate secrets`);
  }
}

function assertReusableWorkflow(source, name) {
  assert.match(source, /workflow_call:/, `${name} must be reusable`);
  assert.match(source, /commit-sha:[\s\S]*?required:\s*true/, `${name} must require the source commit`);
  assert.match(source, /artifact-name:[\s\S]*?required:\s*true/, `${name} must require an artifact name`);
  const lines = source.split('\n');
  const permissions = lines.flatMap((line, index) => {
    const entry = mappingEntry(line);
    return entry?.key === 'permissions' ? [{ ...entry, index }] : [];
  });
  assert.equal(permissions.length, 1, `${name} must declare permissions exactly once without job overrides`);
  assert.equal(permissions[0].indent, 0, `${name} permissions must be declared at workflow scope`);
  assert.equal(permissions[0].value, '', `${name} permissions must use a block mapping`);
  const permissionValues = [];
  for (let index = permissions[0].index + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() && line.match(/^\s*/)[0].length <= permissions[0].indent) break;
    const entry = mappingEntry(line);
    if (entry && entry.indent > permissions[0].indent) permissionValues.push(`${entry.key}: ${entry.value}`.trim());
  }
  assert.deepEqual(permissionValues, ['contents: read'], `${name} must use only read-only contents permission`);
  assert.match(source, /runs-on:\s*ubuntu-latest/, `${name} must run on Linux`);
  assert.doesNotMatch(source, /verify\/verify-all\.sh/, `${name} must invoke only its component verifier`);
  assertNoSecretRunInterpolation(source, name);
  const uploads = steps(source).filter((step) => step.some((line) => {
    const entry = mappingEntry(line);
    return (entry?.key === 'uses' && isUploadArtifact(entry.value)) || flowValues(line, 'uses').some(isUploadArtifact);
  }));
  assert.ok(uploads.length > 0, `${name} must upload an artifact`);
  for (const upload of uploads) {
    assert.ok(upload.some((line) => mappingEntry(line)?.key === 'path'), `${name} must give every artifact upload an explicit path`);
    assert.ok(upload.some((line) => mappingEntry(line)?.key === 'retention-days' && /^\d+$/.test(mappingEntry(line).value)), `${name} must retain every artifact upload`);
  }
}

test('Android workflow builds one release variant and stages its APK, mapping, and checksums', async () => {
  const source = await workflow('build-android.yml');
  assertReusableWorkflow(source, 'build-android.yml');
  assert.doesNotMatch(source, /^\s*secrets:/m, 'Android workflow must declare no secrets block');
  assert.doesNotMatch(source, /KEYSTORE|VELES_KEY|\$\{\{\s*secrets\./, 'Android workflow must carry no signing material');
  assert.doesNotMatch(source, /release-evidence-artifact-name/, 'Android workflow must drop the release-evidence artifact input');
  assert.match(source, /artifact-name:[\s\S]*?default:\s*android-release/, 'Android artifact name must default to the neutral android-release');
  assert.match(source, /version-tag:\s*\n\s*required:\s*false\s*\n\s*type:\s*string/, 'Android workflow must accept an optional string version-tag');
  assertNoSecretRunInterpolation(source, 'build-android.yml');
  assert.equal((source.match(/\.\/gradlew assembleRelease/g) ?? []).length, 1, 'Android workflow must declare exactly one assembly step');
  const tagStep = source.slice(source.indexOf('- name: Create local version tag'), source.indexOf('- name: Build unsigned release APK'));
  assert.match(tagStep, /if:\s*inputs\.version-tag != ''/, 'version tag must be created only when requested');
  assert.match(tagStep, /VERSION_TAG:\s*\$\{\{ inputs\.version-tag \}\}/, 'version tag must reach the shell through env');
  assert.match(tagStep, /git tag "\$VERSION_TAG" "\$COMMIT"/, 'version tag must be created locally on the checked-out commit');
  assert.doesNotMatch(tagStep.split('run:')[1], /\$\{\{/, 'version tag script must not interpolate expressions');
  assert.doesNotMatch(source, /git push/, 'Android workflow must never push');
  const versionStep = source.slice(source.indexOf('- name: Assert derived version matches'), source.indexOf('- name: Verify APK JNI allow-list'));
  assert.match(versionStep, /if:\s*inputs\.version-tag != ''/, 'version assertion must run only when a tag is requested');
  assert.doesNotMatch(versionStep.split('run:')[1], /\$\{\{/, 'version assertion script must not interpolate expressions');
  assert.match(versionStep, /:app:androidGitVersion/, 'version assertion must read androidGitVersion');
  assert.match(versionStep, /\$\{VERSION_TAG#android-v\}/, 'version assertion must strip the android-v prefix');
  const jniStep = source.slice(source.indexOf('- name: Verify APK JNI allow-list'), source.indexOf('- name: Stage release APK, mapping, and checksums'));
  assert.match(jniStep, /APK="android\/app\/build\/outputs\/apk\/release\/app-release-unsigned\.apk"/, 'JNI validation must select the unsigned APK from android/');
  assert.match(jniStep, /rust\/scripts\/verify-apk-jni\.sh "\$APK"/, 'JNI allow-list must run against the unsigned APK');
  // No Docker reference rebuild and no canonical unsigned export.
  assert.doesNotMatch(source, /verify\/verify\.sh/, 'Android workflow must not run the Docker reference rebuild');
  assert.doesNotMatch(source, /build\/verification\/android\/app-release-unsigned\.apk/, 'Android workflow must not export a canonical unsigned APK');
  // Staging: the actual APK, the mapping, and SHA256SUMS travel together.
  const stageStep = source.slice(source.indexOf('- name: Stage release APK, mapping, and checksums'), source.indexOf('- uses: actions/upload-artifact'));
  assert.match(stageStep, /APK="app-release-unsigned\.apk"/, 'staging must select the unsigned APK');
  assert.doesNotMatch(stageStep, /app-release\.apk/, 'staging must not name a signed APK');
  assert.match(stageStep, /cp "android\/app\/build\/outputs\/apk\/release\/\$APK" "build\/verification\/android-release\/\$APK"/, 'Android workflow must stage the actual release APK under its selected name');
  assert.match(stageStep, /cp android\/app\/build\/outputs\/mapping\/release\/mapping\.txt build\/verification\/android-release\/mapping\.txt/, 'Android workflow must stage the mapping');
  assert.match(stageStep, /sha256sum "\$APK" mapping\.txt > SHA256SUMS/, 'Android workflow must stage SHA256SUMS over the APK and mapping');
  assert.match(source, /name:\s*\$\{\{ inputs\.artifact-name \}\}/, 'Android workflow must upload the caller-selected artifact');
  assertExactUploadPaths(source, 'build-android.yml', ['build/verification/android-release/']);
});

test('web extension workflow packages the extension after its ordinary checks', async () => {
  const source = await workflow('build-web-extension.yml');
  assertReusableWorkflow(source, 'build-web-extension.yml');
  assert.match(source, /actions\/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38[\s\S]*?node-version:\s*['"]26\.8\.1['"]/, 'Web workflow must use Node 26.8.1');
  assert.match(source, /npm ci --ignore-scripts/, 'Web workflow must disable install scripts');
  assert.match(source, /npm run format:check && npm run lint && npm run typecheck && npm test && npm run build && npm run test:bundle && npm run package:release/, 'Web workflow must retain its format/lint/typecheck/test/bundle checks and package');
  assert.match(source, /version:\s*\n\s*required:\s*false\s*\n\s*type:\s*string\s*\n\s*default:\s*''/, 'Web workflow must take an optional string version input defaulting to empty');
  const released = /npm run package:release\n\s*working-directory: web-extension\n\s*env:\n\s*VELES_EXTENSION_VERSION:\s*\$\{\{ inputs\.version \}\}/;
  assert.match(source, released, 'Web workflow must release the production build and map the version input via env');
  const development = source.replace('npm run package:release', 'npm run package');
  assert.notEqual(development, source);
  assert.doesNotMatch(development, released, 'the development package must be rejected');
  assert.doesNotMatch(source, /run:[^\n]*inputs\.version/, 'Web workflow must not interpolate the version input into a shell command');
  assert.match(source, /actions\/checkout@[0-9a-f]{40}[^\n]*\n\s*with:\n\s*ref:[^\n]*\n\s*fetch-depth:\s*0/, 'Web workflow must fetch full history so git describe sees component tags');
  assert.match(source, /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/, 'Web workflow must check out the event commit, not an input ref');
  // The whole step, up to the next one: no condition, no ignored failure, nothing appended to the command.
  const guard = /\n      - name: Require the requested commit\n        env:\n          REQUESTED_SHA: \$\{\{ inputs\.commit-sha \}\}\n        run: \|\n          head=\$\(git rev-parse HEAD\)\n          test "\$head" = "\$REQUESTED_SHA"\n      - /;
  assert.match(source, guard, 'Web workflow must fail unless it built the requested commit');
  const ignored = source.replace('test "$head" = "$REQUESTED_SHA"', 'test "$head" = "$REQUESTED_SHA" || true');
  assert.notEqual(ignored, source);
  assert.doesNotMatch(ignored, guard, 'a guard that cannot fail must be rejected');
  assert.doesNotMatch(source, /verify\/verify-web\.sh/, 'Web workflow must not run the reference verifier automatically');
  assert.match(source, /artifact-name:[\s\S]*?default:\s*web-extension/, 'Web artifact name must default to the neutral web-extension');
  assertExactUploadPaths(source, 'build-web-extension.yml', [
    'build/web-extension/veles-extension-*.zip',
    'build/web-extension/veles-extension-*.zip.sha256',
    'build/web-extension/SHA256SUMS',
  ]);
  assert.doesNotMatch(source, /secrets:/, 'Web workflow must not accept signing secrets');
});

// OTP-10: every extension job that resolves the WASM import builds the package
// first, with the pinned Rust toolchain and the shared tool cache.
function assertWasmBeforeNpm(block, name) {
  const runs = steps(block).map((step) => runCommands(step.join('\n')).join('\n'));
  const wasm = runs.findIndex((run) => /(?:^|\s)\.\/gradlew rustWasm(?:\s|$)/.test(run));
  assert.ok(wasm >= 0, `${name} must run ./gradlew rustWasm`);
  const npm = runs.findIndex((run) => /(?:^|\s)npm (?:ci|test|run)\b/.test(run));
  assert.ok(npm === -1 || wasm < npm, `${name} must run ./gradlew rustWasm before npm`);
}

function assertWasmToolchain(block, name) {
  assert.match(block, /actions\/setup-java@b6effb05e454b25005698d916606bdc6ffcbf961 # v5/, `${name} must set up the pinned JDK for Gradle`);
  assert.match(block, /gradle\/actions\/setup-gradle@4733eaac7c1b0da527e4206b7671e0061de1ce37 # v6/, `${name} must set up Gradle`);
  assert.match(block, /working-directory:\s*rust\s*\n\s*run:\s*rustup show active-toolchain/, `${name} must activate the pinned Rust toolchain`);
  assert.match(block, /path:\s*build\/rust-tools/, `${name} must cache the pinned Rust tools`);
  assert.match(block, /key:\s*rust-tools-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-\$\{\{ hashFiles\('rust\/rust-toolchain\.toml', 'rust\/toolchain-tools\.toml', 'rust\/Cargo\.lock'\) \}\}/, `${name} must key the cache on the Rust pins`);
  assertWasmBeforeNpm(block, name);
}

test('web extension workflows build the WASM package before the TS client', async () => {
  const check = await workflow('check-web-extension.yml');
  const checkJobs = workflowJobBlocks(executableYaml(check));
  assert.deepEqual(Object.keys(checkJobs).sort(), ['browser-tests', 'lint', 'unit-tests']);
  for (const [job, block] of Object.entries(checkJobs)) assertWasmToolchain(block, `check-web-extension.yml ${job}`);

  const build = await workflow('build-web-extension.yml');
  const buildJobs = workflowJobBlocks(executableYaml(build));
  assert.deepEqual(Object.keys(buildJobs), ['build']);
  assertWasmToolchain(buildJobs.build, 'build-web-extension.yml build');

  // Negative: a missing WASM step or one placed after the npm client fails.
  const dropped = check.replace(/^ *- run: \.\/gradlew rustWasm\n/gm, '');
  assert.notEqual(dropped, check);
  assert.throws(() => assertWasmToolchain(workflowJobBlocks(executableYaml(dropped)).lint, 'mutated lint'), /rustWasm/);
  const moved = build.replace(
    '      # The extension imports the generated WASM package (build, typecheck and tests).\n      - run: ./gradlew rustWasm\n      - run: npm ci --ignore-scripts\n        working-directory: web-extension\n',
    '      - run: npm ci --ignore-scripts\n        working-directory: web-extension\n      - run: ./gradlew rustWasm\n',
  );
  assert.notEqual(moved, build);
  assert.throws(() => assertWasmToolchain(workflowJobBlocks(executableYaml(moved)).build, 'mutated build'), /before npm/);
});

test('Rust workflow packages rust-jni-wasm without a reference rebuild', async () => {
  const source = await workflow('build-rust.yml');
  assertReusableWorkflow(source, 'build-rust.yml');
  assert.match(source, /actions\/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38[\s\S]*?node-version:\s*['"]26\.8\.1['"]/, 'Rust workflow must use Node 26.8.1');
  assert.match(source, /\.\/gradlew rustPackage/, 'Rust workflow must produce the Rust package');
  assert.doesNotMatch(source, /verify\/verify-rust\.sh/, 'Rust workflow must not run the reference verifier automatically');
  assert.match(source, /default:\s*rust-jni-wasm/, 'Rust workflow must retain the stable rust-jni-wasm artifact name');
  assert.match(source, /name:\s*\$\{\{ inputs\.artifact-name \}\}/, 'Rust workflow must publish the requested artifact name');
  assert.match(source, /path:\s*build\/rust-package\//, 'Rust workflow must upload only its package tree');
  assertExactUploadPaths(source, 'build-rust.yml', ['build/rust-package/']);
  assert.match(source, /include-hidden-files:\s*true/, 'Rust workflow must upload the manifest-listed wasm/.gitignore');
  assert.doesNotMatch(source, /secrets:/, 'Rust workflow must not accept signing secrets');
});

test('supply-chain workflow enforces reports before uploading exactly seven SBOMs', async () => {
  const source = await workflow('build-supply-chain.yml');
  assertReusableWorkflow(source, 'build-supply-chain.yml');
  assert.match(source, /actions\/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38[\s\S]*?node-version:\s*['"]26\.8\.1['"]/, 'Supply-chain workflow must use Node 26.8.1');
  assert.match(source, /\.\/gradlew installCargoDeny/, 'Supply-chain workflow must provision cargo-deny');
  assert.match(source, /verify\/verify-supply-chain\.sh/, 'Supply-chain workflow must enforce supply-chain policy');
  assert.ok(source.indexOf('./gradlew installCargoDeny') < source.indexOf('verify/verify-supply-chain.sh'), 'Supply-chain workflow must provision cargo-deny before enforcement');
  assert.ok(source.indexOf('verify/verify-supply-chain.sh') < source.indexOf('actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a'), 'Supply-chain workflow must enforce policy before upload');
  assert.match(source, /artifact-name:[\s\S]*?default:\s*supply-chain-reports/, 'Supply-chain artifact name must default to the neutral supply-chain-reports');
  assertExactUploadPaths(source, 'build-supply-chain.yml', [
    'build/sbom/web-extension.cdx.json',
    'build/sbom/android.cdx.json',
    'build/sbom/protocol.cdx.json',
    'build/sbom/rust.cdx.json',
    'build/sbom/native-bridge.cdx.json',
    'build/sbom/native-host.cdx.json',
    'build/sbom/native-installer.cdx.json',
    'build/verification/supply-chain/npm-licenses.txt',
    'build/verification/supply-chain/cargo-licenses.txt',
    'build/verification/supply-chain/android-licenses.txt',
    'build/verification/supply-chain/npm-install-scripts.txt',
    'build/verification/supply-chain/cargo-build-scripts.txt',
    'build/verification/supply-chain/vendored-patches.txt',
    'build/verification/supply-chain/remote-code.txt',
    'build/verification/supply-chain/network.txt',
  ]);
  assert.doesNotMatch(source, /secrets:/, 'Supply-chain workflow must not accept signing secrets');
});

// OTP-25 Task 14/15: the native producers take an explicit `build-kind`. `release` builds the
// standalone installers' UNSIGNED input trees with the installer Gradle graph (two A/B slots); it
// has no Tauri scaffold path, no secret, no protected environment and no artifact taken from
// another run. `debug` builds the finished fixture-channel DEBUG installer (one slot, debug
// Rust/Swift, setup.exe / ad-hoc-signed DMG, metadata and symbols). There is no config-file probe.
const NATIVE_PRODUCERS = {
  windows: {
    file: 'build-native-windows.yml',
    runner: 'windows-2025',
    artifact: 'native-unsigned-windows',
    gradle: String.raw`.\gradlew.bat`,
    debugInstaller: 'setup.exe',
  },
  macos: {
    file: 'build-native-macos.yml',
    runner: 'macos-26',
    artifact: 'native-unsigned-macos',
    gradle: './gradlew',
    debugInstaller: 'Veles Bridge Installer.dmg',
  },
};
const RELEASE_OUTPUT = ['tree.tar', 'provenance.json', 'report-ab.json', 'SHA256SUMS'].map((name) => `build/native-bridge/installer/out/production/${name}`);
const DEBUG_OUTPUT = (spec) => [spec.debugInstaller, 'metadata.json', 'SHA256SUMS', 'symbols'].map((name) => `build/native-bridge/installer/out/debug/${name}`);

function assertInstallerProducer(source, platform) {
  const spec = NATIVE_PRODUCERS[platform];
  const name = spec.file;
  assert.match(source, /workflow_call:/, `${name} must be reusable`);
  assert.match(source, /commit-sha:[\s\S]*?required:\s*true/, `${name} must require the source commit`);
  assert.match(source, new RegExp(`artifact-name:\\s*\\n\\s*required:\\s*true\\s*\\n\\s*type:\\s*string\\s*\\n\\s*default:\\s*${spec.artifact}\\b`), `${name} must default to the neutral ${spec.artifact} artifact name`);
  assert.match(source, /build-kind:\s*\n\s*required:\s*true\s*\n\s*type:\s*string\b/, `${name} must require a string build-kind`);
  assert.doesNotMatch(source, /build-kind:\s*\n\s*required:\s*true\s*\n\s*type:\s*string\s*\n\s*default:/, `${name} must not default build-kind`);
  assert.doesNotMatch(source, /-latest/, `${name} must use pinned target runner labels`);
  assert.match(source, new RegExp(`runs-on:\\s*${spec.runner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `${name} must target ${spec.runner}`);
  assert.equal((source.match(/runs-on:/g) ?? []).length, 1, `${name} must build and package in exactly one job`);
  assert.deepEqual(Object.keys(callerJobKeys(source)), ['build'], `${name} must define exactly one native job`);
  assert.doesNotMatch(source, /secrets:/, `${name} must not accept signing secrets`);
  assert.doesNotMatch(source, /^\s*environment:/m, `${name} must not enter a protected environment`);
  assertNoSecretRunInterpolation(source, name);
  assert.match(source, /ref:\s*\$\{\{ inputs\.commit-sha \}\}/, `${name} must build the requested commit`);
  // No Tauri scaffold production path, no Node, no A/B transports, no offline wrapper, no other run's artifacts.
  const executable = source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
  for (const forbidden of [
    /tauri/i, /\bnpm\b/, /setup-node/, /bridgePackage/, /bridgeBundle/, /bridgeBuild\b/, /bridgeManifests/, /provision-windows-tools/, /NSIS_PATH/,
    /veles-native-bridge/, /network-deny-windows\.ps1/, /network-deny-macos\.sh/, /sandbox-exec/, /NetFirewallRule/, /pfctl/,
    /extract-view\.mjs/, /prepare-run\.(?:sh|ps1)/, /verify\/verify-native\.sh/, /verified-artifact\.mjs/,
    /native-runs/, /unverified-/, /needs:/, /actions\/download-artifact@/, /--offline/, /\bgh run\b/, /run-id/,
  ]) {
    assert.doesNotMatch(executable, forbidden, `${name} must not use ${forbidden}`);
  }
  // The build kind is an explicit, validated selection; no config-file probe and no fixture fallback.
  const validation = executable.indexOf('build-kind must be release or debug');
  assert.ok(validation >= 0, `${name} must validate build-kind as release or debug`);
  assert.doesNotMatch(executable, new RegExp(`release-${platform}\\.json`), `${name} must not select its channel from config-file existence`);
  assert.equal(executable.split('bridgeInstallerUnsigned').length - 1, 1, `${name} must invoke bridgeInstallerUnsigned exactly once`);
  assert.equal(executable.split('bridgeInstallerDebug').length - 1, 1, `${name} must invoke bridgeInstallerDebug exactly once`);
  assert.doesNotMatch(executable, /bridgeInstallerPackageFixture/, `${name} must not silently build a fixture input tree`);
  assert.ok(validation < Math.min(executable.indexOf('bridgeInstallerUnsigned'), executable.indexOf('bridgeInstallerDebug')), `${name} must validate build-kind before any build`);
  const selection = (task, kind) => {
    const index = executable.indexOf(task);
    const condition = executable.lastIndexOf(`inputs.build-kind == '${kind}'`, index);
    return index >= 0 && condition >= 0 && index - condition < 400;
  };
  assert.ok(selection('bridgeInstallerUnsigned', 'release'), `${name} must build production inputs only for build-kind release`);
  assert.ok(selection('bridgeInstallerDebug', 'debug'), `${name} must build the debug installer only for build-kind debug`);
  assert.ok(executable.includes(`VELES_WORKFLOW_RUN_ID: \${{ github.run_id }}`), `${name} must pass the workflow run id to the debug packaging`);
  assert.ok(executable.includes(`${spec.gradle} bridgeInstallerUnsigned`) && executable.includes(`${spec.gradle} bridgeInstallerDebug`), `${name} must invoke Gradle directly with the platform wrapper`);
  for (const scaffold of ['bridgePackage', 'bridgeHostBuild']) assert.ok(!executable.includes(scaffold), `${name} must not invoke ${scaffold}`);
  for (const directory of ['native-bridge/installer', 'native-bridge/host']) {
    assert.match(executable, new RegExp(`working-directory:\\s*${escapeRegexp(directory)}\\s*\\n\\s*run:\\s*rustup show active-toolchain`), `${name} must activate the pinned Rust toolchain of ${directory}`);
  }
  assert.match(executable, /actions\/setup-python@ece7cb06caefa5fff74198d8649806c4678c61a1[\s\S]*?python-version:\s*['"]3\.12['"]/, `${name} must pin Python 3.12 for the assembler`);
  // The planned installer version: an optional caller input exported, through the step env only,
  // to the build-kind release bridgeInstallerUnsigned step. The debug build keeps its fixture version.
  assert.match(executable, /\n      version:\s*\n\s*required:\s*false\s*\n\s*type:\s*string\s*\n\s*default:\s*''\s*\n/, `${name} must accept an optional version input defaulting to ''`);
  assert.equal(executable.split('VELES_INSTALLER_VERSION').length - 1, 1, `${name} must export VELES_INSTALLER_VERSION exactly once`);
  assert.equal(executable.split('inputs.version').length - 1, 1, `${name} must read inputs.version exactly once`);
  const versionSteps = executable.split(/\n(?=      - )/).filter((step) => step.includes('VELES_INSTALLER_VERSION'));
  assert.equal(versionSteps.length, 1, `${name} must export VELES_INSTALLER_VERSION from one step`);
  assert.match(versionSteps[0], /\n        env:\n          VELES_INSTALLER_VERSION: \$\{\{ inputs\.version \}\}\n/, `${name} must pass the version through the step env`);
  assert.ok(versionSteps[0].includes("if: inputs.build-kind == 'release'") && versionSteps[0].includes('bridgeInstallerUnsigned'), `${name} must export VELES_INSTALLER_VERSION only to the release build`);
  assert.ok(!versionSteps[0].includes('bridgeInstallerDebug') && !versionSteps[0].includes("build-kind == 'debug'"), `${name} must not give the debug build VELES_INSTALLER_VERSION`);
  // Hashes and modes travel inside a mode-preserving tar plus checksums; the debug artifact is the
  // finished installer with metadata and symbols. Uploads are exact files, bounded.
  const uploads = uploadPaths(source, name);
  assert.deepEqual(uploads, [RELEASE_OUTPUT, DEBUG_OUTPUT(spec)], `${name} must upload exactly the release input tree and the finished debug installer`);
  const uploadSteps = steps(source).filter((step) => step.some((line) => isUploadArtifact(mappingEntry(line)?.value ?? '')));
  assert.equal(uploadSteps.length, 2, `${name} must have exactly two uploads`);
  const [release, debug] = uploadSteps.map((step) => step.join('\n'));
  assert.match(release, /if: inputs\.build-kind == 'release'/, `${name} release upload must be conditional on build-kind release`);
  assert.match(debug, /if: inputs\.build-kind == 'debug'/, `${name} debug upload must be conditional on build-kind debug`);
  for (const step of [release, debug]) {
    assert.match(step, /name:\s*\$\{\{ inputs\.artifact-name \}\}/, `${name} must publish the caller-selected artifact name`);
    assert.match(step, /if-no-files-found:\s*error/, `${name} uploads must fail on missing files`);
    assert.doesNotMatch(step, /path:[^\n]*\*|^\s+build\/[^\n]*veles-native-host(?:\.exe)?\s*$/m, `${name} uploads must name exact files, never globs or bare executables whose exec bit upload drops`);
  }
  assert.match(release, /^\s+retention-days: \$\{\{ inputs\.retention-days \}\}$/m, `${name} release upload must take the caller's retention`);
  assert.match(debug, /^\s+retention-days: \d+$/m, `${name} debug upload must be retention-bounded`);
  assert.match(source, /\n      retention-days:\n        required: false\n        type: number\n        default: \d+\n/, `${name} must bound the default retention with a number`);
  assert.match(source, /\n      isolated:\n        required: false\n        type: boolean\n        default: false\n/, `${name} must declare the isolated input`);
  assert.match(source, /uses: gradle\/actions\/setup-gradle@[0-9a-f]{40} # v6\n        with:\n          cache-disabled: \$\{\{ inputs\.isolated \}\}\n/, `${name} must build without the Gradle cache when isolated`);
  assert.doesNotMatch(release, /out\/debug\//, `${name} release upload must not carry the debug installer`);
  assert.doesNotMatch(debug, /out\/production\//, `${name} debug upload must not carry the production input tree`);
}

test('Windows native workflow builds unsigned installer inputs in one job with the pinned NSIS', async () => {
  const source = await workflow('build-native-windows.yml');
  assertInstallerProducer(source, 'windows');
  const executable = source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
  const provision = executable.indexOf('provision-nsis.ps1');
  const firstBuild = executable.search(/bridgeInstaller(?:Unsigned|Debug)/);
  assert.ok(provision !== -1 && provision < firstBuild, 'Windows workflow must provision the pinned NSIS before building');
  assert.match(executable, /build\/native-bridge\/installer\/tools\/nsis/, 'NSIS must be provisioned under the mandated build root');
  assert.match(executable, /if \(\$LASTEXITCODE -ne 0\) \{ exit \$LASTEXITCODE \}/, 'provisioning failure must propagate explicitly');
});

test('macOS native workflow builds unsigned installer inputs in one job under the pinned Xcode', async () => {
  const source = await workflow('build-native-macos.yml');
  assertInstallerProducer(source, 'macos');
  const jobBlock = source.slice(source.indexOf('  build:'));
  assert.match(jobBlock, /^    env:\n      DEVELOPER_DIR: \/Applications\/Xcode_26\.6\.app$/m, 'macOS workflow must set the pinned Xcode in job environment so it reaches every build step');
  for (const contract of ['17F113', 'macosx26.5']) {
    assert.match(jobBlock, new RegExp(contract.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `macOS workflow must enforce the pinned ${contract}`);
  }
  assert.doesNotMatch(jobBlock, /export DEVELOPER_DIR/, 'macOS Xcode selection must not depend on a per-step shell export');
});

function mutateProducer(source, label, platform) {
  const spec = NATIVE_PRODUCERS[platform];
  const mutations = {
    'scaffold packaging': (text) => `${text}\n      - run: ${spec.gradle} bridgePackage\n`,
    'node tooling': (text) => `${text}\n      - run: npm ci --prefix native-bridge\n`,
    'duplicate unsigned build': (text) => `${text}\n      - run: ${spec.gradle} bridgeInstallerUnsigned\n`,
    'duplicate debug build': (text) => `${text}\n      - run: ${spec.gradle} bridgeInstallerDebug\n`,
    'fixture fallback': (text) => `${text}\n      - run: ${spec.gradle} bridgeInstallerPackageFixture\n`,
    'unconditional production build': (text) => text.replace("        if: inputs.build-kind == 'release'\n", ''),
    'unconditional debug build': (text) => text.replace("        if: inputs.build-kind == 'debug'\n", ''),
    'secret input': (text) => text.replace('permissions:\n  contents: read', 'permissions:\n  contents: read\n# secrets:\n    secrets:\n      X:\n        required: true'),
    'protected environment': (text) => text.replace('    steps:', '    environment: native-release\n    steps:'),
    'artifact from another run': (text) => text.replace('    steps:', '    steps:\n      - uses: actions/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131 # v7\n        with:\n          name: x\n          run-id: 1\n'),
    'floating action': (text) => text.replace('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/checkout@v4'),
    'glob upload': (text) => text.replace('build/native-bridge/installer/out/production/tree.tar', 'build/native-bridge/installer/out/production/*'),
    'dropped provenance': (text) => text.replace('            build/native-bridge/installer/out/production/provenance.json\n', ''),
    'dropped debug metadata': (text) => text.replace('            build/native-bridge/installer/out/debug/metadata.json\n', ''),
    'dropped debug symbols': (text) => text.replace('            build/native-bridge/installer/out/debug/symbols\n', ''),
    'scaffold artifact default': (text) => text.replace(`default: ${spec.artifact}`, `default: native-${platform}`),
    'debug mislabeled release': (text) => text.replace("if: inputs.build-kind == 'debug'", "if: inputs.build-kind == 'release'"),
    'missing build kind': (text) => text.replace('      build-kind:\n        required: true\n        type: string\n', ''),
    'defaulted build kind': (text) => text.replace('      build-kind:\n        required: true\n        type: string\n', '      build-kind:\n        required: true\n        type: string\n        default: release\n'),
    'unvalidated build kind': (text) => text.replace('build-kind must be release or debug', 'build-kind is whatever'),
    'config-file probe': (text) => text.replace('      - name: Validate the build kind', `      - name: Probe for the approved release config\n        run: test -f native-bridge/installer/config/release-${platform}.json\n      - name: Validate the build kind`),
    'unactivated installer toolchain': (text) => text.replace('working-directory: native-bridge/installer\n        run: rustup show active-toolchain', 'run: true'),
    'silent upload': (text) => text.replaceAll('if-no-files-found: error', 'if-no-files-found: ignore'),
    'offline wrapper': (text) => text.replace(`${spec.gradle} bridgeInstallerDebug`, `${spec.gradle} --offline bridgeInstallerDebug`),
    'write permission': (text) => text.replace('contents: read', 'contents: write'),
    'version dropped': (text) => text.replace('        env:\n          VELES_INSTALLER_VERSION: ${{ inputs.version }}\n', ''),
    'version to debug': (text) => text.replace('        env:\n          VELES_INSTALLER_VERSION: ${{ inputs.version }}\n', '').replace('          VELES_WORKFLOW_RUN_ID: ${{ github.run_id }}\n', '          VELES_WORKFLOW_RUN_ID: ${{ github.run_id }}\n          VELES_INSTALLER_VERSION: ${{ inputs.version }}\n'),
    'version job env': (text) => text.replace('        env:\n          VELES_INSTALLER_VERSION: ${{ inputs.version }}\n', '').replace('    steps:', '    env:\n      VELES_INSTALLER_VERSION: ${{ inputs.version }}\n    steps:'),
    'version inline': (text) => text.replace('        env:\n          VELES_INSTALLER_VERSION: ${{ inputs.version }}\n', '').replace('bridgeInstallerUnsigned\n', 'bridgeInstallerUnsigned -PinstallerVersion=${{ inputs.version }}\n'),
    'version required': (text) => text.replace('      version:\n        required: false', '      version:\n        required: true'),
    'cache-disabled removed': (text) => text.replace('        with:\n          cache-disabled: ${{ inputs.isolated }}\n', ''),
    'isolated input removed': (text) => text.replace('      isolated:\n        required: false\n        type: boolean\n        default: false\n', ''),
    'unbounded retention default': (text) => text.replace('        type: number\n        default: 14\n', '        type: number\n'),
    'retention not from the caller': (text) => text.replace('retention-days: ${{ inputs.retention-days }}', 'retention-days: ${{ github.run_number }}'),
  };
  return mutations[label](source);
}

test('native producer contract names every invariant it enforces (negative mutations)', async () => {
  const labels = [
    'scaffold packaging', 'node tooling', 'duplicate unsigned build', 'duplicate debug build', 'fixture fallback',
    'unconditional production build', 'unconditional debug build', 'secret input', 'protected environment',
    'artifact from another run', 'floating action', 'glob upload', 'dropped provenance', 'dropped debug metadata',
    'dropped debug symbols', 'scaffold artifact default', 'debug mislabeled release', 'missing build kind',
    'defaulted build kind', 'unvalidated build kind', 'config-file probe', 'unactivated installer toolchain',
    'silent upload', 'offline wrapper', 'write permission', 'version dropped', 'version to debug',
    'version job env', 'version inline', 'version required',
    'cache-disabled removed', 'isolated input removed', 'unbounded retention default', 'retention not from the caller',
  ];
  for (const platform of Object.keys(NATIVE_PRODUCERS)) {
    const source = await workflow(NATIVE_PRODUCERS[platform].file);
    for (const label of labels) {
      const mutated = mutateProducer(source, label, platform);
      assert.notEqual(mutated, source, `${platform}: mutation "${label}" must change the workflow`);
      let rejected = false;
      try {
        assertInstallerProducer(mutated, platform);
        assertActionsPinned(mutated, NATIVE_PRODUCERS[platform].file);
        assert.match(mutated, /permissions:\n  contents: read\n/);
      } catch {
        rejected = true;
      }
      assert.ok(rejected, `${platform}: the contract must reject "${label}"`);
    }
  }
});

test('host check workflow runs the installer format, lint and tests on all three platforms', async () => {
  // The installer node owns the installer crate checks (check-installer.yml); the native-host node must not repeat them.
  const source = await workflow('check-installer.yml');
  const executable = source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
  const jobs = workflowJobBlocks(executable);
  for (const task of ['bridgeInstallerFormat', 'bridgeInstallerLint', 'bridgeInstallerTest']) {
    const runners = Object.values(jobs).filter((block) => new RegExp(`\\b${task}\\b`).test(block)).map(jobRunner);
    for (const runner of ['ubuntu-latest', 'windows-2025', 'macos-26']) {
      assert.ok(runners.includes(runner), `${task} must run on ${runner}`);
    }
  }
  assert.equal(executable.split('bridgeInstallerScriptsTest').length - 1, 1, 'the Python script suites run once');
  assert.match(jobs['scripts-tests'] ?? '', /bridgeInstallerScriptsTest/, 'the Python script suites belong to installer / scripts-tests');
  for (const task of ['bridgeInstallerUnsigned', 'bridgeInstallerPackageFixture', 'bridgeInstallerDebug']) {
    assert.ok(!executable.includes(task), `the check workflow must not build installer inputs (${task})`);
  }
  for (const [job, block] of Object.entries(jobs)) {
    assert.match(block, /working-directory:\s*native-bridge\/installer\s*\n\s*run:\s*rustup show active-toolchain/, `${job} must activate the installer toolchain`);
  }
  const host = (await workflow('check-native-host.yml')).split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
  assert.doesNotMatch(host, /bridgeInstaller/, 'the native-host node must not repeat the installer checks');
});

// ---------------------------------------------------------------------------------------------------------
// Component-tree CI (ci.yml -> check-<node>.yml), the PR title check and the post-merge commit guard.

const COMPONENT_MAP = JSON.parse(await readFile(new URL('.github/components.json', root), 'utf8'));
const CI_NODES = Object.keys(COMPONENT_MAP.nodes);
const CHECK_WORKFLOWS = ['android', 'web-extension', 'rust', 'protocol', 'native-host', 'installer', 'bridge-scaffold', 'tooling', 'docs', 'complexity'];

// Every command ci.yml and build-native-host.yml ran before the component split. Each must run in exactly
// one check-*.yml (per owner: the host build-contract suite in native-host, the installer suites through
// bridgeInstallerScriptsTest in installer).
// One command runs every host script suite, test_build_contract.py among them.
const HOST_SCRIPT_SUITES = "python3 -m unittest discover -s native-bridge/host/scripts -p 'test_*.py'";
const CI_COMMAND_INVENTORY = [
  'spotlessCheck', 'detekt', 'check-raw-log.sh', 'lintDebug', 'testDebugUnitTest', 'connectedDebugAndroidTest',
  'protocolCheck',
  'npm run format:check', 'npm run lint', 'npm run typecheck', 'npm test', 'npm run test:bundle', 'npm run test:browser',
  'rustFormat', 'rustLint', 'rustTest', 'verify-apk-jni.sh', 'assert-clean.sh',
  'bridgeHostToolchainCheck', 'bridgeHostFormat', 'bridgeHostLint', 'bridgeHostTest', 'bridgeHostFuzzSmoke', 'bridgeHostBuild', HOST_SCRIPT_SUITES,
  'bridgeInstallerFormat', 'bridgeInstallerLint', 'bridgeInstallerTest', 'bridgeInstallerScriptsTest',
  'bridgeFormat', 'bridgeLint', 'bridgeTypecheck', 'bridgeNpmTest', 'bridgeRustFormat', 'bridgeRustLint', 'bridgeRustTest',
  'workflow-contracts.test.mjs',
];

function executableYaml(source) {
  return source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
}

function workflowJobBlocks(source) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  assert.notEqual(start, -1, 'workflow must declare jobs');
  const blocks = {};
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && !line.startsWith(' ')) break;
    const match = line.match(/^  ([A-Za-z0-9_-]+):\s*$/);
    if (match) {
      current = match[1];
      blocks[current] = '';
      continue;
    }
    if (current) blocks[current] += `${line}\n`;
  }
  return blocks;
}

function jobRunner(block) {
  return block.match(/^    runs-on:\s*(\S+)\s*$/m)?.[1] ?? null;
}

function jobNeeds(block) {
  const match = block.match(/^    needs:\s*\[([^\]]*)\]\s*$/m);
  return match ? match[1].split(',').map((need) => need.trim()).filter(Boolean) : [];
}

function commandPattern(command) {
  return new RegExp(`(?<![\\w-])${escapeRegexp(command)}(?![\\w-])`);
}

// Shell commands of a workflow: `run:` bodies plus the emulator runner's `script:` input.
function shellCommands(source) {
  const scripts = source.split('\n').map(mappingEntry).filter((entry) => entry?.key === 'script').map((entry) => entry.value);
  return [...runCommands(source), ...scripts];
}

// Commands that actually execute tasks. `./gradlew --dry-run <alias>` only configures the graph, so it
// must not claim ownership in the executed-command inventory (tooling proves the root aliases that the
// Android and protocol nodes execute for real).
function executedShellCommands(source) {
  return shellCommands(executableYaml(source)).filter((run) => !/(?:^|\s)--dry-run(?:\s|$)/.test(run));
}

function inventoryOwners(sources, command) {
  return Object.entries(sources).filter(([, source]) => executedShellCommands(source).some((run) => commandPattern(command).test(run))).map(([name]) => name);
}

function assertComponentCi(source, nodes) {
  // Each master push has its own group (per SHA) and is never cancelled: GitHub drops an older pending run when
  // a newer one queues in the same group, and a cancelled or dropped push run would skip commit-guard for its
  // commits (the next push only validates its own before..after range). PR runs share a per-ref group.
  const concurrency = executableYaml(source).match(/^concurrency:\n((?:  [^\n]*\n)+)/m)?.[1] ?? '';
  assert.match(concurrency, /^  group: ci-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.sha \}\}$/m, 'ci.yml must group PR runs per ref and each master push per SHA');
  assert.match(concurrency, /^  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m, 'ci.yml may cancel superseded PR runs only, never master pushes');
  const jobs = workflowJobBlocks(executableYaml(source));
  const changes = jobs.changes;
  assert.ok(changes, 'ci.yml must define the changes job');
  assert.match(changes, /fetch-depth:\s*0/, 'changes needs the full history');
  assert.deepEqual(jobPermissions(changes), ['contents: read', 'actions: read', 'pull-requests: read'], 'changes must declare exactly the three read permissions it needs');
  assert.match(changes, /python3 -I scripts\/components\.py check/, 'changes must check the component map');
  assert.match(changes, /python3 -I scripts\/last_green\.py --pr "\$PR_NUMBER" --head "\$PR_HEAD_SHA" --head-repo "\$PR_HEAD_REPO" --head-ref "\$PR_HEAD_REF" --out bases\.json --notes-out notes\.json/, 'changes must look up each node\'s last green head');
  assert.match(changes, /::warning::last-green evidence unavailable; selecting every node/, 'a failed lookup must warn and select every node');
  assert.match(changes, /python3 -I scripts\/components\.py changed --base "\$BASE" --head HEAD --node-head "\$PR_HEAD_SHA" --node-bases bases\.json --evidence-notes notes\.json --summary-out summary\.md --github-output "\$GITHUB_OUTPUT"/, 'changes must select nodes per last green');
  assert.match(changes, /python3 -I scripts\/components\.py changed --base "\$BASE" --head HEAD --all --summary-out summary\.md --github-output "\$GITHUB_OUTPUT"/, 'push and fallback must select every node');
  assert.match(changes, /cat summary\.md >> "\$GITHUB_STEP_SUMMARY"/, 'changes must explain the selection in the job summary');
  assert.match(changes, /git merge-base "origin\/\$BASE_REF" HEAD/, 'PR base must be the merge base');
  assert.match(changes, /BASE="\$BEFORE"/, 'push base must be github.event.before');
  for (const node of nodes) {
    assert.ok(changes.includes(`      ${node}: \${{ steps.select.outputs.${node} }}`), `changes must expose the ${node} output`);
    const block = jobs[node];
    assert.ok(block, `ci.yml must call the ${node} node`);
    const file = node === 'supply-chain' ? 'build-supply-chain.yml' : `check-${node}.yml`;
    assert.match(block, new RegExp(`^    uses: \\./\\.github/workflows/${escapeRegexp(file)}\\s*$`, 'm'), `${node} must call ${file}`);
    assert.match(block, new RegExp(`^    name: ${escapeRegexp(node)}\\s*$`, 'm'), `${node} must report as ${node} / <check>`);
    const condition = block.match(/^    if:\s*(.+)$/m)?.[1] ?? '';
    assert.ok(condition.includes(`needs.changes.outputs.${node} == 'true'`), `${node} must run only when selected`);
    assert.ok(condition.includes('!cancelled()'), `${node} must still run when changes failed after selecting every node`);
    assert.deepEqual(jobNeeds(block), ['changes'], `${node} must depend on changes only`);
  }
  const callers = Object.entries(jobs).filter(([, block]) => /^    uses: \.\/\.github\/workflows\//m.test(block)).map(([job]) => job);
  assert.deepEqual(callers.sort(), [...nodes].sort(), 'ci.yml must call exactly one workflow per node');
  const guard = jobs['commit-guard'];
  assert.ok(guard, 'ci.yml must define commit-guard');
  assert.match(guard, /^    if: github\.event_name == 'push'\s*$/m, 'commit-guard runs on pushes only');
  assert.match(guard, /git rev-list "\$BEFORE\.\.\$AFTER"/, 'commit-guard must validate every pushed commit');
  assert.match(guard, /if ! node \.agents\/harness\/commits\/cli\.mjs lint --title "\$message"; then/, 'commit-guard must use the shared validator in title mode');
  assertPinnedNode(guard, 'commit-guard');
  assertStepsCanFail(guard, 'commit-guard');
  assert.doesNotMatch(guard, /commitlint|cli\.mjs lint --(?:file|range)/, 'commit-guard must not use another validator or mode');
  const ok = jobs['ci-ok'];
  assert.ok(ok, 'ci.yml must define ci-ok');
  assert.match(ok, /^    if: always\(\)\s*$/m, 'ci-ok must always run');
  const needs = jobNeeds(ok);
  for (const job of ['changes', ...nodes, 'commit-guard']) assert.ok(needs.includes(job), `ci-ok must need ${job}`);
  assert.match(ok, /CHANGES_RESULT: \$\{\{ needs\.changes\.result \}\}/, 'ci-ok must read the changes result');
  assert.match(ok, /if \[ "\$CHANGES_RESULT" != success \]/, 'ci-ok must fail when changes did not succeed');
  assert.match(ok, /RESULTS: \$\{\{ join\(needs\.\*\.result, ' '\) \}\}/, 'ci-ok must read every needed result');
  assert.match(ok, /success\|skipped\) ;;/, 'ci-ok must accept only success and skipped');
}

test('ci.yml calls one change-gated check workflow per component node and gates on ci-ok', async () => {
  const source = await workflow('ci.yml');
  assertComponentCi(source, CI_NODES);
  assert.match(source, /^permissions:\n  contents: read$/m, 'ci.yml must default to read-only contents');
  for (const node of CHECK_WORKFLOWS) {
    const check = await workflow(`check-${node}.yml`);
    assert.match(check, /^on:\n  workflow_call:\n/m, `check-${node}.yml must be reusable`);
    assert.match(check, /^permissions:\n  contents: read\n/m, `check-${node}.yml must be read-only`);
    assert.doesNotMatch(check, /secrets\./, `check-${node}.yml must not use secrets`);
  }
  // The docs node is a first-class caller: it is selected by its own map output and gated by ci-ok.
  const docsJobs = workflowJobBlocks(executableYaml(source));
  assert.match(source, /^      docs: \$\{\{ steps\.select\.outputs\.docs \}\}$/m, 'changes must expose the docs output');
  assert.match(docsJobs.docs ?? '', /^    uses: \.\/\.github\/workflows\/check-docs\.yml\s*$/m, 'ci.yml must call check-docs.yml for the docs node');
  assert.match(docsJobs.docs ?? '', /^    if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.docs == 'true' \}\}$/m, 'docs must run only when selected');
  assert.ok(jobNeeds(docsJobs['ci-ok'] ?? '').includes('docs'), 'ci-ok must need docs');
  const mutations = {
    'missing node': (text) => text.replace(/\n  tooling:\n[\s\S]*?(?=\n  [a-z-]+:\n)/, '\n'),
    'unconditional node': (text) => text.replace("needs.changes.outputs.android == 'true'", "true"),
    'ci-ok without always': (text) => text.replace('    if: always()\n', ''),
    'ci-ok ignores changes': (text) => text.replace('if [ "$CHANGES_RESULT" != success ]', 'if false'),
    'ci-ok misses a node': (text) => text.replace(/(    needs: \[changes, [^\]]*), tooling/, '$1'),
    'no map check': (text) => text.replace('python3 -I scripts/components.py check', 'true'),
    'push-only guard dropped': (text) => text.replace("    if: github.event_name == 'push'\n", ''),
    'master runs cancelled': (text) => text.replace("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", 'cancel-in-progress: true'),
    'shared push group': (text) => text.replace("group: ci-${{ github.event_name == 'pull_request' && github.ref || github.sha }}", 'group: ci-${{ github.ref }}'),
    'concurrency dropped': (text) => text.replace(/^concurrency:\n(?:  [^\n]*\n)+/m, ''),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change ci.yml`);
    assert.throws(() => assertComponentCi(mutated, CI_NODES), `the contract must reject "${label}"`);
  }
});

// ---------------------------------------------------------------------------------------------------------
// Last-green selection in the ci.yml changes job: permissions, push/PR/fallback routing, outputs written
// before the unaccounted-path failure, and the unchanged release-build.yml selection.

function componentJobBlock(source, name) {
  const block = workflowJobBlocks(executableYaml(source))[name];
  assert.ok(block, `workflow must define the ${name} job`);
  return block;
}

function namedStep(jobText, name) {
  const step = steps(jobText).find((candidate) => candidate.some((line) => {
    const entry = mappingEntry(line);
    return entry?.key === 'name' && entry.value.trim() === name;
  }));
  assert.ok(step, `job must define the "${name}" step`);
  return step.join('\n');
}

function jobStepScript(source, jobName, stepName) {
  // runCommands keeps the block-scalar marker (`|`) as the first line; drop it before executing.
  return runCommands(namedStep(componentJobBlock(source, jobName), stepName)).join('\n').replace(/^[>|][^\n]*\n/, '');
}

// Run the changes selection script with stubbed git/python3 commands. The stub records every call, writes
// the node outputs before returning (like components.py on an unaccounted path) and exits with the asked
// status. `bash -eo pipefail` matches the default GitHub Actions shell.
async function runSelection(source, { event = 'pull_request', lastGreenExit = 0, componentsExit = 0 } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'ci-select-'));
  try {
    const python = join(directory, 'python3');
    const git = join(directory, 'git');
    await writeFile(python, `#!/bin/sh
printf '%s\\n' "$*" >> "$CALL_LOG"
case "$*" in
  *last_green.py*) exit ${lastGreenExit} ;;
  *components.py*)
    printf 'android=true\\n' >> "$GITHUB_OUTPUT"
    printf '| node | selection | base | reason |\\n' > summary.md
    exit ${componentsExit}
    ;;
esac
exit 0
`);
    await writeFile(git, "#!/bin/sh\nprintf 'mergebase-sha\\n'\n");
    await chmod(python, 0o755);
    await chmod(git, 0o755);
    const outputPath = join(directory, 'output');
    const summaryPath = join(directory, 'step-summary');
    const callLog = join(directory, 'calls.log');
    await writeFile(outputPath, '');
    await writeFile(summaryPath, '');
    await writeFile(callLog, '');
    const result = spawnSync('bash', ['-eo', 'pipefail', '-c', jobStepScript(source, 'changes', 'Select affected nodes')], {
      cwd: directory,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH}`,
        CALL_LOG: callLog,
        GITHUB_OUTPUT: outputPath,
        GITHUB_STEP_SUMMARY: summaryPath,
        EVENT_NAME: event,
        BASE_REF: 'master',
        BEFORE: 'before-sha',
        PR_NUMBER: '7',
        PR_HEAD_SHA: 'head-sha',
        PR_HEAD_REPO: 'fork/repo',
        PR_HEAD_REF: 'feature',
        CI_LAST_GREEN: '',
        GITHUB_TOKEN: 'token',
      },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      calls: (await readFile(callLog, 'utf8')).split('\n').filter(Boolean),
      output: await readFile(outputPath, 'utf8'),
      summary: await readFile(summaryPath, 'utf8'),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function assertChangesPermissions(source) {
  assert.match(source, /^permissions:\n  contents: read$/m, 'ci.yml must default to read-only contents');
  const changes = componentJobBlock(source, 'changes');
  assert.deepEqual(jobPermissions(changes), ['contents: read', 'actions: read', 'pull-requests: read'], 'the changes job must declare exactly the three read permissions');
  assert.doesNotMatch(changes, /\$\{\{\s*secrets\.|^\s*secrets:/m, 'the changes job must use no secret so fork pull requests work');
}

test('ci.yml changes job declares exactly the three read permissions', async () => {
  const source = await workflow('ci.yml');
  assertChangesPermissions(source);
  const mutations = {
    'missing actions': (text) => text.replace('      actions: read\n', ''),
    'missing pull requests': (text) => text.replace('      pull-requests: read\n', ''),
    'missing job mapping': (text) => text.replace(/    permissions:\n      contents: read\n      actions: read\n      pull-requests: read\n/, ''),
    'write contents': (text) => text.replace('      contents: read\n      actions: read', '      contents: write\n      actions: read'),
    'extra permission': (text) => text.replace('      pull-requests: read\n', '      pull-requests: read\n      id-token: write\n'),
    'secret token': (text) => text.replace('          GITHUB_TOKEN: ${{ github.token }}', '          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change ci.yml`);
    assert.throws(() => assertChangesPermissions(mutated), `the contract must reject "${label}"`);
  }
});

async function assertPushSelection(source) {
  const select = namedStep(componentJobBlock(source, 'changes'), 'Select affected nodes');
  assert.match(select, /^          CI_LAST_GREEN: \$\{\{ vars\.CI_LAST_GREEN \}\}$/m, 'the changes job must pass the CI_LAST_GREEN repository variable to last_green.py');
  const push = await runSelection(source, { event: 'push' });
  assert.equal(push.status, 0, `the push selection step must succeed: ${push.stderr}`);
  assert.deepEqual(push.calls.filter((call) => call.includes('last_green.py')), [], 'a push must never call last_green.py');
  const components = push.calls.filter((call) => call.includes('components.py changed'));
  assert.equal(components.length, 1, 'a push must run exactly one selection command');
  assert.ok(components[0].includes('--all'), 'a push must select every node with --all');
  assert.ok(components[0].includes('--base before-sha'), 'a push must validate the before..after range');
  assert.match(push.output, /^changed-status=0$/m, 'a push must write the selection status');

  const pr = await runSelection(source, { event: 'pull_request' });
  assert.equal(pr.status, 0, `the pull request selection step must succeed: ${pr.stderr}`);
  const lastGreen = pr.calls.filter((call) => call.includes('last_green.py'));
  assert.equal(lastGreen.length, 1, 'a pull request must run last_green.py once');
  assert.match(lastGreen[0], /--pr 7 --head head-sha --head-repo fork\/repo --head-ref feature --out bases\.json --notes-out notes\.json$/, 'the lookup must receive the PR number, head and head repository/ref');
  const selected = pr.calls.filter((call) => call.includes('components.py changed'));
  assert.equal(selected.length, 1, 'a pull request must run exactly one selection command');
  assert.match(selected[0], /--base mergebase-sha --head HEAD --node-head head-sha --node-bases bases\.json --evidence-notes notes\.json --summary-out summary\.md/, 'the normal path must diff each node from its evidence head');
  assert.ok(!selected[0].includes('--all'), 'the normal path must not select every node');
}

test('ci.yml selects every node on push without calling last_green', async () => {
  const source = await workflow('ci.yml');
  await assertPushSelection(source);

  const fallback = await runSelection(source, { event: 'pull_request', lastGreenExit: 1 });
  assert.equal(fallback.status, 0, `the fallback selection step must succeed: ${fallback.stderr}`);
  assert.match(fallback.stdout, /::warning::last-green evidence unavailable; selecting every node/, 'a failed lookup must warn');
  const fallbackSelection = fallback.calls.filter((call) => call.includes('components.py changed'));
  assert.equal(fallbackSelection.length, 1);
  assert.ok(fallbackSelection[0].includes('--all'), 'a failed lookup must select every node');

  const unguarded = source.replace(
    '          if [ "$EVENT_NAME" = pull_request ]; then\n            mode=last-green\n',
    '          if true; then\n            mode=last-green\n',
  );
  assert.notEqual(unguarded, source, 'the unguarded mutation must change ci.yml');
  await assert.rejects(assertPushSelection(unguarded), /never call last_green/);

  const notAll = source.replace('--base "$BASE" --head HEAD --all --summary-out', '--base "$BASE" --head HEAD --summary-out');
  assert.notEqual(notAll, source, 'the missing --all mutation must change ci.yml');
  await assert.rejects(assertPushSelection(notAll), /--all/);

  const noKillSwitch = source.replace('          CI_LAST_GREEN: ${{ vars.CI_LAST_GREEN }}\n', '');
  assert.notEqual(noKillSwitch, source, 'the dropped kill-switch mutation must change ci.yml');
  await assert.rejects(assertPushSelection(noKillSwitch), /CI_LAST_GREEN/);
});

function runFailureStep(source, changedStatus) {
  return spawnSync('bash', ['-eo', 'pipefail', '-c', jobStepScript(source, 'changes', 'Fail on unaccounted changed paths')], {
    encoding: 'utf8',
    env: { ...process.env, CHANGED_STATUS: changedStatus },
  });
}

async function assertOutputsBeforeFailure(source) {
  const changes = componentJobBlock(source, 'changes');
  const order = ['- name: Select affected nodes', '- name: Check the component map', '- name: Fail on unaccounted changed paths'];
  const indices = order.map((name) => changes.indexOf(name));
  assert.ok(indices.every((index) => index !== -1), 'changes must keep the select -> check -> fail steps');
  assert.ok(indices[0] < indices[1] && indices[1] < indices[2], 'changes must keep the step order select -> check -> fail');
  assert.match(namedStep(changes, 'Fail on unaccounted changed paths'), /CHANGED_STATUS: \$\{\{ steps\.select\.outputs\.changed-status \}\}/, 'the failure step must read the selection status');
  // The select step captures every status itself, so it succeeds after writing the outputs even when the
  // lookup and the selection both fail; only the final job-level step may fail the job.
  for (const [label, options] of [
    ['selection failure', { event: 'pull_request', componentsExit: 1 }],
    ['lookup and selection failure', { event: 'pull_request', lastGreenExit: 1, componentsExit: 1 }],
  ]) {
    const run = await runSelection(source, options);
    assert.equal(run.status, 0, `the select step must not fail before the outputs are written (${label}): ${run.stderr}`);
    assert.match(run.output, /^android=true$/m, `the node outputs must be written before the failure (${label})`);
    assert.match(run.output, /^changed-status=1$/m, `the selection status must be written before the failure (${label})`);
    assert.match(run.summary, /\| node \| selection \| base \| reason \|/, `the step summary must be appended (${label})`);
  }
  // Execute the final failure step with both statuses: zero passes, any non-zero fails the job.
  assert.equal(runFailureStep(source, '0').status, 0, 'the failure step must pass on a zero selection status');
  assert.equal(runFailureStep(source, '1').status, 1, 'the failure step must fail on a non-zero selection status');
  assert.equal(runFailureStep(source, '2').status, 1, 'the failure step must fail on any non-zero selection status');
}

test('ci.yml writes outputs before the unaccounted-path failure', async () => {
  const source = await workflow('ci.yml');
  await assertOutputsBeforeFailure(source);
  const uncaptured = source.replaceAll(' || status=$?', '');
  assert.notEqual(uncaptured, source, 'the uncaptured-status mutation must change ci.yml');
  await assert.rejects(assertOutputsBeforeFailure(uncaptured), /must not fail/);

  // A failure step without its `exit 1` would leave the job green after an unaccounted path.
  const noExit = source.replace(
    '            echo "::error::changed paths are not owned, global or unowned in .github/components.json (every node was selected)"\n            exit 1\n',
    '            echo "::error::changed paths are not owned, global or unowned in .github/components.json (every node was selected)"\n',
  );
  assert.notEqual(noExit, source, 'the dropped-exit mutation must change ci.yml');
  await assert.rejects(assertOutputsBeforeFailure(noExit), /failure step/);
});

function assertReleaseBuildSelection(source) {
  const changes = componentJobBlock(source, 'changes');
  assert.match(changes, /python3 -I scripts\/components\.py changed --base "\$BEFORE" --github-output "\$GITHUB_OUTPUT"/, 'release-build.yml must keep the plain before-based selection');
  assert.doesNotMatch(changes, /--node-bases|--all\b|last_green\.py/, 'release-build.yml must not use last-green or select-all');
}

test('release-build.yml still selects with components.py changed --base before', async () => {
  const ci = await workflow('ci.yml');
  const release = await workflow('release-build.yml');
  assertReleaseBuildSelection(release);
  // The command inventory distinguishes the two selection variants: only ci.yml runs --node-bases/--all,
  // and only release-build.yml keeps the plain before-based selection.
  const sources = { 'ci.yml': ci, 'release-build.yml': release };
  const owners = (pattern) => Object.entries(sources)
    .filter(([, source]) => shellCommands(executableYaml(source)).some((run) => pattern.test(run)))
    .map(([name]) => name);
  assert.deepEqual(owners(/components\.py changed[^\n]*--node-bases bases\.json/), ['ci.yml'], 'only ci.yml selects per node');
  assert.deepEqual(owners(/components\.py changed[^\n]*--all\b/), ['ci.yml'], 'only ci.yml selects every node');
  assert.deepEqual(owners(/components\.py changed --base "\$BEFORE" --github-output/), ['release-build.yml'], 'only release-build.yml keeps the before-based selection');
  const mutated = release.replace('--base "$BEFORE" --github-output', '--base "$BEFORE" --all --github-output');
  assert.notEqual(mutated, release, 'the select-all mutation must change release-build.yml');
  assert.throws(() => assertReleaseBuildSelection(mutated), /plain before-based selection/);
});

function assertCiOkContract(source) {
  const script = jobStepScript(source, 'ci-ok', 'Require every selected node to pass');
  const verdict = (changesResult, results) => spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
    encoding: 'utf8',
    env: { ...process.env, CHANGES_RESULT: changesResult, RESULTS: results },
  }).status;
  assert.equal(verdict('success', 'success skipped success'), 0, 'skipped needs must not fail ci-ok');
  assert.equal(verdict('success', 'failure'), 1, 'a failed need must fail ci-ok');
  assert.equal(verdict('success', 'cancelled'), 1, 'a cancelled need must fail ci-ok');
  // GitHub reports `abandoned` when a needed job never got a runner; a result it adds later must not pass either.
  assert.equal(verdict('success', 'success abandoned success'), 1, 'a need that never ran must fail ci-ok');
  assert.equal(verdict('success', 'success later-result'), 1, 'an unknown result must fail ci-ok');
  assert.equal(verdict('failure', 'success skipped'), 1, 'a failed changes job must fail ci-ok');
  assert.equal(verdict('cancelled', 'success'), 1, 'a cancelled changes job must fail ci-ok');
}

test('ci-ok accepts only succeeded and skipped needs', async () => {
  const source = await workflow('ci.yml');
  assertCiOkContract(source);
  const mutations = {
    'cancelled accepted': (text) => text.replace('success|skipped)', 'success|skipped|cancelled)'),
    'failure accepted': (text) => text.replace('success|skipped)', 'success|skipped|failure)'),
    'only known failures rejected': (text) => text.replace('success|skipped) ;;', '').replace('              *)', '              failure|cancelled)'),
    'skipped rejected': (text) => text.replace('success|skipped)', 'success)'),
    'changes result ignored': (text) => text.replace('if [ "$CHANGES_RESULT" != success ]', 'if false'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change ci.yml`);
    assert.throws(() => assertCiOkContract(mutated), `the contract must reject "${label}"`);
  }
});

// The jobs GitHub reports for a node: ci.yml gates each node with one caller job that reuses the node's
// workflow, so the caller's `name:` prefixes every called job's display name (`<node> / <job>`). A matrix
// on the caller or on a called job runs under several names, a caller that does not reuse a workflow has
// no single source of job names, and a job entry the block parser does not recognize could hide a real
// job, so every such shape throws instead of inventing a name.

// Top-level keys of a job block sit at indent 4. The shared mapping parser understands quoted keys, so a
// `"strategy":` spelling cannot slip a matrix past the derivation.
function jobLevelEntries(block) {
  return block.split('\n').map(mappingEntry).filter((entry) => entry?.indent === 4);
}

function assertNoMatrix(file, id, block) {
  const matrix = jobLevelEntries(block).find((entry) => entry.key === 'strategy');
  assert.equal(matrix, undefined, `${file} job ${id} declares a matrix strategy, so it has no single display name`);
}

// A job the derivation reads must resolve to exactly one display name. A nested reusable-workflow call
// adds another `<outer> / <inner> / ...` level, a block scalar or duplicate name hides the reported name,
// and any of those must fail loudly instead of being flattened into the wrong name.
function assertResolvableJobBlock(file, id, block) {
  assertNoMatrix(file, id, block);
  const entries = jobLevelEntries(block);
  assert.ok(!entries.some((entry) => entry.key === 'uses'), `${file} job ${id} calls a reusable workflow, so its reported job names cannot be derived`);
  const names = entries.filter((entry) => entry.key === 'name');
  assert.ok(names.length <= 1, `${file} job ${id} declares more than one name`);
  if (names.length === 1) {
    const name = names[0].value.trim();
    assert.ok(name !== '' && !name.startsWith('|') && !name.startsWith('>'), `${file} job ${id} has a name shape that cannot be resolved`);
    assert.ok(!name.includes('${{'), `${file} job ${id} has a dynamic name, which cannot be declared`);
  }
}

async function derivedJobNames(callerName, ciSource = null) {
  const source = ciSource ?? executableYaml(await workflow('ci.yml'));
  assertStrictJobEntries('ci.yml', source);
  const callers = workflowJobBlocks(source);
  const caller = callers[callerName];
  assert.ok(caller, `ci.yml must define the ${callerName} caller job`);
  assertNoMatrix('ci.yml', callerName, caller);
  assert.match(caller, new RegExp(`^    name: ${escapeRegexp(callerName)}\\s*$`, 'm'), `ci.yml must report the ${callerName} node as ${callerName} / <job>`);
  const uses = caller.match(/^    uses: \.\/\.github\/workflows\/([^\s/]+\.yml)\s*$/m);
  assert.ok(uses, `ci.yml job ${callerName} must reuse a repository workflow`);
  return calledJobNames(uses[1], executableYaml(await workflow(uses[1])));
}

// The job-block parser understands one shape: a standalone `  <key>:` job key. A flow mapping, a quoted
// key, a list entry or a non-standard indentation is a valid GitHub job the parser never sees, so the
// derived set would silently omit a real `<node> / ...` check. Reject every job-level entry that is not
// exactly that shape instead of trusting the parser's silence.
function assertStrictJobEntries(file, source) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  assert.notEqual(start, -1, `${file} must declare a jobs: block`);
  const entries = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && !line.startsWith(' ')) break;
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    entries.push(line);
  }
  assert.ok(entries.length > 0, `${file} must declare at least one job entry`);
  const indent = Math.min(...entries.map((line) => line.match(/^\s*/)[0].length));
  for (const line of entries) {
    if (line.match(/^\s*/)[0].length !== indent) continue;
    assert.match(line, /^ {2}[A-Za-z0-9_-]+:\s*$/, `${file} job entry "${line.trim()}" is not a standalone job key the contract can derive`);
  }
}

function calledJobNames(file, source) {
  assertStrictJobEntries(file, source);
  const jobs = workflowJobBlocks(source);
  assert.ok(Object.keys(jobs).length > 0, `${file} must declare at least one job`);
  const names = Object.entries(jobs).map(([id, block]) => {
    assertResolvableJobBlock(file, id, block);
    const declared = block.match(/^    name: (.+)$/m)?.[1].trim();
    return declared ?? id;
  });
  assert.equal(new Set(names).size, names.length, `${file} must not repeat a job display name`);
  return names.sort();
}

function assertDeclaredJobs(node, declared, derived) {
  assert.ok(Array.isArray(declared), `${node} must declare its jobs in .github/components.json`);
  assert.deepEqual([...derived].sort(), [...declared].sort(), `${node} declared jobs must equal the jobs of the workflow it calls`);
}

test("declared jobs equal the jobs of each ci.yml caller's reusable workflow", async () => {
  for (const [node, entry] of Object.entries(COMPONENT_MAP.nodes)) {
    assertDeclaredJobs(node, entry.jobs, await derivedJobNames(node));
  }
  assert.deepEqual(await derivedJobNames('supply-chain'), ['build'], 'supply-chain derives the called job id when the job has no name');
  assert.deepEqual(await derivedJobNames('docs'), ['agent-files', 'unit-tests'], 'docs must report the agent-file check and its unit tests');
  assert.deepEqual(COMPONENT_MAP.nodes.docs.jobs, ['agent-files', 'unit-tests'], 'the docs node must declare the two checks its workflow runs');

  // Negative: a matrix job has no single display name, and a missing or renamed declared job fails.
  const rust = await workflow('check-rust.yml');
  const matrix = rust.replace('  jni-integration:\n    name: jni-integration\n', '  jni-integration:\n    name: jni-integration\n    strategy:\n      matrix:\n        os: [ubuntu-latest]\n');
  assert.notEqual(matrix, rust, 'the matrix mutation must change the workflow');
  assert.throws(() => calledJobNames('check-rust.yml', executableYaml(matrix)), /matrix/);
  const derived = calledJobNames('check-rust.yml', executableYaml(rust));
  const missing = COMPONENT_MAP.nodes.rust.jobs.filter((job) => job !== 'jni-integration');
  assert.notDeepEqual(missing, COMPONENT_MAP.nodes.rust.jobs, 'the missing-job mutation must drop a declared job');
  assert.throws(() => assertDeclaredJobs('rust', missing, derived), /declared jobs/);
  const renamed = derived.map((job) => (job === 'jni-integration' ? 'jni-integration-legacy' : job));
  assert.notDeepEqual(renamed, derived, 'the renamed-job mutation must change a derived job');
  assert.throws(() => assertDeclaredJobs('rust', COMPONENT_MAP.nodes.rust.jobs, renamed), /declared jobs/);

  // Negative: an extra job the block parser cannot see (a flow mapping or a quoted key) is a real
  // `<node> / ...` check, so the derivation must reject the shape instead of silently omitting it.
  const extra = rust.replace('  jni-integration:\n', '  extra: {runs-on: ubuntu-latest, steps: [{run: "echo extra"}]}\n  jni-integration:\n');
  assert.notEqual(extra, rust, 'the flow-mapping mutation must add a job entry');
  assert.throws(() => calledJobNames('check-rust.yml', executableYaml(extra)), /standalone job key/);
  const quoted = rust.replace('  jni-integration:\n', "  'extra':\n    runs-on: ubuntu-latest\n  jni-integration:\n");
  assert.notEqual(quoted, rust, 'the quoted-key mutation must add a job entry');
  assert.throws(() => calledJobNames('check-rust.yml', executableYaml(quoted)), /standalone job key/);

  // Negative: a matrix on the ci.yml caller also reports several `<node> / ...` checks and must be rejected.
  const ci = await workflow('ci.yml');
  const callerMatrix = ci.replace('  rust:\n    name: rust\n', '  rust:\n    name: rust\n    strategy:\n      matrix:\n        os: [ubuntu-latest]\n');
  assert.notEqual(callerMatrix, ci, 'the caller-matrix mutation must change ci.yml');
  await assert.rejects(derivedJobNames('rust', executableYaml(callerMatrix)), /matrix/);

  // Negative: the parser recognizes quoted mapping keys, so a quoted `"strategy":` cannot evade the check
  // on either the caller or a called job.
  const quotedCallerMatrix = ci.replace('  rust:\n    name: rust\n', '  rust:\n    name: rust\n    "strategy":\n      matrix:\n        os: [ubuntu-latest]\n');
  assert.notEqual(quotedCallerMatrix, ci, 'the quoted caller-matrix mutation must change ci.yml');
  await assert.rejects(derivedJobNames('rust', executableYaml(quotedCallerMatrix)), /matrix/);
  const quotedJobMatrix = rust.replace('  jni-integration:\n    name: jni-integration\n', '  jni-integration:\n    name: jni-integration\n    "strategy":\n      matrix:\n        os: [ubuntu-latest]\n');
  assert.notEqual(quotedJobMatrix, rust, 'the quoted job-matrix mutation must change the workflow');
  assert.throws(() => calledJobNames('check-rust.yml', executableYaml(quotedJobMatrix)), /matrix/);

  // Negative: a called job that is itself a reusable-workflow call adds another name level, and a name
  // shape the derivation cannot resolve (a block scalar or a duplicate key) throws instead of guessing.
  const nested = rust.replace('  jni-integration:\n    name: jni-integration\n', '  jni-integration:\n    name: jni-integration\n    uses: ./.github/workflows/check-tooling.yml\n');
  assert.notEqual(nested, rust, 'the nested reusable-workflow mutation must change the workflow');
  assert.throws(() => calledJobNames('check-rust.yml', executableYaml(nested)), /reusable workflow/);
  const blockName = rust.replace('  jni-integration:\n    name: jni-integration\n', '  jni-integration:\n    name: |\n      jni-integration\n');
  assert.notEqual(blockName, rust, 'the block-scalar-name mutation must change the workflow');
  assert.throws(() => calledJobNames('check-rust.yml', executableYaml(blockName)), /name shape/);
  const duplicateName = rust.replace('  jni-integration:\n    name: jni-integration\n', '  jni-integration:\n    name: jni-integration\n    name: jni-integration-renamed\n');
  assert.notEqual(duplicateName, rust, 'the duplicate-name mutation must change the workflow');
  assert.throws(() => calledJobNames('check-rust.yml', executableYaml(duplicateName)), /more than one name/);
});

test('every pre-split CI command runs in exactly one check workflow', async () => {
  const sources = {};
  for (const node of CHECK_WORKFLOWS) sources[`check-${node}.yml`] = await workflow(`check-${node}.yml`);
  for (const command of CI_COMMAND_INVENTORY) {
    assert.deepEqual(inventoryOwners(sources, command).length, 1, `${command} must run in exactly one check workflow, found ${inventoryOwners(sources, command).join(', ') || 'none'}`);
  }
  assert.deepEqual(inventoryOwners(sources, HOST_SCRIPT_SUITES), ['check-native-host.yml'], 'the host script suites, the build contract among them, belong to native-host');
  assert.deepEqual(inventoryOwners(sources, 'bridgeInstallerScriptsTest'), ['check-installer.yml'], 'the installer script suites belong to installer');
  assert.deepEqual(inventoryOwners(sources, 'workflow-contracts.test.mjs'), ['check-tooling.yml'], 'the workflow contracts belong to tooling');
  assert.match(sources['check-tooling.yml'], /\.\/gradlew scriptsTest/, 'tooling must run the scripts/ tests');
  for (const [name, source] of Object.entries(sources)) {
    for (const upload of uploadPathsOrEmpty(source)) {
      for (const path of upload) {
        assert.doesNotMatch(path, /\.(?:zip|apk)$|build\/web-extension\/?$|outputs\/apk/, `${name} must not upload a release zip or APK (${path})`);
      }
    }
  }
  assert.deepEqual(inventoryOwners({ 'a.yml': 'jobs:\n  a:\n    steps:\n      - run: ./gradlew bridgeHostLint\n', 'b.yml': 'jobs:\n  b:\n    steps:\n      - run: ./gradlew bridgeHostLint bridgeHostTest\n' }, 'bridgeHostLint'), ['a.yml', 'b.yml'], 'a duplicated command must be detected');
  assert.deepEqual(inventoryOwners({ 'a.yml': 'jobs:\n  a:\n    steps:\n      # - run: ./gradlew detekt\n' }, 'detekt'), [], 'a commented-out command must not count');
});

function uploadPathsOrEmpty(source) {
  return steps(source).some((step) => stepUses(step).some(isUploadArtifact)) ? uploadPaths(source, 'check workflow') : [];
}

const CLEAN_CONTRACT_ORDER = [
  'assembleDebug', 'verify-apk-jni.sh', './gradlew rustHostJni', './gradlew rustWasm',
  'npm run build', './gradlew clean', 'assert-clean.sh', 'assembleDebug', 'verify-apk-jni.sh',
];

function assertCleanContractOrder(source) {
  const block = workflowJobBlocks(executableYaml(source))['jni-integration'];
  assert.ok(block, 'rust must define jni-integration');
  const runs = steps(block).map((step) => runCommands(step.join('\n')).join('\n'));
  let previous = -1;
  for (const marker of CLEAN_CONTRACT_ORDER) {
    const index = runs.findIndex((run, position) => position > previous && run.includes(marker));
    assert.ok(index > previous, `jni-integration must run ${marker} after step ${previous}`);
    previous = index;
  }
  assert.match(runs.slice(previous + 1).join('\n'), /\.\/gradlew rustInstall/, 'jni-integration must refill the Rust tool cache last');
}

test('rust / jni-integration keeps the clean contract order in one job', async () => {
  const source = await workflow('check-rust.yml');
  assertCleanContractOrder(source);
  const swapped = source.replace('      - run: ./gradlew clean\n      - run: rust/scripts/assert-clean.sh\n', '      - run: rust/scripts/assert-clean.sh\n      - run: ./gradlew clean\n');
  assert.notEqual(swapped, source);
  assert.throws(() => assertCleanContractOrder(swapped), /assert-clean\.sh|clean/);
  const dropped = source.replace('      - run: npm ci && npm run build\n', '');
  assert.notEqual(dropped, source);
  assert.throws(() => assertCleanContractOrder(dropped));
  const unbuilt = source.replace('      - name: Build the WASM package bundled into the extension\n        run: ./gradlew rustWasm\n', '');
  assert.notEqual(unbuilt, source);
  assert.throws(() => assertCleanContractOrder(unbuilt), /rustWasm/);
});

const PR_TITLE_EVENTS = '[opened, edited, reopened, synchronize]';

function assertNoPrTextInRun(source, name) {
  for (const command of runCommands(source)) {
    assert.doesNotMatch(command, /github\.event\.pull_request\.(?:title|body)|github\.head_ref/, `${name} run commands must not interpolate the PR title, body or head ref`);
  }
}

// The one Node setup the harness tools run on in CI: the same commit and version everywhere.
const PINNED_NODE_STEP = "      - uses: actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6\n        with:\n          node-version: '26.8.1'\n";

function assertPinnedNode(block, name) {
  assert.ok(block.includes(PINNED_NODE_STEP), `${name} must set up the pinned Node`);
  assert.equal(block.match(/uses: \S*setup-node@/g).length, 1, `${name} must set up the pinned Node once`);
}

// A check that may fail without failing its job, or that runs in another shell, is no check.
function assertStepsCanFail(block, name) {
  // The Zulu attempt may fail: the Temurin step after it then runs, and its failure ends the job.
  assert.doesNotMatch(block.replaceAll(JDK_STEPS, ''), /\b(?:continue-on-error|shell|defaults):/, `${name} must fail when a step fails, in the default shell`);
}

// The text of a workflow's one block-scalar `run:` step, dedented as the runner hands it to bash.
function blockScript(source) {
  const [header, ...lines] = runCommands(source).join('\n').split('\n');
  assert.equal(header, '|', 'the step must be one block-scalar script');
  const indent = /^ */.exec(lines[0])[0].length;
  return `${lines.map((line) => line.slice(indent)).join('\n').trimEnd()}\n`;
}

// The base commit's tool is the only validator; `--title` accepts no git-generated subject.
const PR_TITLE_SCRIPT = `message="$PR_TITLE"
if [ -n "$PR_BODY" ]; then
  message="$(printf '%s\\n\\n%s' "$PR_TITLE" "$PR_BODY")"
fi
node .agents/harness/commits/cli.mjs lint --title "$message"
`;

function assertPrTitleWorkflow(source) {
  assert.match(prWorkflowOnBlock(source), new RegExp(`^  pull_request:\\n    types: ${escapeRegexp(PR_TITLE_EVENTS)}\\n?$`), 'pr-title must trigger on exactly opened, edited, reopened, synchronize');
  assert.deepEqual(prWorkflowPermissions(source), ['contents: read'], 'pr-title must be read-only');
  const jobs = workflowJobBlocks(source);
  assert.deepEqual(Object.keys(jobs), ['pr-title'], 'pr-title must define exactly one job');
  const job = jobs['pr-title'];
  assert.match(job, /^    name: pr-title\s*$/m, 'the required check is pr-title');
  assert.doesNotMatch(job, /^    if:/m, 'pr-title must not skip any event');
  // Only the base commit is checked out, and nothing is fetched: no code from the PR head can judge the PR.
  assert.equal(job.match(/uses: actions\/checkout@/g).length, 1, 'pr-title must check out once');
  assert.match(job, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/, 'pr-title must check out the base commit');
  const executable = executableYaml(job);
  assert.doesNotMatch(executable, /pull_request\.head|github\.sha|head_ref|HEAD_SHA|\bgit\b/, 'pr-title must not read the PR head');
  assertPinnedNode(job, 'pr-title');
  assertNoPrTextInRun(source, 'pr-title.yml');
  // Title AND body (the future squash commit) reach the validator together.
  assert.equal(steps(job).filter((step) => runCommands(step.join('\n')).length > 0).length, 1, 'pr-title must have exactly one run step');
  assert.match(job, /PR_TITLE: \$\{\{ github\.event\.pull_request\.title \}\}/, 'the title must come from env');
  assert.match(job, /PR_BODY: \$\{\{ github\.event\.pull_request\.body \}\}/, 'the body must come from env');
  const run = blockScript(executable);
  assert.equal(run, PR_TITLE_SCRIPT, 'pr-title must run exactly the reviewed script');
  assertStepsCanFail(executableYaml(source), 'pr-title');
  assert.doesNotMatch(executable, /\brepository:/, 'pr-title must check out this repository');
}

test('pr-title validates the PR title and body from env with the base validator', async () => {
  const source = await workflow('pr-title.yml');
  assertPrTitleWorkflow(source);
  assertActionsPinned(source, 'pr-title.yml');
  const mutations = {
    'title interpolated into run': (text) => text.replace('message="$PR_TITLE"', 'message="${{ github.event.pull_request.title }}"'),
    'body not validated': (text) => text.replace(/^ *if \[ -n "\$PR_BODY" \]; then\n[^\n]*\n *fi\n/m, ''),
    'body env dropped': (text) => text.replace('          PR_BODY: ${{ github.event.pull_request.body }}\n', ''),
    'title only': (text) => text.replace('lint --title "$message"', 'lint --title "$PR_TITLE"'),
    'a second validator branch': (text) => text.replace('          node .agents/harness/commits/cli.mjs lint --title "$message"\n', '          if [ -f .agents/harness/commits/cli.mjs ]; then\n            node .agents/harness/commits/cli.mjs lint --title "$message"\n          else\n            python3 -I scripts/commitlint.py --message "$message"\n          fi\n'),
    'head checkout': (text) => text.replace('ref: ${{ github.event.pull_request.base.sha }}', 'ref: ${{ github.event.pull_request.head.sha }}'),
    'validator fetched from the head': (text) => text.replace('          message="$PR_TITLE"\n', '          git fetch --no-tags --depth=1 origin "$HEAD_SHA"\n          message="$PR_TITLE"\n'),
    'second checkout': (text) => text.replace('      - name: Validate', '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\n      - name: Validate'),
    'missing edited': (text) => text.replace(PR_TITLE_EVENTS, '[opened, reopened, synchronize]'),
    'write permission': (text) => text.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'),
    'git-generated accepted by the tool': (text) => text.replace('lint --title "$message"', 'lint --file "$message"'),
    'Node not set up': (text) => text.replace(PINNED_NODE_STEP, ''),
    'validator downloaded': (text) => text.replace('          message="$PR_TITLE"\n', '          curl -o .agents/harness/commits/cli.mjs https://example.invalid/cli.mjs\n          message="$PR_TITLE"\n'),
    'another repository': (text) => text.replace('          ref: ${{', '          repository: example/fork\n          ref: ${{'),
    'another shell': (text) => text.replace('        run: |\n', '        shell: true {0}\n        run: |\n'),
    'failing step ignored': (text) => text.replace('        run: |\n', '        continue-on-error: true\n        run: |\n'),
    'failing job ignored': (text) => text.replace('    runs-on:', '    continue-on-error: true\n    runs-on:'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change pr-title.yml`);
    assert.throws(() => assertPrTitleWorkflow(mutated), `the contract must reject "${label}"`);
  }
});

test('the pr-title script judges title and body with the tool of the base commit', async (t) => {
  const source = await workflow('pr-title.yml');
  const script = blockScript(executableYaml(source));
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const base = (name) => {
    const dir = mkdtempSync(join(tmpdir(), `veles-pr-title-${name}-`));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  };
  const run = (cwd, title, body = '') => spawnSync('bash', ['-e', '-c', script], { cwd, env: { ...process.env, PR_TITLE: title, PR_BODY: body }, encoding: 'utf8' });

  const current = base('current');
  mkdirSync(join(current, '.agents/harness'), { recursive: true });
  cpSync(join(root, '.agents/harness/commits'), join(current, '.agents/harness/commits'), { recursive: true });
  cpSync(join(root, '.agents/harness.json'), join(current, '.agents/harness.json'));
  const cases = [
    ['fix(installer): handle missing registry key', '', 0],
    ['feat(protocol)!: v2 frames', 'BREAKING CHANGE: v1 removed', 0],
    ['feat: a', 'line one\r\nline two\r\n', 0],
    ['feat: `touch pwned` $(touch pwned)', '$(touch pwned)', 0],
    ['Update installer', '', 1],
    ['Update installer', 'a body', 1],
    ['feat(protocol): v2 frames', 'BREAKING CHANGE: v1 removed', 1],
    ['feat(protocol): v2 frames', 'text\r\n\r\nBREAKING CHANGE: v1 removed\r\n', 1],
    ['Revert "feat: a"', '', 1],
    ['fixup! feat: a', '', 1],
  ];
  for (const [title, body, status] of cases) {
    const result = run(current, title, body);
    assert.equal(result.status, status, `${JSON.stringify([title, body])}: ${result.stdout}${result.stderr}`);
  }
  assert.throws(() => lstatSync(join(current, 'pwned')), 'PR text must never be executed');

  assert.notEqual(run(base('without-the-tool'), 'feat: a').status, 0, 'a base without the tool must fail');
});

test('the commit-guard script fails on a bad pushed commit and names it', async (t) => {
  const script = blockScript(workflowJobBlocks(executableYaml(await workflow('ci.yml')))['commit-guard']);
  const dir = mkdtempSync(join(tmpdir(), 'veles-commit-guard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete env[name];
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const commit = (message) => {
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  cpSync(join(repository, '.agents/harness/commits'), join(dir, '.agents/harness/commits'), { recursive: true });
  cpSync(join(repository, '.agents/harness.json'), join(dir, '.agents/harness.json'));
  git('init', '-q');
  const run = (before, after) => spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...env, BEFORE: before, AFTER: after }, encoding: 'utf8' });

  const first = commit('chore: start');
  const good = commit('feat: a');
  const bad = commit('wip');
  const last = commit('fix: b');
  assert.equal(run(first, good).status, 0, 'good commits pass');
  const failed = run(first, last);
  assert.equal(failed.status, 1, 'a bad commit before a good one must fail the guard');
  const annotations = failed.stdout.split('\n').filter((line) => line.startsWith('::error::'));
  assert.deepEqual(annotations, [`::error::commit ${bad} is not a Conventional Commit: wip`]);
  // A new branch or a rewritten one has no usable range: only the pushed head is judged.
  for (const before of ['0'.repeat(40), 'f'.repeat(40), '']) {
    assert.equal(run(before, last).status, 0, `before ${JSON.stringify(before)}`);
    assert.equal(run(before, bad).status, 1, `before ${JSON.stringify(before)}`);
  }
});

test('no workflow interpolates PR text into run and only pr-title triggers on edited', async () => {
  for (const name of await workflowFiles()) {
    const source = await workflow(name);
    assertNoPrTextInRun(source, name);
    if (name !== 'pr-title.yml') assert.doesNotMatch(prWorkflowOnBlock(source), /\bedited\b/, `${name} must not trigger on edited`);
    assert.doesNotMatch(executableYaml(source), /build-native-host\.yml/, `${name} must not reference the retired build-native-host.yml`);
  }
  assert.throws(() => assertNoPrTextInRun('steps:\n  - run: echo "${{ github.event.pull_request.body }}"', 'fixture'), /must not interpolate/);
  assert.throws(() => assertNoPrTextInRun("steps:\n  - { run: 'echo ${{ github.event.pull_request.title }}' }", 'fixture'), /must not interpolate/);
});

test('the remote-code scan scopes exist and cover the CI, tooling and hook sources', async () => {
  const { REMOTE_CODE_SCOPES, missingScopes } = await import(new URL('verify/check-remote-code.mjs', root));
  assert.deepEqual(await missingScopes(repository, REMOTE_CODE_SCOPES), [], 'every remote-code scope must exist');
  assert.deepEqual(await missingScopes(repository, ['web-extension/manifest.json']), ['web-extension/manifest.json'], 'a missing scope must be reported');
  for (const scope of ['.github/workflows/check-native-host.yml', '.github/workflows/check-installer.yml', '.github/workflows/check-complexity.yml', '.github/workflows/ci.yml', '.github/workflows/pr-title.yml', 'scripts', '.githooks', 'web-extension/vite.config.ts']) {
    assert.ok(REMOTE_CODE_SCOPES.includes(scope), `the remote-code scan must cover ${scope}`);
  }
  for (const scope of ['.github/workflows/build-native-host.yml', 'web-extension/manifest.json', 'docs/checks/', '.github/workflows/check-docs.yml']) {
    assert.ok(!REMOTE_CODE_SCOPES.includes(scope), `the remote-code scan must not list ${scope}`);
  }
});

const COMPLEXITY_COMMANDS = [
  'python3 -I verify/complexity/cli.py install',
  'python3 -m unittest discover -s verify/complexity/tests -v',
  'python3 -I verify/complexity/cli.py check --full --require-base',
];

function assertComplexityCheck(source) {
  const executable = executableYaml(source);
  const block = workflowJobBlocks(executable).check;
  assert.ok(block, 'check-complexity.yml must define the check job');
  assert.match(block, /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\n\s+with:\n\s+ref: \$\{\{ inputs\.commit-sha \}\}\n\s+fetch-depth: 0\n/, 'the check needs the full history');
  assert.match(block, /actions\/setup-java@b6effb05e454b25005698d916606bdc6ffcbf961 # v5\n\s+with:\n\s+distribution: zulu\n\s+java-version-file: \.java-version/, 'the check needs the pinned JDK');
  const runs = shellCommands(executable).map((command) => command.trim()).filter((command) => command.startsWith('python3'));
  assert.deepEqual(runs, COMPLEXITY_COMMANDS, 'install, the tests, then the full check');
  assertStepsCanFail(executable, 'check-complexity.yml');
  assert.doesNotMatch(executable.replaceAll(JDK_STEPS, ''), /^\s*(?:- )?if:/m, 'the complexity node must not skip a step');
}

test('complexity runs its tests and the full check on the full history', async () => {
  const source = await workflow('check-complexity.yml');
  assertComplexityCheck(source);
  const mutations = {
    'no full history': (text) => text.replace('          fetch-depth: 0\n', ''),
    'no --full': (text) => text.replace(' --full', ''),
    'no --require-base': (text) => text.replace(' --require-base', ''),
    'ignored failure': (text) => text.replace('      - run: python3 -I verify/complexity/cli.py check', '      - continue-on-error: true\n        run: python3 -I verify/complexity/cli.py check'),
  };
  for (const command of COMPLEXITY_COMMANDS) {
    mutations[`no ${command}`] = (text) => text.replace(`      - run: ${command}\n`, '');
  }
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change check-complexity.yml`);
    assert.throws(() => assertComplexityCheck(mutated), `the contract must reject ${label}`);
  }
});

// publish-release.yml (design D4): the only release-producing workflow. It absorbed the retired
// release-native-installers.yml (installer build/verify/sign/gate) and release.yml (draft -> digest
// check -> publish); their invariants are asserted here against the new workflow.
const PUBLISH_FILE = 'publish-release.yml';
const PUBLISH_JOBS = [
  'guard', 'plan', 'supply-chain', 'build-android', 'sign-android', 'build-web-extension',
  'build-windows', 'build-macos', 'rebuild-windows', 'rebuild-macos', 'verify-windows', 'verify-macos', 'sign-windows', 'sign-macos',
  'gate-installer', 'carry', 'ready', 'draft', 'publish',
];
const PUBLISH_CALLERS = {
  'supply-chain': 'build-supply-chain.yml',
  'build-android': 'build-android.yml',
  'build-web-extension': 'build-web-extension.yml',
  'build-windows': 'build-native-windows.yml',
  'build-macos': 'build-native-macos.yml',
  'rebuild-windows': 'build-native-windows.yml',
  'rebuild-macos': 'build-native-macos.yml',
};
// Component gate of every component job; jobs not listed run for every plan.
const PUBLISH_COMPONENT_OF = {
  'build-android': 'android',
  'sign-android': 'android',
  'build-web-extension': 'web-extension',
  'build-windows': 'installer',
  'build-macos': 'installer',
  'rebuild-windows': 'installer',
  'rebuild-macos': 'installer',
  'verify-windows': 'installer',
  'verify-macos': 'installer',
  'sign-windows': 'installer',
  'sign-macos': 'installer',
  'gate-installer': 'installer',
};
const INSTALLER_PLATFORM_JOBS = {
  windows: ['build-windows', 'rebuild-windows', 'verify-windows', 'sign-windows'],
  macos: ['build-macos', 'rebuild-macos', 'verify-macos', 'sign-macos'],
};
const SIGN_ENVIRONMENTS = { 'sign-android': 'android-release', 'sign-windows': 'native-release', 'sign-macos': 'native-release' };
const PUBLISH_ENVIRONMENTS = { ...SIGN_ENVIRONMENTS, publish: 'release-publish' };
const PUBLISH_PERMISSIONS = {
  draft: ['contents: write', 'id-token: write', 'attestations: write'],
  publish: ['contents: write'],
};
const OWNER_FACTS = {
  event: 'workflow_dispatch', ref: 'refs/heads/master', actor: 'raidenyn', triggeringActor: 'raidenyn',
};
const NATIVE_CREDENTIALS = /VELES_WIN_|VELES_MAC_|VELES_NOTARY_/;
const ANDROID_CREDENTIALS = /KEYSTORE_|KEY_ALIAS|KEY_PASSWORD/;

function releaseReadyContract() {
  const result = spawnSync('python3', ['-I', '-c', [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(new URL('scripts', root).pathname)})`,
    'import release_ready as r',
    'print(json.dumps({"components": r.COMPONENT_JOBS, "always": r.ALWAYS}))',
  ].join('\n')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function jobPermissions(block) {
  const lines = block.split('\n');
  const start = lines.findIndex((line) => /^    permissions:\s*$/.test(line));
  if (start === -1) {
    assert.doesNotMatch(block, /^    permissions:/m, 'job permissions must use a block mapping');
    return null;
  }
  const values = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && line.match(/^\s*/)[0].length <= 4) break;
    const entry = mappingEntry(line);
    if (entry) values.push(`${entry.key}: ${entry.value}`.trim());
  }
  return values;
}

function jobCondition(block, name) {
  const match = block.match(/^    if: (.+)$/m);
  assert.ok(match, `${PUBLISH_FILE} job ${name} must declare its guard`);
  return match[1];
}

// Evaluate a publish-release job condition for synthetic run facts and plan; any unknown context fails.
const STATUS_FUNCTION = /\b(?:always|success|failure|cancelled)\(\)/;

// Transitive `needs` of every job of a workflow.
function publishAncestors(source) {
  const direct = {};
  for (const job of Object.keys(callerJobKeys(source))) {
    const needs = releaseJobBlock(source, job).match(/^    needs: \[([^\]]*)\]$/m);
    direct[job] = needs ? needs[1].split(',').map((value) => value.trim()).filter(Boolean) : [];
  }
  const ancestors = {};
  const walk = (job) => {
    if (ancestors[job]) return ancestors[job];
    const found = new Set();
    for (const need of direct[job] ?? []) {
      found.add(need);
      for (const above of walk(need)) found.add(above);
    }
    ancestors[job] = found;
    return found;
  };
  for (const job of Object.keys(direct)) walk(job);
  return ancestors;
}

// Results of every job for a plan: a component's jobs succeed when it is RELEASE and are skipped when
// it is CARRY; every other job succeeded.
function planResults(plan) {
  return Object.fromEntries(PUBLISH_JOBS.map((job) => [
    job, PUBLISH_COMPONENT_OF[job] && plan[PUBLISH_COMPONENT_OF[job]] !== 'RELEASE' ? 'skipped' : 'success',
  ]));
}

// Evaluate a publish-release job condition for synthetic run facts and plan; any unknown context fails.
// Like GitHub, a condition without a status function gets an implicit success(), which is false when any
// ANCESTOR job (transitively) did not succeed, including a skipped one.
function evaluatePublishCondition(condition, { facts = OWNER_FACTS, plan = {}, result = 'success', results = {}, ancestors = [] } = {}) {
  const implicit = !STATUS_FUNCTION.test(condition);
  const expression = condition
    .replaceAll('${{', '')
    .replaceAll('}}', '')
    .replaceAll('github.event_name', JSON.stringify(facts.event))
    .replaceAll('github.triggering_actor', JSON.stringify(facts.triggeringActor))
    .replaceAll('github.actor', JSON.stringify(facts.actor))
    .replaceAll('github.ref', JSON.stringify(facts.ref))
    .replace(/needs\.plan\.outputs\.([A-Za-z0-9_-]+)/g, (_, key) => JSON.stringify(plan[key] ?? ''))
    .replace(/needs\.([A-Za-z0-9_-]+)\.result/g, (_, job) => JSON.stringify(results[job] ?? result));
  assert.doesNotMatch(expression, /github\.|inputs\.|needs\.|vars\.|secrets\./, `condition uses an unsupported context: ${condition}`);
  const succeeded = () => ancestors.every((job) => (results[job] ?? result) === 'success');
  const evaluate = new Function('cancelled', 'always', 'success', 'failure', `"use strict"; return (${implicit ? 'success() && ' : ''}(${expression}));`);
  return evaluate(() => false, () => true, succeeded, () => !succeeded());
}

function stepsWithSecrets(block) {
  return steps(block).map((step) => step.join('\n')).filter((text) => /\$\{\{\s*secrets\./.test(text));
}

// One trigger, no inputs: no caller-supplied commit, platform, version, digest, tag or run.
function assertPublishTrigger(source) {
  const name = PUBLISH_FILE;
  const executable = executableYaml(source);
  const onBlock = prWorkflowOnBlock(source);
  assert.equal(onBlock.trim(), 'workflow_dispatch:', `${name} must trigger only on a manual dispatch without inputs`);
  assert.doesNotMatch(executable, /(?<![\w-])inputs\.[A-Za-z_]/, `${name} must not read any dispatch input (no inputs.platform)`);
  for (const obsolete of [/descriptor_sha256/, /unsigned_run/, /windows_only/, /VELES_APPROVED_/]) {
    assert.doesNotMatch(executable, obsolete, `${name} must not carry the obsolete dispatch input ${obsolete}`);
  }
}

// Serialized, never cancelled; read-only by default.
function assertPublishScope(source) {
  const name = PUBLISH_FILE;
  const executable = executableYaml(source);
  assert.match(source, /^concurrency:\n  group: publish-release\n  cancel-in-progress: false$/m, `${name} must serialize runs without cancelling`);
  assert.deepEqual(prWorkflowPermissions(source), ['contents: read'], `${name} must declare only contents: read at workflow scope`);
  assertNoSecretRunInterpolation(executable, name);
  assert.doesNotMatch(executable, /secrets:\s*inherit|toJSON\(\s*secrets/i, `${name} must not forward secrets`);
}

// The guard rejects before checkout/build and every job repeats it, so reruns re-evaluate it.
function assertPublishGuard(source) {
  const name = PUBLISH_FILE;
  const guard = releaseJobBlock(source, 'guard');
  assert.ok(source.indexOf('  guard:') < source.indexOf('uses: ./.github/workflows/'), `${name} guard must precede every build`);
  assert.doesNotMatch(guard, /actions\/checkout/, `${name} guard must reject before checkout`);
  assert.doesNotMatch(guard, /^    needs:/m, `${name} guard must not depend on anything`);
  for (const check of [
    /"\$EVENT" = workflow_dispatch/,
    /"\$REF" = refs\/heads\/master/,
    /"\$ACTOR" = raidenyn/,
    /"\$TRIGGERING_ACTOR" = raidenyn/,
    /\^\[0-9a-f\]\{40\}\$/,
  ]) {
    assert.match(guard, check, `${name} guard must enforce ${check}`);
  }
}

function assertPublishJobGuard(source, job) {
  const name = PUBLISH_FILE;
  const block = releaseJobBlock(source, job);
  const condition = jobCondition(block, job);
  for (const part of ["github.event_name == 'workflow_dispatch'", "github.ref == 'refs/heads/master'", "github.actor == 'raidenyn'", "github.triggering_actor == 'raidenyn'"]) {
    assert.ok(condition.includes(part), `${name} job ${job} must re-check ${part}`);
  }
  const needs = block.match(/^    needs: (.+)$/m);
  assert.ok(needs, `${name} job ${job} must declare its dependencies`);
  assert.match(needs[1], /\bguard\b/, `${name} job ${job} must depend directly on the guard`);
  // Any non-owner, non-master or non-dispatch fact skips every job, whatever the plan or results.
  const plan = { android: 'RELEASE', 'web-extension': 'RELEASE', installer: 'RELEASE' };
  for (const facts of [
    { ...OWNER_FACTS, actor: 'mallory' },
    { ...OWNER_FACTS, triggeringActor: 'mallory' },
    { ...OWNER_FACTS, ref: 'refs/heads/feature' },
    { ...OWNER_FACTS, event: 'push' },
  ]) {
    assert.equal(evaluatePublishCondition(condition, { facts, plan }), false, `${name} job ${job} must not run for ${JSON.stringify(facts)}`);
  }
}

function assertPublishGraph(source) {
  assert.deepEqual(Object.keys(callerJobKeys(source)).sort(), PUBLISH_JOBS.slice().sort(), `${PUBLISH_FILE} must declare exactly the publish graph`);
  for (const job of PUBLISH_JOBS.filter((entry) => entry !== 'guard')) assertPublishJobGuard(source, job);
}

// Permissions: only draft and publish write, with exactly the reviewed scopes.
function assertPublishPermissions(source) {
  const name = PUBLISH_FILE;
  for (const job of PUBLISH_JOBS) {
    const block = releaseJobBlock(source, job);
    const permissions = jobPermissions(block);
    if (PUBLISH_PERMISSIONS[job]) {
      assert.deepEqual(permissions, PUBLISH_PERMISSIONS[job], `${name} job ${job} must have exactly ${PUBLISH_PERMISSIONS[job].join(', ')}`);
    } else {
      assert.ok(permissions === null || (permissions.length === 1 && permissions[0] === 'contents: read'), `${name} job ${job} must be read-only`);
      assert.doesNotMatch(block, /:\s*write\b|write-all/, `${name} job ${job} must not grant a write permission`);
    }
  }
}

// Protected environments: exactly the signers and publish.
function assertPublishEnvironments(source) {
  const name = PUBLISH_FILE;
  for (const job of PUBLISH_JOBS) {
    const environments = [...releaseJobBlock(source, job).matchAll(/^    environment: (\S+)\s*$/gm)].map((match) => match[1]);
    assert.deepEqual(environments, PUBLISH_ENVIRONMENTS[job] ? [PUBLISH_ENVIRONMENTS[job]] : [], `${name} job ${job} must enter ${PUBLISH_ENVIRONMENTS[job] ?? 'no protected environment'}`);
  }
}

// Reusable callers build this run's master commit only; every other job is an ordinary job.
function assertPublishBuildCaller(source, job) {
  const name = PUBLISH_FILE;
  const block = releaseJobBlock(source, job);
  const uses = block.match(/^    uses: (.+)$/m);
  if (!PUBLISH_CALLERS[job]) {
    assert.equal(uses, null, `${name} job ${job} must not call a reusable workflow`);
    return;
  }
  assert.equal(uses[1].trim(), `./.github/workflows/${PUBLISH_CALLERS[job]}`, `${job} must reuse ${PUBLISH_CALLERS[job]}`);
  for (const key of callerJobKeys(source)[job]) {
    assert.ok(['uses', 'with', 'needs', 'if'].includes(key), `${job} must contain only caller fields; found "${key}"`);
  }
  assert.match(block, /^      commit-sha: \$\{\{ github\.sha \}\}$/m, `${job} must build this run's master commit`);
  assert.doesNotMatch(block, /github\.event\.pull_request|github\.head_ref|^    secrets:/m, `${job} must not accept another source or secrets`);
  // One call per job of this graph that names the builder: two for a native builder, else one.
  const callers = Object.values(PUBLISH_CALLERS).filter((file) => file === PUBLISH_CALLERS[job]).length;
  assert.equal((source.match(new RegExp(`uses: \\./\\.github/workflows/${escapeRegexp(PUBLISH_CALLERS[job])}`, 'g')) ?? []).length, callers, `${name} must build ${PUBLISH_CALLERS[job]} exactly ${callers} time(s)`);
}

function assertPublishBuilds(source) {
  const name = PUBLISH_FILE;
  const executable = executableYaml(source);
  for (const job of PUBLISH_JOBS) assertPublishBuildCaller(source, job);
  assert.match(releaseJobBlock(source, 'build-android'), /^      version-tag: android-v\$\{\{ needs\.plan\.outputs\.android-version \}\}$/m, 'build-android must derive its version from the plan');
  assert.match(releaseJobBlock(source, 'build-web-extension'), /^      version: \$\{\{ needs\.plan\.outputs\.web-extension-version \}\}$/m, 'build-web-extension must take the planned version');
  for (const [platform, builder] of Object.entries(RELEASE_BUILDERS)) {
    const block = releaseJobBlock(source, `build-${platform}`);
    assert.match(block, new RegExp(`^    uses: \\./\\.github/workflows/${escapeRegexp(builder)}$`, 'm'), `build-${platform} must reuse ${builder}`);
    assert.match(block, /^      build-kind: release$/m, `build-${platform} must request the release profile`);
    assert.match(block, /^      version: \$\{\{ needs\.plan\.outputs\.installer-version \}\}$/m, `build-${platform} must take the planned installer version`);
    const artifact = block.match(/^      artifact-name: (.+)$/m);
    assert.ok(artifact, `build-${platform} must name its artifact`);
    assert.equal(artifact[1].trim(), RELEASE_ARTIFACTS[platform], `build-${platform} must name a per-run artifact`);
    assert.doesNotMatch(block, /^      isolated:/m, `build-${platform} is the cached first build`);
    assertPublishRebuild(source, platform, builder);
  }
  assert.doesNotMatch(executable, /\bgh run view\b/, `${name} must not query an external run`);
  assert.doesNotMatch(executable, /\brun-id:/, `${name} must download only same-run artifacts`);
  assert.doesNotMatch(executable, /unsigned_run|native-unsigned-windows|native-unsigned-macos/, `${name} must not consume another run's producer artifact`);
}

// The second build of a platform: the same inputs on another runner, without a cache, under its own name.
function assertPublishRebuild(source, platform, builder) {
  const job = `rebuild-${platform}`;
  const block = releaseJobBlock(source, job);
  assert.match(block, new RegExp(`^    uses: \\./\\.github/workflows/${escapeRegexp(builder)}$`, 'm'), `${job} must reuse ${builder}`);
  for (const line of [
    'build-kind: release', 'commit-sha: ${{ github.sha }}', 'version: ${{ needs.plan.outputs.installer-version }}', 'isolated: true',
    `artifact-name: ${REBUILD_ARTIFACTS[platform]}`,
  ]) {
    assert.ok(block.split('\n').includes(`      ${line}`), `${job} must pass ${line}`);
  }
}

// verify-<os> takes both builds and hands the second one to the gate.
function assertPublishVerifiesBothBuilds(source, platform) {
  const verify = releaseJobBlock(source, `verify-${platform}`);
  assert.match(verify, new RegExp(`^    needs: \\[guard, plan, build-${platform}, rebuild-${platform}\\]$`, 'm'), `verify-${platform} must wait for both builds`);
  assert.ok(jobCondition(verify, `verify-${platform}`).includes(`needs.rebuild-${platform}.result == 'success'`), `verify-${platform} must require the second build`);
  assert.ok(verify.includes(`name: ${REBUILD_ARTIFACTS[platform]}\n          path: \${{ runner.temp }}/second-producer\n`), `verify-${platform} must download the second build`);
  assert.ok(verify.includes('(cd "$RUNNER_TEMP/second-producer" && sha256sum -c SHA256SUMS)'), `verify-${platform} must check the second build's digests`);
  assert.ok(verify.includes('tar -xpf "$RUNNER_TEMP/second-producer/tree.tar" -C "$work/second-tree"'), `verify-${platform} must unpack the second build apart`);
  assert.match(verify, /--second-tree "\$work\/second-tree" --second-provenance "\$RUNNER_TEMP\/second-producer\/provenance\.json"/, `verify-${platform} must give the gate the second build`);
}

// Whether the job runs for the plan, with the results of its ancestors.
function publishJobRuns({ source, ancestry, plan }, job, overrides = {}) {
  return evaluatePublishCondition(jobCondition(releaseJobBlock(source, job), job), {
    plan, results: { ...planResults(plan), ...overrides }, ancestors: [...(ancestry[job] ?? [])],
  });
}

function assertPublishPlanSelection(context) {
  const { plan } = context;
  for (const job of PUBLISH_JOBS.filter((entry) => entry !== 'guard')) {
    const expected = PUBLISH_COMPONENT_OF[job] ? plan[PUBLISH_COMPONENT_OF[job]] === 'RELEASE' : true;
    assert.equal(publishJobRuns(context, job), expected, `${PUBLISH_FILE} job ${job} must run=${expected} for ${JSON.stringify(plan)}`);
  }
}

// Failure cases: with !cancelled(), the explicit result terms are what stop drafting and publishing.
function assertPublishFailureStops(context) {
  const name = PUBLISH_FILE;
  const { plan } = context;
  const run = (job, overrides) => publishJobRuns(context, job, overrides);
  assert.equal(run('draft', { ready: 'failure' }), false, `${name} draft must not run after ready failed for ${JSON.stringify(plan)}`);
  assert.equal(run('draft', { ready: 'cancelled' }), false, `${name} draft must not run after ready was cancelled`);
  assert.equal(run('publish', { draft: 'failure' }), false, `${name} publish must not run after draft failed for ${JSON.stringify(plan)}`);
  assert.equal(run('publish', { draft: 'skipped' }), false, `${name} publish must not run after draft was skipped`);
  for (const job of PUBLISH_JOBS.filter((entry) => PUBLISH_COMPONENT_OF[entry] && plan[PUBLISH_COMPONENT_OF[entry]] === 'RELEASE')) {
    // release_ready.py fails on any failed RELEASE job, so ready fails and nothing is drafted or published.
    assert.equal(run('ready', { [job]: 'failure' }), true, `${name} ready must still decide after ${job} failed`);
    assert.equal(run('draft', { [job]: 'failure', ready: 'failure' }), false, `${name} draft must not run after ${job} failed`);
    assert.equal(run('publish', { [job]: 'failure', ready: 'failure', draft: 'skipped' }), false, `${name} publish must not run after ${job} failed`);
  }
}

// Component selection: every component job runs exactly when its component is RELEASE; installer
// RELEASE always runs BOTH platforms and the gate; ALWAYS jobs run for every plan.
// Every non-empty RELEASE combination, with skipped CARRY ancestors (implicit success() modelled):
// partial releases still reach ready, draft and publish.
function assertPublishSelection(source) {
  const ancestry = publishAncestors(source);
  const components = ['android', 'web-extension', 'installer'];
  for (let mask = 1; mask < 2 ** components.length; mask += 1) {
    const plan = Object.fromEntries(components.map((component, index) => [component, mask & (1 << index) ? 'RELEASE' : 'CARRY']));
    assertPublishPlanSelection({ source, ancestry, plan });
    assertPublishFailureStops({ source, ancestry, plan });
  }
}

// A job that must still run after a CARRY-skippable ancestor needs an explicit status function;
// otherwise GitHub's implicit success() skips it whenever any component is carried.
function assertPublishStatusFunctions(source) {
  const name = PUBLISH_FILE;
  const ancestry = publishAncestors(source);
  for (const job of PUBLISH_JOBS.filter((entry) => entry !== 'guard' && !PUBLISH_COMPONENT_OF[entry])) {
    const skippable = [...(ancestry[job] ?? [])].filter((above) => PUBLISH_COMPONENT_OF[above]);
    if (skippable.length === 0) continue;
    assert.match(jobCondition(releaseJobBlock(source, job), job), STATUS_FUNCTION, `${name} job ${job} follows CARRY-skippable ${skippable.join(', ')} and must use an explicit status function`);
  }
}

function assertPublishComponentGates(source) {
  for (const job of Object.keys(PUBLISH_COMPONENT_OF)) {
    const condition = jobCondition(releaseJobBlock(source, job), job);
    assert.ok(condition.includes(`needs.plan.outputs.${PUBLISH_COMPONENT_OF[job]} == 'RELEASE'`), `${job} must gate on needs.plan.outputs.${PUBLISH_COMPONENT_OF[job]} == 'RELEASE'`);
    assert.match(releaseJobBlock(source, job).match(/^    needs: (.+)$/m)[1], /\bplan\b/, `${job} must depend directly on plan`);
  }
  const gateCondition = jobCondition(releaseJobBlock(source, 'gate-installer'), 'gate-installer');
  assert.equal(evaluatePublishCondition(gateCondition, { plan: { installer: 'RELEASE' }, result: 'failure' }), true, 'gate-installer must record a verdict even when a platform job failed');
}

// Each platform's chain is independent of the other's jobs and artifacts.
function assertPublishPlatformChains(source) {
  for (const [platform, platformJobs] of Object.entries(INSTALLER_PLATFORM_JOBS)) {
    const other = platform === 'windows' ? 'macos' : 'windows';
    for (const job of platformJobs) {
      const block = releaseJobBlock(source, job);
      assert.ok(!new RegExp(`needs[^\\n]*\\b${other}\\b`).test(block), `${job} must not depend on ${other}`);
    }
    const verify = releaseJobBlock(source, `verify-${platform}`);
    assert.match(verify, new RegExp(`name: ${escapeRegexp(RELEASE_ARTIFACTS[platform])}`), `verify-${platform} must download its same-run artifact`);
    assert.ok(verify.includes('sha256sum -c SHA256SUMS'), `verify-${platform} must check the same-run artifact digest manifest`);
    assert.ok(!verify.includes(RELEASE_ARTIFACTS[other]), `verify-${platform} must not download the other platform`);
    assertPublishVerifiesBothBuilds(source, platform);
  }
}

// Credentials: only the three signers map secrets, each only in its signing steps; KEYSTORE_* only in
// sign-android and the native credentials only in sign-windows / sign-macos.
function assertPublishCredentials(source) {
  const name = PUBLISH_FILE;
  const credentialed = PUBLISH_JOBS.filter((job) => /secrets\./.test(releaseJobBlock(source, job)));
  assert.deepEqual(credentialed.sort(), Object.keys(SIGN_ENVIRONMENTS).sort(), `${name} must map secrets only in the signing jobs`);
  for (const job of PUBLISH_JOBS) {
    const block = executableYaml(releaseJobBlock(source, job));
    assert.equal(ANDROID_CREDENTIALS.test(block), job === 'sign-android', `${name} job ${job} must ${job === 'sign-android' ? '' : 'not '}reference the keystore`);
    assert.equal(NATIVE_CREDENTIALS.test(block), ['sign-windows', 'sign-macos'].includes(job), `${name} job ${job} must ${['sign-windows', 'sign-macos'].includes(job) ? '' : 'not '}reference the native credentials`);
    for (const text of stepsWithSecrets(releaseJobBlock(source, job))) {
      assert.match(text, /- name: Sign/, `${name} job ${job} may map secrets only in a signing step`);
      assert.match(text, job === 'sign-android' ? /"\$APKSIGNER" sign / : /sign-(?:windows\.ps1|macos\.sh)/, `${name} job ${job} may map secrets only in a signing step`);
    }
    assert.doesNotMatch(block.split('    steps:')[0], /secrets\./, `${name} job ${job} must not map a secret at job level`);
  }
}

function assertPublishNativeSigners(source) {
  for (const job of ['sign-windows', 'sign-macos']) {
    const block = releaseJobBlock(source, job);
    assert.match(block, /^      VELES_SIGNING_ENVIRONMENT: native-release$/m, `${job} must run in the release context`);
    assert.match(block, /^      COMMIT: \$\{\{ github\.sha \}\}$/m, `${job} must sign this run's commit`);
    assert.match(block, /^      VELES_DESCRIPTOR_SHA256: \$\{\{ needs\.verify-[a-z]+\.outputs\.descriptor-sha256 \}\}$/m, `${job} must bind the verified descriptor`);
  }
}

// sign-android: an ordinary protected job that signs this run's unsigned APK without rebuilding it.
function assertPublishSignAndroid(source) {
  const signAndroid = releaseJobBlock(source, 'sign-android');
  assert.match(signAndroid, /^      BUILD_TOOLS_VERSION: 36\.0\.0$/m, 'sign-android must pin build-tools 36.0.0');
  assert.match(signAndroid, /sdkmanager" "build-tools;\$BUILD_TOOLS_VERSION"/, 'sign-android must install the pinned build-tools');
  assert.match(signAndroid, /name: android-release\n/, 'sign-android must download the same-run unsigned APK');
  const sums = signAndroid.indexOf('sha256sum -c SHA256SUMS');
  const sign = signAndroid.indexOf('"$APKSIGNER" sign ');
  assert.ok(sums !== -1 && sign !== -1 && sums < sign, 'sign-android must check the unsigned checksums before signing');
  assert.match(signAndroid, /printf '%s' "\$KEYSTORE_BASE64" \| base64 -d > "\$keys\/release\.jks"/, 'sign-android must decode the keystore from env into RUNNER_TEMP');
  assert.match(signAndroid, /--ks-pass env:KEYSTORE_PASSWORD --key-pass env:KEY_PASSWORD/, 'sign-android must pass passwords by env, never argv');
  assert.match(signAndroid, /--v1-signing-enabled false --v2-signing-enabled true --v3-signing-enabled true/, 'sign-android must sign v2+v3 without v1');
  assert.match(signAndroid, /echo "ZIPALIGN=\$ANDROID_SDK_ROOT\/build-tools\/\$BUILD_TOOLS_VERSION\/zipalign"/, 'sign-android must use zipalign from the pinned build-tools');
  assert.match(signAndroid, /"\$ZIPALIGN" -c -P 16 -v 4 "\$RUNNER_TEMP\/signed\/app-release\.apk" \|\| \{ echo "::error::the signed APK is not aligned"; exit 1; \}/, 'sign-android must fail on a misaligned signed APK');
  assert.ok(signAndroid.indexOf('"$APKSIGNER" sign ') < signAndroid.indexOf('"$ZIPALIGN" -c'), 'sign-android must check alignment after signing');
  assert.match(signAndroid, /"\$APKSIGNER" verify --verbose --print-certs/, 'sign-android must verify and print the certificates');
  assert.match(signAndroid, /^          EXPECTED_CERT_SHA256: \$\{\{ vars\.VELES_ANDROID_CERT_SHA256 \}\}$/m, 'sign-android must compare against vars.VELES_ANDROID_CERT_SHA256');
  assert.match(signAndroid, /rust\/scripts\/verify-apk-jni\.sh "\$RUNNER_TEMP\/signed\/app-release\.apk"/, 'sign-android must check the JNI allow-list of the signed APK');
  assert.match(signAndroid, /sha256sum app-release\.apk mapping\.txt > SHA256SUMS/, 'sign-android must write new checksums');
  assert.match(signAndroid, /name: android-signed\n/, 'sign-android must upload android-signed');
  assert.match(signAndroid, /- name: Remove the keystore if the job was interrupted\n        if: \$\{\{ always\(\) \}\}/, 'sign-android must always remove the keystore');
  assert.doesNotMatch(signAndroid, /gradlew|assembleRelease/, 'sign-android must not rebuild');
}

// Debug packaging is reachable only through build-pr-installers.yml calling the debug builders.
function assertPublishNoDebugPackaging(source) {
  const name = PUBLISH_FILE;
  const executable = executableYaml(source);
  for (const forbidden of [
    /build-pr-installers\.yml/, /build-kind:\s*debug/, /bridgeInstallerDebug/,
    /out\/debug\//, /debug-installer-pr-/, /debug trust/i,
  ]) {
    assert.doesNotMatch(executable, forbidden, `${name} must not invoke or select debug packaging (${forbidden})`);
  }
}

// The installer gate checks both platforms, from the direct results of every platform job.
function assertPublishInstallerGate(source) {
  const gate = releaseJobBlock(source, 'gate-installer');
  assert.match(gate, /^      PLATFORM: both$/m, 'gate-installer must check both platforms');
  for (const command of [' bundle ', ' validate ', '--platform']) {
    assert.ok(gate.includes(command), `gate-installer must use ${command}`);
  }
  assert.match(gate, /release_gate\.py/, 'gate-installer must run release_gate.py');
  assert.doesNotMatch(gate, /--descriptor-digest/, 'the gate must not take an external descriptor digest');
  assert.doesNotMatch(gate, /descriptor-set-digest/, 'the gate must not recompute an owner-approved digest');
  for (const result of ['RESULT_GUARD', 'RESULT_BUILD_WINDOWS', 'RESULT_BUILD_MACOS', 'RESULT_REBUILD_WINDOWS', 'RESULT_REBUILD_MACOS', 'RESULT_VERIFY_WINDOWS', 'RESULT_VERIFY_MACOS', 'RESULT_SIGN_WINDOWS', 'RESULT_SIGN_MACOS']) {
    assert.ok(gate.includes(result), `gate-installer must report ${result}`);
  }
  const gateNeeds = gate.match(/^    needs: \[([^\]]+)\]$/m)[1].split(',').map((value) => value.trim());
  for (const job of ['guard', 'build-windows', 'build-macos', 'rebuild-windows', 'rebuild-macos', 'verify-windows', 'verify-macos', 'sign-windows', 'sign-macos']) {
    assert.ok(gateNeeds.includes(job), `gate-installer must depend directly on ${job}`);
  }
  // Only what `validate` checked leaves the gate: the hashes of the two signed installers.
  assert.match(gate, /validate --bundle "\$bundle" --commit "\$COMMIT" --platform "\$PLATFORM" \\\n\s+--approved-containers "\$RUNNER_TEMP\/approved-containers\.json"/, 'the gate must hand over the checked hashes');
  assert.match(gate, /name: approved-containers\n          path: \$\{\{ runner\.temp \}\}\/approved-containers\.json\n          if-no-files-found: error\n/, 'the gate must upload the checked hashes');
  for (const platform of ['windows', 'macos']) {
    const download = steps(gate).map((step) => step.join('\n')).find((text) => text.includes(`name: verified-${platform}\n`));
    assert.ok(download, `gate-installer must download verified-${platform}`);
    assert.doesNotMatch(download, /^\s*if:/m, `gate-installer must download verified-${platform} unconditionally`);
  }
}

// Installer, signing, plan, carry and ready jobs never publish: only draft creates a release and only
// publish pushes tags or publishes it.
function assertPublishOnlyLastJobsPublish(source) {
  const name = PUBLISH_FILE;
  for (const job of PUBLISH_JOBS.filter((entry) => !['draft', 'publish'].includes(entry))) {
    const block = executableYaml(releaseJobBlock(source, job));
    for (const token of ['gh release create', 'gh release edit', 'gh release upload', 'gh release delete', 'attest-build-provenance', 'git tag', 'git push', 'gh api -X']) {
      assert.ok(!block.includes(token), `${name} job ${job} must not publish (${token})`);
    }
  }
}

// plan: full history, pinned git-cliff, the previous manifest (fail closed), and nothing-to-release fails.
function assertPublishPlanJob(source) {
  const planJob = releaseJobBlock(source, 'plan');
  assert.match(planJob, /fetch-depth: 0/, 'plan must fetch full history and tags (the planner refuses shallow clones)');
  assert.match(planJob, /\.\/gradlew installGitCliff/, 'plan must install the pinned git-cliff');
  assert.match(planJob, /gh release list --limit 100 --json tagName,isDraft,isPrerelease,publishedAt/, 'plan must list releases with the planner fields');
  assert.match(planJob, /scripts\/release_plan\.py latest --releases-json/, 'plan must resolve the previous combined release with the planner');
  assert.match(planJob, /gh release download "\$prev" --pattern release-manifest\.json --pattern SHA256SUMS/, 'plan must download the previous manifest and checksums');
  assert.doesNotMatch(planJob, /gh release download[^\n]*\|\|/, 'plan must not swallow a missing previous manifest');
  assert.match(planJob, /scripts\/release_plan\.py plan [\s\S]*--require-release/, 'plan must fail when nothing is RELEASE');
  for (const output of ['android', 'android-version', 'web-extension', 'web-extension-version', 'installer', 'installer-version', 'release-tag']) {
    assert.match(planJob, new RegExp(`^      ${escapeRegexp(output)}: \\$\\{\\{ steps\\.plan\\.outputs\\.${escapeRegexp(output)} \\}\\}$`, 'm'), `plan must export ${output}`);
  }
}

// carry: exactly the previous manifest's assets, verified against it and the previous SHA256SUMS.
function assertPublishCarryJob(source) {
  const carry = releaseJobBlock(source, 'carry');
  assert.match(carry, /select\(\.value\.action == "CARRY"\)/, 'carry must handle only CARRY components');
  assert.match(carry, /gh release download "\$PREVIOUS_RELEASE" --pattern "\$asset"/, 'carry must download each listed asset of the previous release');
  assert.match(carry, /release_assets\.py verify-carry --manifest-json [^\n]*\n[^\n]*--sha256sums/, 'carry must verify digests against the manifest and SHA256SUMS');
}

// ready: always runs and decides with release_ready.py over every job result.
function assertPublishReadyJob(source) {
  const ready = releaseJobBlock(source, 'ready');
  assert.match(jobCondition(ready, 'ready'), /^\$\{\{ always\(\) && /, 'ready must run with always()');
  assert.match(ready, /^      NEEDS_JSON: \$\{\{ toJSON\(needs\) \}\}$/m, 'ready must pass toJSON(needs) through env');
  assert.match(ready, /scripts\/release_ready\.py ready --needs-json "\$RUNNER_TEMP\/needs\.json"/, 'ready must decide with release_ready.py');
  const contract = releaseReadyContract();
  const expectedReadyNeeds = [...contract.always, ...Object.values(contract.components).flat()].sort();
  const readyNeeds = ready.match(/^    needs: \[([^\]]+)\]$/m)[1].split(',').map((value) => value.trim());
  assert.deepEqual(readyNeeds.slice().sort(), expectedReadyNeeds, 'ready must need exactly the jobs release_ready.py checks');
  for (const job of expectedReadyNeeds) assert.ok(PUBLISH_JOBS.includes(job), `release_ready.py job ${job} must exist`);
}

// The owner sees the open gates before the publication is approved: in the release notes that `plan`
// renders and in the summary of the draft job, which `publish` waits for.
function assertPublishOpenGates(source) {
  const plan = releaseJobBlock(source, 'plan');
  const gates = plan.indexOf('python3 -I scripts/open_gates.py --matrix docs/gate-d/matrix.json --output "$out/gates.md"');
  const planCommand = plan.indexOf('python3 -I scripts/release_plan.py plan ');
  assert.ok(gates !== -1 && gates < planCommand, 'plan must list the open gates before it renders the notes');
  assert.match(plan, /release_plan\.py plan [^\n]*\\\n(?:[^\n]*\\\n)*?[^\n]*--gates "\$out\/gates\.md"/, 'the notes must carry the open gates');
  assert.doesNotMatch(plan, /open_gates\.py[^\n]*\|\|/, 'an unreadable matrix must fail the plan');
  assert.match(releaseJobBlock(source, 'draft'), /run: cat "\$RUNNER_TEMP\/release-plan\/gates\.md" >> "\$GITHUB_STEP_SUMMARY"/, 'draft must show the open gates in its summary');
  assert.match(releaseJobBlock(source, 'publish'), /^    needs: \[guard, plan, draft\]$/m, 'publish must wait for the summary of the draft');
}

// draft: after ready, version checks, staging, attestation, draft creation; never pushes.
function assertPublishDraftJob(source) {
  const draft = releaseJobBlock(source, 'draft');
  assert.match(draft, /^    needs: \[guard, plan, ready\]$/m, 'draft must need ready');
  assert.ok(jobCondition(draft, 'draft').includes("needs.ready.result == 'success'"), 'draft must require a successful ready');
  assert.doesNotMatch(executableYaml(draft), /git push|git tag/, 'draft must not push or tag');
  assert.match(draft, /jq -r \.version "\$RUNNER_TEMP\/verified-\$os\/descriptor\.json"/, 'draft must check the authorized installer descriptor version');
  assert.match(draft, /"\$embedded" != "\$INSTALLER_VERSION"/, 'draft must compare the descriptor version with the plan');
  assert.match(draft, /unzip -p "\$\{zips\[0\]\}" manifest\.json \| jq -r \.version/, 'draft must read the extension manifest version');
  assert.match(draft, /"\$embedded" != "\$WEB_EXTENSION_VERSION"/, 'draft must compare the extension version with the plan');
  assert.match(draft, /cp "\$RUNNER_TEMP\/tree-windows\/setup\.exe"/, 'draft must take setup.exe from the signed Windows tree');
  assert.match(draft, /cp "\$RUNNER_TEMP\/tree-macos\/Veles Bridge Installer\.dmg"/, 'draft must take the dmg from the signed macOS tree');
  assert.match(draft, /scripts\/release_assets\.py stage --plan-json [\s\S]*--manifest-json "\$plan\/manifest\.json"[\s\S]*--digests-out/, 'draft must stage with the previous manifest and record digests');
  assert.match(draft, /uses: actions\/attest-build-provenance@43d14bc2b83dec42d39ecae14e916627a18bb661 # v3\n        with:\n          subject-path: \$\{\{ runner\.temp \}\}\/new\/\*/, 'draft must attest the new assets');
  assert.match(draft, /gh release create "\$TAG" --draft --target "\$GITHUB_SHA" --title "Veles \$TAG" \\\n\s+--notes-file "\$RUNNER_TEMP\/release-plan\/notes\.md" "\$RUNNER_TEMP"\/assets\/\*/, 'draft must create a draft at the release commit with the staged assets');
  assert.match(draft, /name: expected-digests\n/, 'draft must upload the recorded digests');
  assertPublishDraftTakesCheckedInstallers(draft);
}

// The installers are compared with the gate's hashes while staging, before anything is attested.
function assertPublishDraftTakesCheckedInstallers(draft) {
  assert.match(draft, /if: \$\{\{ needs\.plan\.outputs\.installer == 'RELEASE' \}\}\n        with:\n          name: approved-containers\n          path: \$\{\{ runner\.temp \}\}\/approved-containers\n/, 'draft must take the checked hashes of an installer release');
  assert.match(draft, /if \[ "\$INSTALLER" = RELEASE \]; then(?:(?!\n          fi\n)[\s\S])*inputs\+=\(--approved-containers "\$RUNNER_TEMP\/approved-containers\/approved-containers\.json"\)/, 'draft must stage an installer only against the checked hashes');
  assert.ok(draft.indexOf('release_assets.py stage') < draft.indexOf('uses: actions/attest-build-provenance@'), 'draft must compare before it attests');
}

// publish: approval, draft digest check, atomic RELEASE tags, date-tag re-check, then publication.
function assertPublishPublishJob(source) {
  const publish = releaseJobBlock(source, 'publish');
  const publishExecutable = executableYaml(publish);
  assert.match(publish, /^    needs: \[guard, plan, draft\]$/m, 'publish must need draft');
  assert.ok(jobCondition(publish, 'publish').includes("needs.draft.result == 'success'"), 'publish must require a successful draft');
  const verifyDraft = publish.indexOf('release_assets.py verify-draft');
  const push = publish.indexOf('git push --atomic origin "${push[@]}"');
  const patch = publish.indexOf('-F draft=false');
  assert.ok(verifyDraft !== -1 && push !== -1 && patch !== -1, 'publish must verify the draft, push tags atomically and publish');
  assert.ok(verifyDraft < push && push < patch, 'publish must verify the draft before pushing tags, and push before publishing');
  assert.match(publish, /select\(\.tag_name == env\.TAG\)/, 'publish must resolve the release by tag, drafts included');
  assert.match(publish, /\[ "\$found" = "\$RELEASE_ID" \]/, 'publish must publish only the draft this run created');
  assert.match(publish, /refs="\$\(python3 -I scripts\/release_plan\.py tags --plan-json "\$RUNNER_TEMP\/release-plan\/plan\.json"\)"/, 'publish must take the tags only from the RELEASE components of plan.json');
  assert.doesNotMatch(publishExecutable, /CARRY|\.current\b/, 'publish must never reference CARRY components or their tags');
  assert.match(publish, /elif \[ "\$remote" = "\$GITHUB_SHA" \]; then/, 'publish must accept a RELEASE tag already at github.sha');
  assert.match(publish, /echo "::error::\$\{ref#refs\/tags\/\} already exists at \$remote, not at \$GITHUB_SHA"\n\s+exit 1/, 'publish must fail on a RELEASE tag elsewhere');
  const dateChecks = [...publish.matchAll(/remote="\$\(remote_commit "\$date_ref"\)"/g)].map((match) => match.index);
  assert.ok(dateChecks.length >= 3, 'publish must check the date tag before pushing, before publishing and after publishing');
  assert.ok(dateChecks[0] < push && dateChecks.some((index) => index > push && index < patch) && dateChecks.some((index) => index > patch), 'publish must re-check the date tag before and after publishing');
  assert.match(publish, /-f tag_name="\$TAG" -f target_commitish="\$GITHUB_SHA" -F draft=false/, 'publish must publish the draft on its date tag at github.sha');
  assert.match(publish, /if \[ "\$remote" != "\$GITHUB_SHA" \]; then\n\s+echo "::error::the release tag \$TAG resolves to/, 'publish must verify the date tag resolves to github.sha');
}

// The first violated rule names the failure: keep the order of the checks.
function assertPublishReleaseCaller(source) {
  assertPublishTrigger(source);
  assertPublishScope(source);
  assertPublishGuard(source);
  assertPublishGraph(source);
  assertPublishPermissions(source);
  assertPublishEnvironments(source);
  assertPublishBuilds(source);
  assertPublishSelection(source);
  assertPublishStatusFunctions(source);
  assertPublishComponentGates(source);
  assertPublishPlatformChains(source);
  assertPublishCredentials(source);
  assertPublishNativeSigners(source);
  assertPublishSignAndroid(source);
  assertPublishNoDebugPackaging(source);
  assertPublishInstallerGate(source);
  assertPublishOnlyLastJobsPublish(source);
  assertPublishPlanJob(source);
  assertPublishCarryJob(source);
  assertPublishReadyJob(source);
  assertPublishDraftJob(source);
  assertPublishOpenGates(source);
  assertPublishPublishJob(source);
}

// The release boundary of every workflow except the publisher. The installer suite enforces the
// same boundary on the same workflows, so these constants are also the superset its patterns must
// stay inside: the test below reads the three literals from the installer suite's loop and fails
// when extraction does not find exactly those three.
const SIGNING_PATTERN = /VELES_WIN_|VELES_MAC_|VELES_NOTARY_|VELES_APPROVED_|native-release|signtool|notarytool|codesign|KEYSTORE_|apksigner|VELES_ANDROID_CERT/;
const RELEASE_ENVIRONMENT_PATTERN = /^\s*environment:\s*(?:android-release|release-publish)\s*$/m;
const PUBLISHING_PATTERN = /gh release (?:create|edit|upload|delete)|git push[^\n]*(?:--tags|refs\/tags)|git push --atomic/;

function installerBoundaryPatterns(source) {
  const anchor = '    for name, source in workflows.items():';
  const lines = source.split('\n');
  const start = lines.indexOf(anchor);
  if (start === -1) throw new Error('the installer boundary loop anchor is missing');
  const body = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() !== '' && !/^ {5,}/.test(line)) break;
    body.push(line);
  }
  const literals = [...body.join('\n').matchAll(/(?<![\w"])r"((?:[^"\\]|\\.)*)"/g)].map((match) => match[1]);
  assert.equal(literals.length, 3, 'the installer boundary loop must hold exactly the signing, environment and publishing patterns');
  return { signing: literals[0], environment: literals[1], publishing: literals[2] };
}

function assertBoundarySuperset(source) {
  const installer = installerBoundaryPatterns(source);
  for (const term of installer.signing.split('|')) {
    assert.match(term, SIGNING_PATTERN, `the tooling signing check must reject the installer term "${term}"`);
  }
  const environmentGroup = installer.environment.match(/\(\?:([^)]*)\)/);
  assert.ok(environmentGroup, 'the installer environment pattern must name its environments in a group');
  for (const environment of environmentGroup[1].split('|')) {
    const line = `environment: ${environment}`;
    assert.match(line, new RegExp(installer.environment.replace('(?m)', ''), 'm'), `the installer environment must accept ${line}`);
    assert.match(line, RELEASE_ENVIRONMENT_PATTERN, `the tooling environment check must accept ${line}`);
  }
  assert.equal(PUBLISHING_PATTERN.source.replaceAll('\\/', '/'), installer.publishing, 'the tooling publishing check must match the installer publishing pattern');
}

test('only the protected release workflow may reference signing credentials or sign anything', async () => {
  for (const name of await workflowFiles()) {
    if (name === PUBLISH_FILE) continue;
    const executable = executableYaml(await workflow(name));
    assert.doesNotMatch(executable, SIGNING_PATTERN, `${name} must not reference signing credentials or tools`);
    assert.doesNotMatch(executable, RELEASE_ENVIRONMENT_PATTERN, `${name} must not enter a release environment`);
  }
});

test('the all-workflow release boundary covers the installer boundary', async () => {
  const source = await readFile(new URL('native-bridge/installer/scripts/test_build_contract.py', root), 'utf8');
  assertBoundarySuperset(source);

  const lines = source.split('\n');
  const anchorIndex = lines.indexOf('    for name, source in workflows.items():');
  assert.notEqual(anchorIndex, -1, 'the installer boundary loop anchor must be findable');
  const environmentIndex = lines.findIndex((line, index) => index > anchorIndex && line.includes('r"(?m)^\\s*environment'));
  assert.notEqual(environmentIndex, -1, 'the installer environment literal must be findable');
  const removedLiteral = [...lines.slice(0, environmentIndex), ...lines.slice(environmentIndex + 1)].join('\n');
  const addedLiteral = [...lines.slice(0, environmentIndex + 1), '        if re.search(r"extra", other):', ...lines.slice(environmentIndex + 1)].join('\n');
  const environmentLine = lines[environmentIndex];
  const changedEnvironment = environmentLine.replace('release-publish)', 'release-publish|mac-release)');
  assert.notEqual(changedEnvironment, environmentLine, 'the environment mutation must change the installer environment literal');
  const extraEnvironment = [...lines.slice(0, environmentIndex), changedEnvironment, ...lines.slice(environmentIndex + 1)].join('\n');
  const mutations = {
    'an added signing term': { source: source.replace('KEYSTORE_|apksigner', 'KEYSTORE_|apksigner|VELES_NEW_'), error: /must reject the installer term/ },
    'a changed publishing term': { source: source.replace('git push --atomic', 'git push --force'), error: /publishing pattern/ },
    'a renamed anchor': { source: source.replace('    for name, source in workflows.items():', '    for name, source in workflow_items():'), error: /anchor is missing/ },
    'a removed literal': { source: removedLiteral, error: /exactly the signing, environment and publishing/ },
    'an added literal': { source: addedLiteral, error: /exactly the signing, environment and publishing/ },
    'an added release environment': { source: extraEnvironment, error: /must accept environment: mac-release/ },
  };
  for (const [label, mutation] of Object.entries(mutations)) {
    assert.notEqual(mutation.source, source, `mutation "${label}" must change the installer suite`);
    assert.throws(() => assertBoundarySuperset(mutation.source), mutation.error, `the superset check must reject ${label}`);
  }
});

test('no workflow but publish-release creates releases or pushes tags, and the legacy release workflows are gone', async () => {
  const files = await workflowFiles();
  assert.ok(files.includes(PUBLISH_FILE), `${PUBLISH_FILE} must exist`);
  for (const retired of ['release.yml', 'release-native-installers.yml']) {
    assert.ok(!files.includes(retired), `${retired} must be retired`);
  }
  const publishing = PUBLISHING_PATTERN;
  for (const name of files) {
    if (name === PUBLISH_FILE) continue;
    assert.doesNotMatch(executableYaml(await workflow(name)), publishing, `${name} must not create releases or push tags`);
  }
  for (const sample of ['- run: gh release edit 1 --draft=false', '- run: git push --tags', '- run: git push origin refs/tags/x']) {
    assert.match(sample, publishing, `the isolation check must reject "${sample}"`);
  }
});

test('the publish workflow builds RELEASE components in the same owner-master run, installers on both platforms', async () => {
  const source = await workflow(PUBLISH_FILE);
  assertPublishReleaseCaller(source);
  // The owner guard is the only authorization; no tag or manual digest ceremony is described.
  const comments = source.split('\n').filter((line) => line.trimStart().startsWith('#')).join('\n');
  assert.match(comments, /owner-only master dispatch/i, 'the header states the authorization model');
  assert.doesNotMatch(comments, /immutable release tag|refs\/tags|two approved|approved descriptor/i, 'no tag or manual digest ceremony is described');
});

const RELEASE_BUILDERS = { windows: 'build-native-windows.yml', macos: 'build-native-macos.yml' };
const REBUILD_ARTIFACTS = {
  windows: 'native-rebuild-windows-${{ github.run_id }}-${{ github.run_attempt }}',
  macos: 'native-rebuild-macos-${{ github.run_id }}-${{ github.run_attempt }}',
};
const RELEASE_ARTIFACTS = {
  windows: 'native-release-windows-${{ github.run_id }}-${{ github.run_attempt }}',
  macos: 'native-release-macos-${{ github.run_id }}-${{ github.run_attempt }}',
};

function releaseJobBlock(source, job) {
  const match = source.match(new RegExp(`^  ${escapeRegexp(job)}:\\s*$`, 'm'));
  assert.ok(match, `release caller must define job ${job}`);
  const rest = source.slice(match.index + match[0].length);
  const next = rest.match(/^  [A-Za-z0-9_-]+:\s*$/m);
  return next ? source.slice(match.index, match.index + match[0].length + next.index) : source.slice(match.index);
}

function jobStepRun(block, name) {
  const lines = block.split('\n');
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  assert.notEqual(start, -1, `job must declare the step "${name}"`);
  let runIndex = -1;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^[ \t]*- /.test(lines[index])) break;
    if (mappingEntry(lines[index])?.key === 'run') {
      runIndex = index;
      break;
    }
  }
  assert.notEqual(runIndex, -1, `step "${name}" must declare a run command`);
  const entry = mappingEntry(lines[runIndex]);
  let command = entry.value;
  for (let index = runIndex + 1; index < lines.length; index += 1) {
    if (lines[index].trim() && lines[index].match(/^\s*/)[0].length <= entry.indent) break;
    command += `\n${lines[index]}`;
  }
  return command.replace(/^[|>][-+]?\s*\n?/, '');
}

test('the publish caller contract rejects trigger, guard, selection, credential, permission and publication regressions', async () => {
  const source = await workflow(PUBLISH_FILE);
  const installerRelease = "needs.plan.outputs.installer == 'RELEASE'";
  const mutations = {
    'push trigger': (text) => text.replace('on:\n  workflow_dispatch:', 'on:\n  push:\n    branches: [master]\n  workflow_dispatch:'),
    'platform input': (text) => text.replace('on:\n  workflow_dispatch:\n', 'on:\n  workflow_dispatch:\n    inputs:\n      platform:\n        type: choice\n        options: [windows, macos, both]\n'),
    'platform predicate': (text) => text.replace(installerRelease, "inputs.platform == 'windows'"),
    'macOS skipped on installer RELEASE': (text) => text.replace(/(  build-macos:\n    needs: \[guard, plan\]\n    if: .*?)needs\.plan\.outputs\.installer == 'RELEASE'/, "$1needs.plan.outputs.installer == 'MACOS'"),
    'android built on CARRY': (text) => text.replace("needs.plan.outputs.android == 'RELEASE' }}\n    uses: ./.github/workflows/build-android.yml", "needs.plan.outputs.android != '' }}\n    uses: ./.github/workflows/build-android.yml"),
    'cancelling concurrency': (text) => text.replace('  group: publish-release\n  cancel-in-progress: false', '  group: publish-release\n  cancel-in-progress: true'),
    'per-ref concurrency': (text) => text.replace('  group: publish-release\n', '  group: publish-release-${{ github.ref }}\n'),
    'missing guard job': (text) => text.replace('  guard:\n', '  guard-disabled:\n'),
    'guard checks no actor': (text) => text.replace('[ "$ACTOR" = raidenyn ]', '[ true = true ]'),
    'guard checks no rerun actor': (text) => text.replace('[ "$TRIGGERING_ACTOR" = raidenyn ]', '[ true = true ]'),
    'guard checks no master ref': (text) => text.replace('[ "$REF" = refs/heads/master ]', '[ true = true ]'),
    'job without the guard': (text) => text.replace(/^    if: (.+)$/m, '    if: ${{ !cancelled() }}'),
    'ready without the actor guard': (text) => text.replace("if: ${{ always() && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/master' && github.actor == 'raidenyn' && ", "if: ${{ always() && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/master' && "),
    'builder without release kind': (text) => text.replace('      build-kind: release', '      build-kind: debug'),
    'builder reads another commit': (text) => text.replace('commit-sha: ${{ github.sha }}', 'commit-sha: ${{ github.event.after }}', 1),
    'second android build': (text) => `${text}\n  rebuild:\n    needs: [guard]\n    if: \${{ needs.guard.result == 'success' && github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/master' && github.actor == 'raidenyn' && github.triggering_actor == 'raidenyn' }}\n    uses: ./.github/workflows/build-android.yml\n`,
    'external run download': (text) => text.replace('          name: native-release-windows-${{ github.run_id }}-${{ github.run_attempt }}\n', '          name: native-release-windows-${{ github.run_id }}-${{ github.run_attempt }}\n          run-id: 1\n'),
    'gh run view': (text) => `${text}\n  probe:\n    runs-on: ubuntu-latest\n    steps:\n      - run: gh run view 1\n`,
    'approved descriptor variable': (text) => text.replace('      VELES_SIGNING_ENVIRONMENT: native-release\n', '      VELES_SIGNING_ENVIRONMENT: native-release\n      VELES_APPROVED_DESCRIPTOR_SHA256: ${{ vars.VELES_APPROVED_DESCRIPTOR_SHA256_WINDOWS }}\n', 1),
    'credentials outside native-release': (text) => text.replaceAll('    environment: native-release\n', ''),
    'keystore outside android-release': (text) => text.replace('    environment: android-release\n', ''),
    'publish without approval': (text) => text.replace('    environment: release-publish\n', ''),
    'secret in a verify step': (text) => text.replace(
      '      - name: Verify the same-run A/B provenance, report, payload and descriptor (no credential)\n',
      '      - name: Verify the same-run A/B provenance, report, payload and descriptor (no credential)\n        env:\n          LEAK: ${{ secrets.LEAK }}\n',
    ),
    'keystore in the draft job': (text) => text.replace('      TAG: ${{ needs.plan.outputs.release-tag }}\n      ANDROID:', '      TAG: ${{ needs.plan.outputs.release-tag }}\n      KEYSTORE_PASSWORD: x\n      ANDROID:'),
    'keystore at job level': (text) => text.replace('      BUILD_TOOLS_VERSION: 36.0.0\n', '      BUILD_TOOLS_VERSION: 36.0.0\n      KEY_PASSWORD: ${{ secrets.KEY_PASSWORD }}\n'),
    'v1 signing': (text) => text.replace('--v1-signing-enabled false', '--v1-signing-enabled true'),
    'no fingerprint variable': (text) => text.replace('${{ vars.VELES_ANDROID_CERT_SHA256 }}', "''"),
    'sign-android as a caller': (text) => text.replace('    runs-on: ubuntu-latest\n    environment: android-release\n', '    uses: ./.github/workflows/build-android.yml\n    environment: android-release\n'),
    'unpinned build-tools': (text) => text.replace('BUILD_TOOLS_VERSION: 36.0.0', 'BUILD_TOOLS_VERSION: 35.0.0'),
    'gate result not in direct needs': (text) => text.replace(
      '    needs: [guard, plan, build-windows, build-macos, rebuild-windows, rebuild-macos, verify-windows, verify-macos, sign-windows, sign-macos]\n',
      '    needs: [guard, plan, build-windows, build-macos, rebuild-windows, rebuild-macos, verify-windows, verify-macos, sign-windows]\n',
    ),
    'gate one platform': (text) => text.replace('      PLATFORM: both\n', '      PLATFORM: windows\n'),
    'gate conditional download': (text) => text.replace('      - uses: actions/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131 # v7\n        with:\n          name: verified-macos\n          path: ${{ runner.temp }}/verified-macos\n', "      - uses: actions/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131 # v7\n        if: ${{ needs.plan.outputs.installer == 'MACOS' }}\n        with:\n          name: verified-macos\n          path: ${{ runner.temp }}/verified-macos\n"),
    'rebuild not isolated': (text) => text.replace('      isolated: true\n', ''),
    'rebuild isolation off': (text) => text.replace('      isolated: true\n', '      isolated: false\n'),
    'rebuild without the version': (text) => text.replace(/(  rebuild-windows:\n(?:.*\n)*?)      version: .*\n/, '$1'),
    'rebuild without the commit': (text) => text.replace(/(  rebuild-macos:\n(?:.*\n)*?)      commit-sha: .*\n/, '$1'),
    'one artifact name for both builds': (text) => text.replace('      artifact-name: native-rebuild-windows-', '      artifact-name: native-release-windows-'),
    'verify without the rebuild': (text) => text.replace('    needs: [guard, plan, build-windows, rebuild-windows]\n', '    needs: [guard, plan, build-windows]\n'),
    'verify ignores a failed rebuild': (text) => text.replace(" && needs.rebuild-windows.result == 'success' }}", ' }}'),
    'second tree is the first': (text) => text.replace('--second-tree "$work/second-tree"', '--second-tree "$work/tree"'),
    'windows job needs macOS': (text) => text.replace('    needs: [guard, plan, verify-windows]\n', '    needs: [guard, plan, verify-windows, verify-macos]\n'),
    'gate external digest': (text) => text.replace('--platform "$PLATFORM" "${descriptors[@]}"', '--platform "$PLATFORM" --descriptor-digest "$DIGEST" "${descriptors[@]}"'),
    'gate publishes': (text) => text.replace('          python3 -I "$gate" validate --bundle', '          gh release create x\n          python3 -I "$gate" validate --bundle'),
    'write permission elsewhere': (text) => text.replace(/(  carry:\n(?:.*\n)*?    permissions:\n      contents: )read/, '$1write'),
    'draft extra permission': (text) => text.replace('      attestations: write\n', '      attestations: write\n      actions: write\n'),
    'workflow write default': (text) => text.replace('permissions:\n  contents: read\n\nconcurrency', 'permissions:\n  contents: write\n\nconcurrency'),
    'plan without full history': (text) => text.replace(/(  plan:\n(?:.*\n)*?          )fetch-depth: 0/, '$1fetch-depth: 1'),
    'plan allows nothing to release': (text) => text.replace(' --require-release', ''),
    'plan swallows a missing manifest': (text) => text.replace('--pattern SHA256SUMS --dir "$out/previous"', '--pattern SHA256SUMS --dir "$out/previous" || true'),
    'carry without checksums': (text) => text.replace(' --sha256sums "$plan/previous/SHA256SUMS"', ''),
    'ready without always': (text) => text.replace('if: ${{ always() && github.event_name', 'if: ${{ github.event_name'),
    'ready misses a component job': (text) => text.replace('build-macos, rebuild-macos, verify-macos, sign-macos, gate-installer, carry]', 'build-macos, rebuild-macos, verify-macos, sign-macos, carry]'),
    'draft before ready': (text) => text.replace('    needs: [guard, plan, ready]\n', '    needs: [guard, plan]\n'),
    'draft pushes tags': (text) => text.replace('          echo "release-id=$id" >> "$GITHUB_OUTPUT"\n', '          echo "release-id=$id" >> "$GITHUB_OUTPUT"\n          git push origin --tags\n'),
    'draft skips the installer version': (text) => text.replace('"$embedded" != "$INSTALLER_VERSION"', '"$embedded" = "$INSTALLER_VERSION"'),
    'draft stages without the checked hashes': (text) => text.replace('              inputs+=(--approved-containers "$RUNNER_TEMP/approved-containers/approved-containers.json")\n', '').replace('            inputs+=(--approved-containers "$RUNNER_TEMP/approved-containers/approved-containers.json")\n', ''),
    'attestation before staging': (text) => {
      const attest = text.match(/      - name: Attest build provenance of the new assets\n[\s\S]*?subject-path: [^\n]*\n/)[0];
      return text.replace(attest, '').replace('      - name: Check the built artifacts and their embedded versions', `${attest}      - name: Check the built artifacts and their embedded versions`);
    },
    'gate hands over nothing': (text) => text.replace(' \\\n            --approved-containers "$RUNNER_TEMP/approved-containers.json"', ''),
    'open gates not listed': (text) => text.replace('python3 -I scripts/open_gates.py --matrix docs/gate-d/matrix.json --output "$out/gates.md"', ': > "$out/gates.md"'),
    'notes without the gates': (text) => text.replace(' --gates "$out/gates.md"', ''),
    'unreadable matrix ignored': (text) => text.replace('--output "$out/gates.md"', '--output "$out/gates.md" || true'),
    'draft summary without the gates': (text) => text.replace('run: cat "$RUNNER_TEMP/release-plan/gates.md" >> "$GITHUB_STEP_SUMMARY"', 'run: true'),
    'draft without attestation': (text) => text.replace('uses: actions/attest-build-provenance@43d14bc2b83dec42d39ecae14e916627a18bb661 # v3\n', 'uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\n'),
    'publish before digest check': (text) => text.replace('python3 -I scripts/release_assets.py verify-draft', 'echo skipped verify'),
    'publish pushes CARRY tags': (text) => text.replace('refs="$(python3 -I scripts/release_plan.py tags --plan-json "$RUNNER_TEMP/release-plan/plan.json")"', 'refs="$(jq -r \'.components[] | select(.action == "CARRY") | "refs/tags/" + .tag\' "$RUNNER_TEMP/release-plan/plan.json")"'),
    'publish non-atomic push': (text) => text.replace('git push --atomic origin "${push[@]}"', 'git push origin "${push[@]}"'),
    'publish overwrites a moved tag': (text) => text.replace('already exists at $remote, not at $GITHUB_SHA"\n              exit 1', 'already exists at $remote, not at $GITHUB_SHA"\n              continue'),
    'publish without the date-tag re-check': (text) => text.replace(/(- name: Publish the draft with its date tag[\s\S]*?)remote="\$\(remote_commit "\$date_ref"\)"/, '$1remote=""'),
    'draft without a status function': (text) => text.replace("    needs: [guard, plan, ready]\n    if: ${{ !cancelled() && ", "    needs: [guard, plan, ready]\n    if: ${{ "),
    'publish without a status function': (text) => text.replace("    needs: [guard, plan, draft]\n    if: ${{ !cancelled() && ", "    needs: [guard, plan, draft]\n    if: ${{ "),
    'ready with implicit success': (text) => text.replace('if: ${{ always() && github.event_name', 'if: ${{ github.event_name'),
    'unaligned signed APK accepted': (text) => text.replace('"$ZIPALIGN" -c -P 16 -v 4 "$RUNNER_TEMP/signed/app-release.apk"', 'echo skipped alignment'),
    'publish ignores draft failure': (text) => text.replace(" && needs.draft.result == 'success' }}", ' }}'),
    'draft ignores ready failure': (text) => text.replace(" && needs.ready.result == 'success' }}", ' }}'),
    'publish without final tag check': (text) => text.replace('echo "::error::the release tag $TAG resolves to', 'echo "::warning::the release tag $TAG resolves to'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change the workflow`);
    assert.throws(() => assertPublishReleaseCaller(mutated), `the contract must reject "${label}"`);
  }
});

test('the installer gate reports both platforms\' status before artifact downloads', async () => {
  const source = await workflow(PUBLISH_FILE);
  const gate = releaseJobBlock(source, 'gate-installer');
  assert.match(gate, /^      PLATFORM: both$/m, 'installer RELEASE gates both platforms');

  // Direct needs: a missing job result is never silently empty, and adding a direct
  // need cannot make the gate succeed for a failed platform.
  const needs = gate.match(/^    needs: \[([^\]]+)\]$/m);
  assert.ok(needs, 'the gate must declare its dependencies inline');
  for (const job of ['guard', 'build-windows', 'build-macos', 'rebuild-windows', 'rebuild-macos', 'verify-windows', 'verify-macos', 'sign-windows', 'sign-macos']) {
    assert.ok(needs[1].split(',').map((value) => value.trim()).includes(job), `the gate must depend directly on ${job}`);
  }

  // Status reporting is a distinct step placed before any artifact download, so a
  // missing required artifact cannot hide the per-platform verdict.
  const statusIndex = gate.indexOf('- name: Report the selected platform build/sign status');
  const firstDownload = gate.indexOf('actions/download-artifact@');
  assert.notEqual(statusIndex, -1, 'the gate must declare a status step');
  assert.ok(firstDownload !== -1 && statusIndex < firstDownload, 'the gate must report status before any artifact download');
  assert.match(gate, /acceptance/i, 'the gate must separate build/sign status from acceptance');

  const script = jobStepRun(gate, 'Report the selected platform build/sign status');
  const success = {
    RESULT_GUARD: 'success',
    RESULT_BUILD_WINDOWS: 'success', RESULT_REBUILD_WINDOWS: 'success', RESULT_VERIFY_WINDOWS: 'success', RESULT_SIGN_WINDOWS: 'success',
    RESULT_BUILD_MACOS: 'success', RESULT_REBUILD_MACOS: 'success', RESULT_VERIFY_MACOS: 'success', RESULT_SIGN_MACOS: 'success',
  };
  const run = (overrides) => spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PLATFORM: 'both', ...success, ...overrides },
  });

  const both = run({});
  assert.equal(both.status, 0, both.stderr);
  assert.match(both.stdout, /windows: PASS/);
  assert.match(both.stdout, /macos: PASS/);

  // Either platform failing or being skipped blocks the gate; both platforms are reported.
  const macosBlocked = run({ RESULT_SIGN_MACOS: 'failure' });
  assert.notEqual(macosBlocked.status, 0);
  assert.match(macosBlocked.stdout, /windows: PASS/);
  assert.match(macosBlocked.stdout, /macos: BLOCKED/);
  assert.match(macosBlocked.stderr, /selected platform\(s\) failed: macos/);
  const windowsSkipped = run({ RESULT_BUILD_WINDOWS: 'skipped', RESULT_VERIFY_WINDOWS: 'skipped', RESULT_SIGN_WINDOWS: 'skipped' });
  assert.notEqual(windowsSkipped.status, 0);
  assert.match(windowsSkipped.stdout, /windows: BLOCKED/);
  assert.match(windowsSkipped.stdout, /macos: PASS/);
  const verifyBlocked = run({ RESULT_VERIFY_WINDOWS: 'failure' });
  assert.notEqual(verifyBlocked.status, 0);
  assert.match(verifyBlocked.stdout, /windows: BLOCKED/);

  const rebuildBlocked = run({ RESULT_REBUILD_MACOS: 'skipped' });
  assert.notEqual(rebuildBlocked.status, 0);
  assert.match(rebuildBlocked.stdout, /macos: BLOCKED/);

  // The guard still fails closed before any platform verdict.
  const guardBlocked = run({ RESULT_GUARD: 'failure' });
  assert.notEqual(guardBlocked.status, 0);
  assert.match(guardBlocked.stderr, /guard did not pass/);
});

test('sign-android accepts only the configured certificate on a v2+v3-only signature', async () => {
  const source = await workflow(PUBLISH_FILE);
  const script = jobStepRun(releaseJobBlock(source, 'sign-android'), 'Verify the signature and the signing certificate fingerprint (no credential)');
  const digest = 'ab'.repeat(32);
  const report = (overrides = {}) => [
    'Verifies',
    `Verified using v1 scheme (JAR signing): ${overrides.v1 ?? 'false'}`,
    `Verified using v2 scheme (APK Signature Scheme v2): ${overrides.v2 ?? 'true'}`,
    `Verified using v3 scheme (APK Signature Scheme v3): ${overrides.v3 ?? 'true'}`,
    `Number of signers: ${overrides.signers ?? 1}`,
    'Signer #1 certificate DN: CN=Veles',
    `Signer #1 certificate SHA-256 digest: ${overrides.digest ?? digest}`,
  ].join('\n');
  const run = (expected, overrides) => {
    const fake = `#!/usr/bin/env bash\ncat <<'EOF'\n${report(overrides)}\nEOF\n`;
    return spawnSync('bash', ['-c', `fake="$(mktemp)"; printf '%s' "$FAKE" > "$fake"; chmod +x "$fake"; APKSIGNER="$fake"; ${script}`], {
      encoding: 'utf8',
      env: { ...process.env, FAKE: fake, RUNNER_TEMP: '/nonexistent', EXPECTED_CERT_SHA256: expected },
    });
  };
  const colonUpper = digest.toUpperCase().match(/../g).join(':');
  assert.equal(run(digest).status, 0, 'the configured fingerprint passes');
  assert.equal(run(colonUpper).status, 0, 'colons and case are normalised');
  assert.notEqual(run('cd'.repeat(32)).status, 0, 'a different certificate fails');
  assert.notEqual(run('').status, 0, 'a missing fingerprint variable fails');
  assert.notEqual(run(digest, { v1: 'true' }).status, 0, 'a v1 signature fails');
  assert.notEqual(run(digest, { v3: 'false' }).status, 0, 'a missing v3 signature fails');
  assert.notEqual(run(digest, { signers: 2 }).status, 0, 'a second signer fails');
});

test('publish pushes only RELEASE tags atomically at github.sha and is safe to re-run', async () => {
  const source = await workflow(PUBLISH_FILE);
  const script = jobStepRun(releaseJobBlock(source, 'publish'), "Push the RELEASE components' tags atomically at the release commit");
  const { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const gitEnv = {
    ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (cwd, ...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'publish-tags-'));
    const origin = join(dir, 'origin.git');
    const work = join(dir, 'work');
    git(dir, 'init', '-q', '--bare', origin);
    git(dir, 'init', '-q', '-b', 'master', work);
    git(work, 'commit', '-q', '--allow-empty', '-m', 'chore: old');
    const old = git(work, 'rev-parse', 'HEAD');
    git(work, 'commit', '-q', '--allow-empty', '-m', 'feat: new');
    const sha = git(work, 'rev-parse', 'HEAD');
    git(work, 'remote', 'add', 'origin', origin);
    git(work, 'push', '-q', 'origin', 'master');
    git(work, 'tag', 'android-v0.1.0', old);
    git(work, 'tag', 'installer-v0.1.0', old);
    git(work, 'push', '-q', 'origin', 'android-v0.1.0', 'installer-v0.1.0');
    git(work, 'tag', '-d', 'android-v0.1.0', 'installer-v0.1.0');
    symlinkSync(new URL('scripts', root).pathname, join(work, 'scripts'));
    const temp = join(dir, 'runner');
    mkdirSync(join(temp, 'release-plan'), { recursive: true });
    writeFileSync(join(temp, 'release-plan', 'plan.json'), JSON.stringify({
      release_tag: '2026.11.20', components: {
        android: { action: 'CARRY', current: '0.1.0', next: '0.1.0', tag: 'android-v0.1.0' },
        'web-extension': { action: 'RELEASE', current: null, next: '0.1.0', tag: 'web-extension-v0.1.0' },
        installer: { action: 'CARRY', current: '0.1.0', next: '0.1.0', tag: 'installer-v0.1.0' },
      },
    }));
    return { origin, work, old, sha, temp };
  };
  const step = ({ work, sha, temp }) => spawnSync('bash', ['-c', script], {
    cwd: work, encoding: 'utf8', env: { ...gitEnv, GITHUB_SHA: sha, RUNNER_TEMP: temp, TAG: '2026.11.20' },
  });
  const remoteTags = ({ origin }) => Object.fromEntries(git(origin, 'show-ref', '--tags').split('\n').filter(Boolean).map((line) => {
    const [object, ref] = line.split(' ');
    return [ref.replace('refs/tags/', ''), object];
  }));

  // Only the RELEASE component's tag is pushed; carried tags stay at their old commit.
  const fresh = setup();
  const first = step(fresh);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.deepEqual(remoteTags(fresh), { 'android-v0.1.0': fresh.old, 'installer-v0.1.0': fresh.old, 'web-extension-v0.1.0': fresh.sha });
  // A re-run accepts tags already at github.sha and pushes nothing.
  const again = step(fresh);
  assert.equal(again.status, 0, again.stderr + again.stdout);
  assert.match(again.stdout, /already at/);
  assert.deepEqual(remoteTags(fresh), { 'android-v0.1.0': fresh.old, 'installer-v0.1.0': fresh.old, 'web-extension-v0.1.0': fresh.sha });

  // A RELEASE tag elsewhere fails without pushing anything.
  const moved = setup();
  git(moved.work, 'tag', 'web-extension-v0.1.0', moved.old);
  git(moved.work, 'push', '-q', 'origin', 'web-extension-v0.1.0');
  git(moved.work, 'tag', '-d', 'web-extension-v0.1.0');
  const blocked = step(moved);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stdout + blocked.stderr, /already exists at/);
  assert.equal(remoteTags(moved)['web-extension-v0.1.0'], moved.old);

  // A date tag at another commit fails before any component tag is pushed.
  const dated = setup();
  git(dated.work, 'tag', '2026.11.20', dated.old);
  git(dated.work, 'push', '-q', 'origin', '2026.11.20');
  git(dated.work, 'tag', '-d', '2026.11.20');
  const early = step(dated);
  assert.notEqual(early.status, 0);
  assert.equal(remoteTags(dated)['web-extension-v0.1.0'], undefined);
});

test('supply-chain consumers cover the installer crate, Swift frontend and NSIS toolchain', async () => {
  const generate = await readFile(new URL('verify/generate-sboms.sh', root), 'utf8');
  assert.match(generate, /generate_cargo native-bridge\/installer\/Cargo\.toml native-bridge\/installer native-installer\.cdx\.json/);
  const sboms = await import(new URL('verify/verify-sboms.mjs', root));
  assert.equal(sboms.PRODUCTION_SBOM_ROOTS['native-installer'], 'veles-bridge-installer@0.1.0');
  assert.deepEqual(sboms.PRODUCTION_LOCKFILES['native-installer'], { path: ['native-bridge', 'installer', 'Cargo.lock'], ecosystem: 'cargo' });
  assert.equal(typeof sboms.verifyInstallerToolchainCoverage, 'function');
  assert.deepEqual(await sboms.verifyInstallerToolchainCoverage(repository), [], 'the repository installer toolchain must be fully covered');
  const scan = await readFile(new URL('verify/check-remote-code.mjs', root), 'utf8');
  for (const scope of ['native-bridge/installer/src', 'native-bridge/installer/scripts', 'native-bridge/installer/windows', 'native-bridge/installer/macos/Package.swift', 'native-bridge/installer/macos/Sources']) {
    assert.ok(scan.includes(`'${scope}'`), `the remote-code scan must cover ${scope}`);
  }
  assert.match(await readFile(new URL('verify/check-cargo-build-scripts.mjs', root), 'utf8'), /native-bridge\/installer\/Cargo\.toml/);
  assert.match(await readFile(new URL('verify/check-npm-licenses.mjs', root), 'utf8'), /native-bridge\/installer\/Cargo\.toml/);
  assert.match(await workflow('build-supply-chain.yml'), /build\/sbom\/native-installer\.cdx\.json/);
});

test('installer toolchain coverage fails closed on an uncovered Swift package or an unpinned NSIS archive', async () => {
  const { verifyInstallerToolchainCoverage } = await import(new URL('verify/verify-sboms.mjs', root));
  const { mkdtemp, mkdir, writeFile, cp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const copy = async (mutate) => {
    const directory = await mkdtemp(join(tmpdir(), 'installer-coverage-'));
    await mkdir(join(directory, 'native-bridge/installer/macos'), { recursive: true });
    await mkdir(join(directory, 'native-bridge/installer/config'), { recursive: true });
    await cp(new URL('native-bridge/installer/macos/Package.swift', root), join(directory, 'native-bridge/installer/macos/Package.swift'));
    await cp(new URL('native-bridge/installer/config/tools.lock.json', root), join(directory, 'native-bridge/installer/config/tools.lock.json'));
    await cp(new URL('native-bridge/installer/Cargo.lock', root), join(directory, 'native-bridge/installer/Cargo.lock'));
    await mutate(directory);
    return directory;
  };
  assert.deepEqual(await verifyInstallerToolchainCoverage(await copy(async () => {})), []);
  const external = await copy(async (directory) => {
    const path = join(directory, 'native-bridge/installer/macos/Package.swift');
    await writeFile(path, (await readFile(path, 'utf8')).replace('targets: [', 'dependencies: [.package(url: "https://example.invalid/x.git", from: "1.0.0")],\n    targets: ['));
  });
  assert.match((await verifyInstallerToolchainCoverage(external)).join('\n'), /Swift package declares an external dependency/);
  const resolved = await copy(async (directory) => { await writeFile(join(directory, 'native-bridge/installer/macos/Package.resolved'), '{}'); });
  assert.match((await verifyInstallerToolchainCoverage(resolved)).join('\n'), /Package\.resolved/);
  const unpinned = await copy(async (directory) => {
    const path = join(directory, 'native-bridge/installer/config/tools.lock.json');
    const lock = JSON.parse(await readFile(path, 'utf8'));
    lock.archives.nsis.sha256 = 'latest';
    await writeFile(path, JSON.stringify(lock));
  });
  assert.match((await verifyInstallerToolchainCoverage(unpinned)).join('\n'), /NSIS archive is not pinned/);
  const lockless = await copy(async (directory) => { await writeFile(join(directory, 'native-bridge/installer/Cargo.lock'), ''); });
  assert.match((await verifyInstallerToolchainCoverage(lockless)).join('\n'), /Cargo\.lock/);
});

// OTP-25 Task 1: the standalone installer toolchain is pinned independently of
// the runner labels. These tests read the checked-in tool lock directly (they do
// not shell out to the Python validator) and tie each pinned identity back to the
// workflow that has to enforce it.
const INSTALLER_LOCK = 'native-bridge/installer/config/tools.lock.json';
const INSTALLER_TOOLCHAIN = 'native-bridge/installer/rust-toolchain.toml';
const REVIEWED_NSIS_URL = 'https://github.com/tauri-apps/binary-releases/releases/download/nsis-3/nsis-3.zip';
const REVIEWED_NSIS_SHA256 = '1bb9fc85ee5b220d3869325dbb9d191dfe6537070f641c30fbb275c97051fd0c';
const INEXACT_PIN_VALUES = new Set(['', '*', 'latest', 'current', 'stable', 'nightly', 'any', 'unspecified', 'tbd', 'todo']);

async function installerToolLock() {
  return JSON.parse(await readFile(new URL(INSTALLER_LOCK, root), 'utf8'));
}

// Every string (keys included) in a nested JSON value, as `path=value` entries.
function jsonStrings(value, path = '') {
  if (Array.isArray(value)) return value.flatMap((item, index) => jsonStrings(item, `${path}[${index}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => [
      `${path}.${key}=${key}`,
      ...jsonStrings(item, `${path}.${key}`),
    ]);
  }
  return [`${path}=${value}`];
}

test('installer tool lock pins exact NSIS, Rust and Xcode/SDK identities', async () => {
  const lock = await installerToolLock();
  assert.equal(lock.schema, 1, 'the installer tool lock must declare schema 1');

  // Exactly one archive, the reviewed NSIS mirror. No WiX, no Tauri plugin.
  assert.deepEqual(Object.keys(lock.archives), ['nsis'], 'the lock must pin exactly the reviewed NSIS archive');
  const nsis = lock.archives.nsis;
  assert.equal(nsis.url, REVIEWED_NSIS_URL, 'NSIS must come from the reviewed archive URL');
  assert.equal(nsis.sha256, REVIEWED_NSIS_SHA256, 'NSIS must be pinned to the reviewed SHA-256');
  assert.equal(nsis.version, '3.08', 'the reviewed NSIS archive is 3.08');
  assert.equal(nsis.extract_root, 'nsis-3.08', 'the archive extracts under nsis-3.08/');
  assert.equal(nsis.makensis, 'nsis-3.08/makensis.exe', 'the locked compiler path must be explicit');

  // No pin may be a wildcard, placeholder or "latest" alias.
  for (const entry of jsonStrings(lock)) {
    const value = entry.slice(entry.indexOf('=') + 1);
    assert.ok(!value.includes('*'), `installer tool pin must not contain a wildcard: ${entry}`);
    assert.ok(!INEXACT_PIN_VALUES.has(value.toLowerCase()), `installer tool pin must be exact: ${entry}`);
  }
  const lockText = await readFile(new URL(INSTALLER_LOCK, root), 'utf8');
  assert.doesNotMatch(lockText, /wix|nsis_tauri_utils/i, 'the standalone installer lock must not name WiX or the Tauri NSIS plugin');

  // Runner labels are recorded for provenance, but they are not the pin: the
  // compiler/SDK identities below carry the contract.
  assert.deepEqual(Object.keys(lock.targets).sort(), ['macos-arm64', 'windows-x86_64']);
  assert.equal(lock.targets['windows-x86_64'].runner, 'windows-2025');
  assert.equal(lock.targets['windows-x86_64'].build_target, 'x86_64-pc-windows-msvc');
  assert.equal(lock.targets['macos-arm64'].runner, 'macos-26');
  assert.equal(lock.targets['macos-arm64'].build_target, 'aarch64-apple-darwin');

  // A recorded identity the workflow does not actually enforce would be fiction:
  // each pin must appear in the workflow that builds that target.
  const windows = await workflow('build-native-windows.yml');
  assert.match(windows, new RegExp(`runs-on:\\s*${lock.targets['windows-x86_64'].runner}\\b`), 'the Windows producer must run on the locked runner');
  const macos = await workflow('build-native-macos.yml');
  assert.match(macos, new RegExp(`runs-on:\\s*${lock.targets['macos-arm64'].runner}\\b`), 'the macOS producer must run on the locked runner');
  const xcode = lock.tools.xcode.identity;
  const sdk = lock.tools.macos_sdk.identity;
  assert.equal(xcode.build, '17F113', 'the locked Xcode build must be the reviewed 17F113');
  assert.equal(xcode.version, '26.6');
  assert.equal(sdk.version, 'macosx26.5');
  assert.match(macos, /DEVELOPER_DIR:\s*\/Applications\/Xcode_26\.6\.app/, 'the macOS producer must select the locked Xcode');
  assert.ok(macos.includes(xcode.build), 'the macOS producer must enforce the locked Xcode build');
  assert.ok(macos.includes(sdk.version), 'the macOS producer must enforce the locked macOS SDK');

  // Rust is pinned by rust-toolchain.toml and the lock must agree with it.
  const toolchain = await readFile(new URL(INSTALLER_TOOLCHAIN, root), 'utf8');
  const rust = lock.tools.rust.identity;
  assert.equal(rust.channel, '1.98.0', 'the installer crate pins Rust 1.98.0');
  assert.match(toolchain, /^\[toolchain\]$/m, 'the installer crate must carry rust-toolchain.toml');
  assert.match(toolchain, new RegExp(`channel\\s*=\\s*"${escapeRegexp(rust.channel)}"`), 'rust-toolchain.toml must pin the locked Rust channel');
  assert.match(toolchain, /profile\s*=\s*"minimal"/, 'the installer crate must use the minimal Rust profile');
  for (const component of rust.components.split(',')) {
    assert.match(toolchain, new RegExp(`components\\s*=\\s*\\[[^\\]]*"${component}"`), `rust-toolchain.toml must declare ${component}`);
  }
  for (const target of rust.targets.split(',')) {
    assert.match(toolchain, new RegExp(`targets\\s*=\\s*\\[[^\\]]*"${escapeRegexp(target)}"`), `rust-toolchain.toml must declare the ${target} target`);
  }
});

test('installer tool lock pins the Windows compiler and SDK by version', async () => {
  const lock = await installerToolLock();
  const expectations = {
    msvc: ['cl_version', 'linker_version', 'msvc_toolset_version'],
    windows_sdk: ['windows_sdk_version', 'ucrt_version'],
  };
  for (const [tool, required] of Object.entries(expectations)) {
    const entry = lock.tools[tool];
    assert.ok(entry, `the lock must record the ${tool} tool`);
    assert.deepEqual(entry.targets, ['windows-x86_64'], `${tool} applies to the Windows target only`);
    assert.equal(entry.required_unresolved, undefined, `${tool} is pinned from the approved runner`);
    assert.ok(entry.identity, `${tool} must carry the observed identity`);
    assert.deepEqual(Object.keys(entry.identity).sort(), required.slice().sort(), `${tool} pins exactly the agreed version fields`);
    for (const field of required) {
      assert.ok(field in entry.identity, `${tool} must pin ${field}`);
    }
    // Owner decision 2026-11-08: digests are deferred, never invented.
    for (const value of jsonStrings(entry)) {
      assert.doesNotMatch(value.slice(value.indexOf('=') + 1), /^[0-9a-f]{64}$/, `${tool} must not contain a fabricated hash: ${value}`);
    }
  }

  // Every Windows-target tool is either a pinned identity or explicitly unresolved;
  // there is no third, silently permissive state.
  for (const [tool, entry] of Object.entries(lock.tools)) {
    if (!entry.targets.includes('windows-x86_64')) continue;
    const resolved = entry.identity !== undefined;
    const unresolved = entry.required_unresolved !== undefined;
    assert.ok(resolved !== unresolved, `${tool} must be exactly one of pinned or required_unresolved`);
  }
});

test('producer workflows never invoke reproducibility verifiers or A/B machinery', async () => {
  for (const name of ['build-android.yml', 'build-web-extension.yml', 'build-rust.yml', 'build-native-windows.yml', 'build-native-macos.yml', 'build-supply-chain.yml']) {
    const source = await workflow(name);
    for (const verifier of [/verify\/verify\.sh/, /verify\/verify-web\.sh/, /verify\/verify-rust\.sh/, /verify\/verify-native\.sh/, /verify\/verify-all\.sh/, /verify\/aggregate-checksums\.sh/, /docker/i]) {
      assert.doesNotMatch(source, verifier, `${name} must not invoke the reproducibility verifier ${verifier}`);
    }
    for (const machinery of [/native-runs/, /unverified-/, /extract-view\.mjs/, /prepare-run\.(?:sh|ps1)/, /verified-artifact\.mjs/, /network-deny-windows\.ps1/, /network-deny-macos\.sh/]) {
      assert.doesNotMatch(source, machinery, `${name} must not create A/B run transports or offline wrappers`);
    }
  }
});

test('workflow contract helpers reject elevated permissions, extra uploads, and every run syntax secret interpolation', () => {
  const upload = `      - uses: actions/upload-artifact@v7
        with:
          path: |
            allowed.txt
          if-no-files-found: error
          retention-days: 14`;
  assert.throws(() => assertExactUploadPaths(`${upload}\n${upload.replace('allowed.txt', 'unexpected.txt')}`, 'fixture', ['allowed.txt']), /exactly one upload/);
  assert.throws(() => assertExactUploadPaths(`${upload}\n${upload.replace('@v7', '@v6').replace('allowed.txt', 'unexpected.txt')}`, 'fixture', ['allowed.txt']), /exactly one upload/);
  assert.throws(() => assertExactUploadPaths(`${upload}\n${upload.replace('actions/upload-artifact@v7', "'actions/upload-artifact@feature-ref'").replace('allowed.txt', 'unexpected.txt')}`, 'fixture', ['allowed.txt']), /exactly one upload/);

  assert.throws(() => assertReusableWorkflow(`on:
  workflow_call:
    inputs:
      commit-sha:
        required: true
      artifact-name:
        required: true
permissions:
  contents: read
jobs:
  build:
    permissions:
      contents: write
`, 'fixture'), /permissions exactly once/);

  assert.throws(() => assertReusableWorkflow(`on:
  workflow_call:
    inputs:
      commit-sha:
        required: true
      artifact-name:
        required: true
'permissions':
  contents: read
jobs:
  build:
    'permissions': write-all
`, 'fixture'), /permissions exactly once/);

  assert.throws(() => assertReusableWorkflow(`on:
  workflow_call:
    inputs:
      commit-sha:
        required: true
      artifact-name:
        required: true
permissions:
  contents: read
jobs:
  build:
    permissions: write-all
`, 'fixture'), /permissions exactly once/);

  assert.throws(() => assertReusableWorkflow(`on:
  workflow_call:
    inputs:
      commit-sha:
        required: true
      artifact-name:
        required: true
permissions:
  contents: read
jobs:
  build:
    "permissions": write-all
`, 'fixture'), /permissions exactly once/);

  assert.throws(() => assertReusableWorkflow(`on:
  workflow_call:
    inputs:
      commit-sha:
        required: true
      artifact-name:
        required: true
"permissions": write-all
jobs:
  build:
`, 'fixture'), /permissions must use a block mapping/);

  for (const run of [
    'run: echo "${{ secrets.KEY }}"',
    'run: |\n    echo "${{ secrets.KEY }}"',
    'run: >-\n    echo "${{ secrets.KEY }}"',
    "{ run: 'echo \"${{ secrets.KEY }}\"' }",
    "{ 'run': 'echo \"${{ secrets.KEY }}\"' }",
    '{ "run": "echo ${{ secrets.KEY }}" }',
  ]) {
    assert.throws(() => assertNoSecretRunInterpolation(`steps:\n  - ${run}`, 'fixture'), /must not interpolate secrets/);
  }
});

// release-build.yml (design D5/D8): label-driven PR builds, changed-only master builds and the master
// release preview. No dispatch, no publication, no secrets, no native installers.
const RELEASE_BUILD_FILE = 'release-build.yml';
const RELEASE_BUILD_PR_EVENTS = ['opened', 'reopened', 'synchronize', 'labeled', 'unlabeled'];
const RELEASE_BUILD_JOBS = ['changes', 'android', 'web-extension', 'rust', 'preview'];
const RELEASE_BUILD_PRODUCERS = {
  android: { file: 'build-android.yml', artifact: 'android-release', label: 'build-android' },
  'web-extension': { file: 'build-web-extension.yml', artifact: 'web-extension', label: 'build-web-extension' },
  rust: { file: 'build-rust.yml', artifact: 'rust-jni-wasm', label: null },
};
const LEGACY_BUILD_LABELS = ["'release-build'", 'windows-installer-build', 'mac-installer-build'];

function labelOrChangeCondition(node, label) {
  return `always() && ((github.event_name == 'pull_request' && contains(github.event.pull_request.labels.*.name, '${label}')) || (github.event_name == 'push' && needs.changes.outputs.${node} == 'true'))`;
}

function normalizedCondition(block) {
  const folded = block.match(/^    if: \|\n((?:      [^\n]*\n)+)/m);
  const inline = block.match(/^    if: (?!\|)(.+)$/m);
  assert.ok(folded || inline, 'job must declare an if: condition');
  const text = folded ? folded[1].split('\n').map((line) => line.trim()).filter(Boolean).join(' ') : inline[1].trim();
  return text.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
}

// Evaluate a release-build job condition for a synthetic event; any unknown context fails.
function evaluateBuildCondition(condition, { eventName, labels = [], changes = {} }) {
  const expression = condition
    .replaceAll('always()', 'true')
    .replaceAll('github.event_name', JSON.stringify(eventName))
    .replace(/contains\(github\.event\.pull_request\.labels\.\*\.name,\s*'([^']*)'\)/g, (_, label) => `labels.includes(${JSON.stringify(label)})`)
    .replace(/needs\.changes\.outputs\.([A-Za-z0-9_-]+)/g, (_, node) => JSON.stringify(eventName === 'push' ? String(changes[node] ?? '') : ''));
  assert.doesNotMatch(expression, /github\.|needs\./, `condition uses an unsupported context: ${condition}`);
  return new Function('labels', `"use strict"; return (${expression});`)(labels);
}

function assertReleaseBuildProducer(source, job, { file, artifact, label }) {
  const block = prJobBlock(source, job);
  const keys = callerJobKeys(source)[job];
  for (const key of keys) {
    assert.ok(['name', 'uses', 'with', 'needs', 'if', 'permissions'].includes(key), `${job} must contain only caller fields; found "${key}"`);
  }
  assert.match(block, new RegExp(`^    uses: \\./\\.github/workflows/${escapeRegexp(file)}$`, 'm'), `${job} must call ${file}`);
  assert.match(block, /^    needs: \[changes\]$/m, `${job} must depend on changes`);
  assert.match(block, new RegExp(`^      artifact-name: ${escapeRegexp(artifact)}$`, 'm'), `${job} must pass the neutral artifact name ${artifact}`);
  assert.doesNotMatch(block, /^      (?:version|version-tag):/m, `${job} must not inject a release version`);
  const condition = normalizedCondition(block);
  if (label) {
    assert.equal(condition, labelOrChangeCondition(job, label), `${job} must build by the ${label} label on PRs or by change on master`);
    assert.match(block, /^      commit-sha: \$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}$/m, `${job} must build the PR head or the pushed commit`);
  } else {
    assert.equal(condition, `always() && github.event_name == 'push' && needs.changes.outputs.${job} == 'true'`, `${job} must build only on master pushes that change it`);
    assert.match(block, /^      commit-sha: \$\{\{ github\.sha \}\}$/m, `${job} must build the pushed commit`);
  }
  const run = (event) => evaluateBuildCondition(condition, event);
  assert.equal(run({ eventName: 'pull_request', labels: [] }), false, `${job} must not build an unlabeled PR`);
  assert.equal(run({ eventName: 'pull_request', labels: ['release-build', 'windows-installer-build', 'mac-installer-build'] }), false, `${job} must ignore the retired labels`);
  assert.equal(run({ eventName: 'pull_request', labels: ['build-android', 'build-web-extension'] }), Boolean(label), `${job} PR selection must follow only its own label`);
  for (const [other, spec] of Object.entries(RELEASE_BUILD_PRODUCERS)) {
    if (other === job || !spec.label) continue;
    assert.equal(run({ eventName: 'pull_request', labels: [spec.label] }), false, `${job} must not build for ${other}'s label`);
  }
  assert.equal(run({ eventName: 'push', changes: { [job]: 'true' } }), true, `${job} must build on a master push that changes it`);
  assert.equal(run({ eventName: 'push', changes: { [job]: 'false' } }), false, `${job} must not build on a master push that leaves it unchanged`);
  assert.equal(run({ eventName: 'push', labels: label ? [label] : [], changes: {} }), false, `${job} must not build on a master push without a change output`);
}

function assertReleaseBuildCaller(source) {
  const name = RELEASE_BUILD_FILE;
  const executable = source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');

  // Triggers: master push and the reviewed pull_request events only.
  const onBlock = prWorkflowOnBlock(source);
  const triggers = onBlock.split('\n').flatMap((line) => {
    const entry = mappingEntry(line);
    return entry && entry.indent === 2 ? [entry.key] : [];
  });
  assert.deepEqual(triggers, ['push', 'pull_request'], `${name} must trigger only on push and pull_request`);
  assert.match(onBlock, /^  push:\n    branches: \[master\]$/m, `${name} must build on master pushes only`);
  const types = onBlock.match(/^  pull_request:\n    types: \[([^\]]+)\]$/m);
  assert.ok(types, `${name} must declare the pull_request types inline`);
  assert.deepEqual(types[1].split(',').map((value) => value.trim()), RELEASE_BUILD_PR_EVENTS, `${name} must re-evaluate labels on exactly the reviewed events`);
  for (const forbidden of [/workflow_dispatch/, /pull_request_target/, /github\.event\.label\.name/, /^\s*schedule:/m]) {
    assert.doesNotMatch(executable, forbidden, `${name} must not use ${forbidden}`);
  }

  // Scope: read-only, zero secrets, no publication.
  assert.deepEqual(prWorkflowPermissions(source), ['contents: read'], `${name} must declare only contents: read at workflow scope`);
  for (const forbidden of [/contents:\s*write/, /\bwrite-all\b/, /^\s*id-token:/m, /^\s*pull-requests:/m, /^\s*packages:/m, /^\s*environment:/m]) {
    assert.doesNotMatch(executable, forbidden, `${name} must not grant ${forbidden}`);
  }
  assert.doesNotMatch(executable, /^\s*secrets:/m, `${name} must pass no secrets`);
  assert.doesNotMatch(executable, /\$\{\{\s*secrets\./, `${name} must reference no secret`);
  assertNoSecretRunInterpolation(executable, name);
  assert.doesNotMatch(executable, /gh release (?:create|delete|upload|edit)|git push|git tag/, `${name} must not publish, tag or push`);
  assert.doesNotMatch(executable, /HAS_KEYSTORE|KEYSTORE|VELES_KEYSTORE/, `${name} must not reference signing credentials`);

  // Superseded PR runs are cancelled; each master push has its own group (per SHA), so no push run is
  // cancelled or dropped while pending (changed-only builds use before..after).
  assert.match(source, /^concurrency:\n  group: release-build-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.sha \}\}\n  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m, `${name} must cancel only superseded pull_request runs`);

  assert.deepEqual(Object.keys(callerJobKeys(source)), RELEASE_BUILD_JOBS, `${name} must declare exactly ${RELEASE_BUILD_JOBS.join(', ')}`);

  // changes: push-only, before..after selection with the component map.
  const changes = prJobBlock(source, 'changes');
  assert.equal(normalizedCondition(changes), "github.event_name == 'push'", 'changes must be push-only');
  assert.match(changes, /fetch-depth: 0/, 'changes must fetch full history for the before..after diff');
  assert.match(changes, /^          BEFORE: \$\{\{ github\.event\.before \}\}$/m, 'changes must take the push base from github.event.before via env');
  assert.match(changes, /python3 -I scripts\/components\.py changed --base "\$BEFORE" --github-output "\$GITHUB_OUTPUT"/, 'changes must select nodes with components.py changed');
  for (const node of Object.keys(RELEASE_BUILD_PRODUCERS)) {
    assert.match(changes, new RegExp(`^      ${escapeRegexp(node)}: \\$\\{\\{ steps\\.select\\.outputs\\.${escapeRegexp(node)} \\}\\}$`, 'm'), `changes must export the ${node} output`);
  }

  // Producers: android and web-extension by label on PRs or by change on master; rust by change on master only.
  for (const [job, producer] of Object.entries(RELEASE_BUILD_PRODUCERS)) assertReleaseBuildProducer(source, job, producer);

  // preview: push-only release plan into the job summary, read-only token, no secrets.
  const preview = prJobBlock(source, 'preview');
  assert.equal(normalizedCondition(preview), "github.event_name == 'push'", 'preview must be push-only');
  assert.match(preview, /^    runs-on: ubuntu-latest$/m, 'preview must run on ubuntu-latest');
  assert.match(preview, /^    permissions:\n      contents: read$/m, 'preview must be read-only');
  assert.match(preview, /^      GH_TOKEN: \$\{\{ github\.token \}\}$/m, 'preview must use the read-only workflow token');
  assert.match(preview, /fetch-depth: 0/, 'preview must fetch full history and tags (the planner refuses shallow clones)');
  assert.match(preview, /\.\/gradlew installGitCliff/, 'preview must install the pinned git-cliff');
  assert.match(preview, /gh release list --limit 100 --json tagName,isDraft,isPrerelease,publishedAt > releases\.json/, 'preview must list releases with the planner fields');
  assert.match(preview, /TAG="\$\(python3 -I scripts\/release_plan\.py latest --releases-json releases\.json\)"/, 'preview must resolve the latest combined release with the planner');
  assert.match(preview, /gh release download "\$TAG" --pattern release-manifest\.json/, 'preview must download the previous release manifest');
  assert.match(preview, /echo '\{\}' > manifest\.json/, 'preview must fall back to an empty manifest');
  assert.match(preview, /python3 -I scripts\/release_plan\.py plan --releases-json releases\.json --manifest-json manifest\.json --out plan\.json --summary "\$GITHUB_STEP_SUMMARY"/, 'preview must write the plan to the job summary');
  assert.doesNotMatch(preview, /--require-release/, 'preview must not fail when nothing would be released');

  // Native installers are built only by build-pr-installers.yml (debug) and the publisher; never here.
  for (const forbidden of [
    /build-native-windows\.yml/, /build-native-macos\.yml/, /native-unsigned-(?:windows|macos)/,
    /build-kind:/, /bridgeInstaller(?:Unsigned|Debug|PackageFixture)/, /release-native-installers\.yml/,
    /build-supply-chain\.yml/, /build-toolchain-manifest\.yml/,
  ]) {
    assert.doesNotMatch(executable, forbidden, `${name} must not build installers or other components (${forbidden})`);
  }
  // No reproducibility machinery.
  for (const forbidden of [
    /verify\/verify(?:-web|-rust|-native|-all)?\.sh/, /verify\/aggregate-checksums\.sh/, /docker/i,
    /network-deny-(?:windows\.ps1|macos\.sh)/, /sandbox-exec/, /extract-view\.mjs/, /native-runs/, /unverified-/,
  ]) {
    assert.doesNotMatch(executable, forbidden, `${name} must not contain reproducibility machinery (${forbidden})`);
  }
}

test('release-build builds by label on PRs and by change on master, and previews the release on master', async () => {
  assertReleaseBuildCaller(await workflow(RELEASE_BUILD_FILE));
});

test('release-build contract rejects dispatch, publication, secret, routing and preview regressions', async () => {
  const source = await workflow(RELEASE_BUILD_FILE);
  const androidPr = "contains(github.event.pull_request.labels.*.name, 'build-android')";
  const mutations = {
    'manual dispatch': (text) => text.replace('  pull_request:\n    types:', '  workflow_dispatch:\n  pull_request:\n    types:'),
    'missing unlabeled event': (text) => text.replace('labeled, unlabeled]', 'labeled]'),
    'legacy label': (text) => text.replace(androidPr, "contains(github.event.pull_request.labels.*.name, 'release-build')"),
    'pre-event label shortcut': (text) => text.replace(androidPr, "github.event.label.name == 'build-android'"),
    'android built on every push': (text) => text.replace("needs.changes.outputs.android == 'true'", "true"),
    'rust built on PR': (text) => text.replace(
      "always() && github.event_name == 'push' && needs.changes.outputs.rust == 'true'",
      "always() && needs.changes.outputs.rust == 'true' || github.event_name == 'pull_request'",
    ),
    'write permission': (text) => text.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'),
    'secrets passed': (text) => text.replace(
      '    uses: ./.github/workflows/build-android.yml\n',
      '    uses: ./.github/workflows/build-android.yml\n    secrets: inherit\n',
    ),
    'publication': (text) => text.replace('--summary "$GITHUB_STEP_SUMMARY"', '--summary "$GITHUB_STEP_SUMMARY"\n          gh release create "$TAG"'),
    'injected version': (text) => text.replace('      artifact-name: web-extension\n', '      artifact-name: web-extension\n      version: 1.0.0\n'),
    'native producer': (text) => `${text}\n  windows:\n    needs: [changes]\n    uses: ./.github/workflows/build-native-windows.yml\n    with:\n      commit-sha: \${{ github.sha }}\n      build-kind: debug\n`,
    'supply-chain producer': (text) => `${text}\n  supply-chain:\n    needs: [changes]\n    uses: ./.github/workflows/build-supply-chain.yml\n`,
    'preview on PR': (text) => text.replace(/(  preview:\n(?:.*\n)*?    if: )github\.event_name == 'push'/, "$1always()"),
    'preview without summary': (text) => text.replace(' --summary "$GITHUB_STEP_SUMMARY"', ''),
    'preview requires a release': (text) => text.replace('--summary "$GITHUB_STEP_SUMMARY"', '--summary "$GITHUB_STEP_SUMMARY" --require-release'),
    'shallow preview': (text) => text.replace(/(  preview:\n(?:.*\n)*?          )fetch-depth: 0/, '$1fetch-depth: 1'),
    'cancelled master pushes': (text) => text.replace("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", 'cancel-in-progress: true'),
    'shared push group': (text) => text.replace("group: release-build-${{ github.event_name == 'pull_request' && github.ref || github.sha }}", 'group: release-build-${{ github.ref }}'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change the workflow`);
    assert.throws(() => assertReleaseBuildCaller(mutated), `the release-build contract must reject "${label}"`);
  }
});

test('retired build labels appear in no workflow', async () => {
  for (const file of await workflowFiles()) {
    const source = await workflow(file);
    for (const label of LEGACY_BUILD_LABELS) {
      assert.ok(!source.includes(label), `${file} must not mention the retired label ${label}`);
    }
  }
});

test('publish-release publishes from one build per component, twice for the installer, with provenance, checksums, and draft digest integrity intact', async () => {
  const source = await workflow(PUBLISH_FILE);
  const executable = executableYaml(source);
  // Manual dispatch only (no tag trigger) and collision-safe concurrency that never cancels a publication.
  assert.doesNotMatch(prWorkflowOnBlock(source), /tags:|push:/, 'publish-release must not trigger on tag or branch pushes');
  assert.match(source, /^concurrency:\n  group: publish-release\n  cancel-in-progress: false$/m, 'publish concurrency must never cancel an in-flight publication');
  // One build per component in this run, two for each installer platform (the second only to be compared): no verify-only
  // artifact, no rebuild in signing.
  const calls = (builder) => (executable.match(new RegExp(`uses: \\./\\.github/workflows/${escapeRegexp(builder)}`, 'g')) ?? []).length;
  for (const builder of ['build-android.yml', 'build-web-extension.yml']) {
    assert.equal(calls(builder), 1, `publish-release must build ${builder} exactly once`);
  }
  for (const builder of ['build-native-windows.yml', 'build-native-macos.yml']) {
    assert.equal(calls(builder), 2, `publish-release must build ${builder} exactly twice`);
  }
  assert.equal((executable.match(/^      isolated: true$/gm) ?? []).length, 2, 'the second call of each native builder is isolated');
  assert.doesNotMatch(source, /\n  verify:\s*$/m, 'publish-release must not run an independent reproducibility rebuild');
  assert.doesNotMatch(source, /name: release-apk/, 'publish-release must not upload a verify-only APK artifact');
  assert.doesNotMatch(source, /Rebuild from source/, 'publish-release must not rebuild from source in CI');
  assert.doesNotMatch(source, /verify\/verify-web\.sh|verify\/verify-rust\.sh|verify\/verify-native\.sh|verify-all\.sh|verify\/verify\.sh/, 'publish-release must not add substitute rebuild gates');
  for (const job of ['sign-android', 'sign-windows', 'sign-macos', 'gate-installer', 'draft', 'publish']) {
    assert.doesNotMatch(executableYaml(releaseJobBlock(source, job)), /gradlew|cargo |npm |swift build|xcodebuild/, `${job} must not rebuild`);
  }
  const draft = releaseJobBlock(source, 'draft');
  const publish = releaseJobBlock(source, 'publish');
  // Version validation: Android's derived version is asserted by build-android against the planned tag.
  const builder = await workflow('build-android.yml');
  assert.match(builder, /Assert derived version matches the version tag/, 'the Android build must validate the built version against the planned tag');
  assert.match(builder, /if \[ "\$ACTUAL" != "\$EXPECTED" \]/, 'a version mismatch must fail the Android build');
  // Release collision guard: a stale draft for the tag is replaced, a published release aborts.
  assert.match(draft, /Deleting stale draft release/, 'a stale draft for the tag must be replaced');
  assert.match(draft, /A published release for tag \$TAG already exists/, 'a published release for the tag must abort the run');
  // Provenance, checksums and draft assets.
  assert.match(draft, /actions\/attest-build-provenance@43d14bc2b83dec42d39ecae14e916627a18bb661 # v3/, 'publish-release must attest build provenance');
  assert.match(draft, /subject-path:/, 'provenance subjects must be declared explicitly');
  assert.match(draft, /release_assets\.py stage/, 'staging must write release-manifest.json and SHA256SUMS over every asset');
  const assets = await readFile(new URL('scripts/release_assets.py', root), 'utf8');
  assert.match(assets, /SUMS = "SHA256SUMS"/, 'the staged release must carry SHA256SUMS');
  assert.match(assets, /MANIFEST = "release-manifest\.json"/, 'the staged release must carry release-manifest.json');
  assert.match(releaseJobBlock(source, 'sign-android'), /sha256sum app-release\.apk mapping\.txt > SHA256SUMS/, 'the signed APK must ship with checksums over APK and mapping');
  assert.match(draft, /--draft/, 'publish-release must create a draft first');
  assert.match(draft, /"\$RUNNER_TEMP"\/assets\/\*/, 'the draft must attach every staged asset');
  // User-facing attestation instructions remain in the notes.
  assert.match(draft, /--notes-file "\$RUNNER_TEMP\/release-plan\/notes\.md"/, 'the draft must use the planned notes');
  const planner = await readFile(new URL('scripts/release_plan.py', root), 'utf8');
  assert.match(planner, /gh attestation verify <asset> --owner raidenyn/, 'user-facing attestation verification instructions must remain');
  // Publish depends on the draft, consumes its release ID and the recorded digests, and verifies the
  // downloaded draft assets before making anything public.
  assert.match(publish, /^    needs: \[guard, plan, draft\]$/m, 'publish must depend on the draft');
  assert.match(publish, /^      RELEASE_ID: \$\{\{ needs\.draft\.outputs\.release-id \}\}$/m, 'publish must consume the draft release ID');
  assert.match(publish, /name: expected-digests\n/, 'publish must consume the recorded digests');
  assert.match(publish, /releases\/assets\/\$asset_id" -H "Accept: application\/octet-stream"/, 'publish must download the draft assets by release ID');
  assert.match(publish, /release_assets\.py verify-draft --expected-json "\$RUNNER_TEMP\/expected\/expected-digests\.json"/, 'publish must refuse on a draft asset digest mismatch');
  assert.ok(publish.indexOf('verify-draft') < publish.indexOf('-F draft=false'), 'the digest check must precede publication');
  assert.match(publish, /-F draft=false/, 'publish must flip the draft to published');
  assert.match(publish, /if \[ "\$published" != "\$\(printf 'false\\t%s' "\$TAG"\)" \]; then/, 'publish must verify the release landed on its date tag');
});

test('every workflow pins external actions to the reviewed SHA plus version comment', async () => {
  const files = await workflowFiles();
  assert.ok(files.length >= 10, `expected at least 10 workflow files, found ${files.length}`);
  for (const name of files) {
    const source = await workflow(name);
    assertActionsPinned(source, name);
  }
});

test('a wrong SHA or version comment for setup-python is still rejected by the pin snapshot', () => {
  const good = 'jobs:\n  a:\n    steps:\n      - uses: actions/setup-python@ece7cb06caefa5fff74198d8649806c4678c61a1 # v6\n';
  assert.doesNotThrow(() => assertActionsPinned(good, 'x.yml'));
  assert.throws(() => assertActionsPinned(good.replace('ece7cb06', 'aaaaaaaa'), 'x.yml'), /reviewed SHA/);
  assert.throws(() => assertActionsPinned(good.replace('# v6', '# v5'), 'x.yml'), /must carry/);
});

test('artifact actions declare only their known inputs', async () => {
  const files = await workflowFiles();
  let checked = 0;
  for (const name of files) {
    const source = await workflow(name);
    for (const step of steps(source)) {
      const artifactUses = stepUses(step).filter((value) => /^actions\/(?:upload|download)-artifact@/.test(value));
      if (artifactUses.length === 0) continue;
      const withKeys = stepWithKeys(step) ?? [];
      for (const use of artifactUses) {
        const action = use.slice(0, use.indexOf('@'));
        const allowed = ARTIFACT_ACTION_INPUTS[action];
        assert.ok(allowed, `${name} uses unreviewed artifact action ${use}`);
        for (const key of withKeys) {
          assert.ok(allowed.includes(key), `${name} declares unknown ${action} input "${key}"; known inputs: ${allowed.join(', ')}`);
        }
        checked += 1;
      }
    }
  }
  assert.ok(checked > 0, 'expected at least one artifact upload/download step to validate');
});

test('reusable component workflows referenced by the caller graph exist and remain reusable', async () => {
  const callers = {
    'release-build.yml': ['build-android.yml', 'build-web-extension.yml', 'build-rust.yml'],
    'ci.yml': ['build-supply-chain.yml'],
    'publish-release.yml': ['build-android.yml', 'build-web-extension.yml', 'build-native-windows.yml', 'build-native-macos.yml', 'build-supply-chain.yml'],
  };
  for (const [callerFile, files] of Object.entries(callers)) {
    const caller = await workflow(callerFile);
    for (const file of files) {
      assert.match(caller, new RegExp(`uses: \\./\\.github/workflows/${escapeRegexp(file)}`), `${callerFile} must reuse ${file}`);
      const reusable = await workflow(file);
      assert.match(reusable, /workflow_call:/, `${file} must remain reusable (workflow_call)`);
    }
  }
  // Every repository-local workflow any caller references stays reusable.
  for (const callerFile of await workflowFiles()) {
    for (const ref of usesReferences(await workflow(callerFile))) {
      const local = ref.match(/^\.\/\.github\/workflows\/([^\s@]+\.yml)$/);
      if (!local) continue;
      assert.match(await workflow(local[1]), /^  workflow_call:/m, `${local[1]} (called by ${callerFile}) must remain reusable (workflow_call)`);
    }
  }
});

// A `run: <path>` step (with no explicit interpreter like `bash`, `pwsh`, or
// `node`) executes the named file directly, so it must carry the executable
// bit in git. Regression guard for the macOS `network-deny-macos.sh`
// "Permission denied" failure where the file was committed with mode 100644.
function runDirectScriptPaths(source) {
  const paths = new Set();
  for (const command of runCommands(source)) {
    const lines = command.split('\n');
    for (const line of lines) {
      // Match a leading script path with a repo-relative location (no
      // interpreter prefix, no `${{ }}` interpolation, no shell builtin).
      const match = line.match(/^\s*(\.\.?\/[^\s#]+|verify\/[^\s#]+|rust\/scripts\/[^\s#]+)\s*$/);
      if (!match) continue;
      // Skip steps that only chain through bash/pwsh/node via a leading
      // interpreter token (already covered by the negative lookabove).
      paths.add(match[1]);
    }
  }
  return [...paths];
}

test('every workflow script invoked directly is committed executable in git', async () => {
  const files = await workflowFiles();
  const direct = new Set();
  for (const name of files) {
    const source = await workflow(name);
    for (const path of runDirectScriptPaths(source)) direct.add(path);
  }
  assert.ok(direct.size > 0, 'expected at least one directly-invoked workflow script');
  for (const path of direct) {
    const result = spawnSync('git', ['ls-tree', 'HEAD', path], { cwd: repository, encoding: 'utf8' });
    assert.equal(result.status, 0, `git ls-tree HEAD ${path} failed: ${result.stderr}`);
    const [mode] = result.stdout.trim().split(/\s+/);
    assert.equal(mode, '100755', `directly-invoked workflow script ${path} must be committed with mode 100755, found ${mode}`);
  }
});

// compare-installer-builds.yml: the label `compare-installer-builds` builds the unsigned release inputs of
// both installers twice on separate runners, behind the debug approval, and compares them as the release
// does. It builds the pull request's head, so it holds no secret, signs nothing and publishes nothing.
const COMPARE_FILE = 'compare-installer-builds.yml';
const COMPARE_BUILDS = ['windows', 'macos'].flatMap((os) => ['first', 'second'].map((order) => ({ job: `${os}-${order}`, os, order })));
const COMPARE_ARTIFACT = (os, order) => `compare-${os}-${order}-` + '${{ github.run_id }}-${{ github.run_attempt }}';

function assertCompareApproval(source) {
  const approve = releaseJobBlock(source, 'approve');
  assert.match(approve, /^    environment: native-installer-debug$/m, 'approve must enter the debug approval environment');
  assert.equal(jobCondition(approve, 'approve'), "github.event.label.name == 'compare-installer-builds'", 'only the added label starts it, on drafts too');
  assert.doesNotMatch(approve, /actions\/checkout|^    (?:uses|needs):/m, 'approve runs nothing of the pull request');
}

function assertCompareBuild(source, { job, os, order }) {
  const block = releaseJobBlock(source, job);
  assert.match(block, /^    needs: approve$/m, `${job} must wait for the approval`);
  assert.doesNotMatch(block, /^    (?:if|environment):/m, `${job} must be skipped with the approval`);
  const lines = block.split('\n');
  for (const line of [
    `    uses: ./.github/workflows/build-native-${os}.yml`, '      build-kind: release',
    '      commit-sha: ${{ github.event.pull_request.head.sha }}', `      artifact-name: ${COMPARE_ARTIFACT(os, order)}`,
    '      retention-days: 1',
  ]) {
    assert.ok(lines.includes(line), `${job} must declare "${line.trim()}"`);
  }
  assert.equal(lines.includes('      isolated: true'), order === 'second', `only the second build of ${os} is isolated`);
  assert.doesNotMatch(block, /^      version:/m, `${job} must build the two inputs alike`);
}

function assertCompareJob(source) {
  const compare = releaseJobBlock(source, 'compare');
  assert.match(compare, /^    needs: \[windows-first, windows-second, macos-first, macos-second\]$/m, 'compare needs every build');
  assert.doesNotMatch(compare, /^    (?:if|environment):|continue-on-error|\|\| /m, 'a difference must fail the run');
  assert.match(compare, /^        os: \[windows, macos\]$/m, 'compare runs for both platforms');
  for (const order of ['first', 'second']) {
    assert.ok(compare.includes(`name: compare-\${{ matrix.os }}-${order}-\${{ github.run_id }}-\${{ github.run_attempt }}\n          path: \${{ runner.temp }}/${order}-producer\n`), `compare downloads the ${order} build of this run`);
    assert.ok(compare.includes(`(cd "$RUNNER_TEMP/${order}-producer" && sha256sum -c SHA256SUMS)`), `compare checks the ${order} digests`);
    assert.ok(compare.includes(`tar -xpf "$RUNNER_TEMP/${order}-producer/tree.tar" -C "$RUNNER_TEMP/${order}"`), `compare unpacks the ${order} build`);
  }
  assert.match(compare, /release_gate\.py compare-builds --platform "\$PLATFORM" \\\n\s+--first "\$RUNNER_TEMP\/first" --second "\$RUNNER_TEMP\/second" --output "\$RUNNER_TEMP\/compare-report\.json"/, 'compare uses the release comparison');
  assert.match(compare, /^      PLATFORM: \$\{\{ matrix\.os \}\}$/m, 'the platform of the comparison is the matrix leg');
  assert.match(compare, /retention-days: 14\b/, 'the reports are kept');
}

function assertCompareBuildsCaller(source) {
  const executable = executableYaml(source);
  assert.equal(prWorkflowOnBlock(executable).trim(), 'pull_request:\n    types: [labeled]', `${COMPARE_FILE} runs only when a label is added`);
  assert.deepEqual(Object.keys(callerJobKeys(executable)).sort(), ['approve', 'compare', ...COMPARE_BUILDS.map((build) => build.job)].sort());
  assert.match(executable, /^permissions:\n  contents: read\n/m, 'read-only by default');
  assert.doesNotMatch(executable, /:\s*write\b|secrets|run-id:|github-token:|^\s+repository:/m, 'no write token, secret or foreign artifact');
  assert.doesNotMatch(executable, /release_gate\.py"?\s+(?:sign|assemble|bundle)\b|sign-(?:windows|macos)|signtool|codesign|attest|\bgh |git (?:push|tag)/, 'nothing is signed or published');
  assertCompareApproval(executable);
  for (const build of COMPARE_BUILDS) assertCompareBuild(executable, build);
  assertCompareJob(executable);
}

test('the comparison label builds both installers twice and compares them as the release does', async () => {
  assertCompareBuildsCaller(await workflow(COMPARE_FILE));
  assertActionsPinned(await workflow(COMPARE_FILE), COMPARE_FILE);
});

test('the comparison contract rejects trigger, approval, permission, source and comparison regressions', async () => {
  const source = await workflow(COMPARE_FILE);
  const mutations = {
    'also on push to the branch': (text) => text.replace('types: [labeled]', 'types: [labeled, synchronize]'),
    'another label': (text) => text.replace("== 'compare-installer-builds'", "== 'build-windows-installer'"),
    'drafts excluded': (text) => text.replace("== 'compare-installer-builds'", "== 'compare-installer-builds' && github.event.pull_request.draft == false"),
    'no approval environment': (text) => text.replace('    environment: native-installer-debug\n', ''),
    'approve checks out': (text) => text.replace('    steps:\n', '    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\n'),
    'build without approval': (text) => text.replace('    needs: approve\n', ''),
    'build despite a skipped approval': (text) => text.replace('    needs: approve\n', '    needs: approve\n    if: ${{ always() }}\n'),
    'second build cached': (text) => text.replace('      isolated: true\n', ''),
    'debug build': (text) => text.replace('build-kind: release', 'build-kind: debug'),
    'another commit': (text) => text.replace('commit-sha: ${{ github.event.pull_request.head.sha }}', 'commit-sha: ${{ github.sha }}'),
    'long retention': (text) => text.replace('retention-days: 1\n', 'retention-days: 14\n'),
    'one name for both builds': (text) => text.replace('artifact-name: compare-windows-second-', 'artifact-name: compare-windows-first-'),
    'write token': (text) => text.replace('contents: read', 'contents: write'),
    'a secret': (text) => text.replace('      PLATFORM:', '      TOKEN: ${{ secrets.TOKEN }}\n      PLATFORM:'),
    'another run': (text) => text.replace('          path: ${{ runner.temp }}/first-producer\n', '          path: ${{ runner.temp }}/first-producer\n          run-id: 1\n'),
    'signs': (text) => text.replace('release_gate.py compare-builds', 'release_gate.py sign'),
    'second compared with first': (text) => text.replace('--second "$RUNNER_TEMP/second"', '--second "$RUNNER_TEMP/first"'),
    'difference ignored': (text) => text.replace('--output "$RUNNER_TEMP/compare-report.json"', '--output "$RUNNER_TEMP/compare-report.json" || true'),
    'one platform': (text) => text.replace('os: [windows, macos]', 'os: [windows]'),
    'digests unchecked': (text) => text.replace('(cd "$RUNNER_TEMP/second-producer" && sha256sum -c SHA256SUMS)', 'true'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change the workflow`);
    assert.throws(() => assertCompareBuildsCaller(mutated), `the contract must reject "${label}"`);
  }
});

// OTP-25 Task 2: a labeled pull request may build the finished DEBUG installer
// for Windows and/or macOS, but only after a secret-free `native-installer-debug`
// approval. The approval job is a workflow-local convenience gate, not a
// hostile-writer boundary (the workflow header states this); these tests pin the
// exact triggers, the current-label predicates, the exact PR head SHA, approval
// ordering, the read-only zero-secret scope, per-PR cancellation and fork
// behavior.
const PR_INSTALLER_FILE = 'build-pr-installers.yml';
const PR_INSTALLER_EVENTS = ['opened', 'reopened', 'labeled', 'unlabeled', 'synchronize', 'ready_for_review'];
const PR_INSTALLER_LABELS = {
  windows: 'build-windows-installer',
  macos: 'build-macos-installer',
};
const PR_INSTALLER_BUILDERS = {
  windows: 'build-native-windows.yml',
  macos: 'build-native-macos.yml',
};
const PR_INSTALLER_ARTIFACT_NAMES = {
  windows: 'windows-debug-installer-pr-${{ github.event.pull_request.number }}-${{ github.event.pull_request.head.sha }}-run-${{ github.run_id }}',
  macos: 'macos-debug-installer-pr-${{ github.event.pull_request.number }}-${{ github.event.pull_request.head.sha }}-run-${{ github.run_id }}',
};

function prWorkflowOnBlock(source) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => /^on:\s*$/.test(line));
  assert.notEqual(start, -1, 'workflow must declare a top-level on: block');
  const block = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() && !line.startsWith(' ')) break;
    block.push(line);
  }
  return block.join('\n');
}

function prWorkflowPermissions(source) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => /^permissions:\s*$/.test(line));
  assert.notEqual(start, -1, 'workflow must declare permissions at workflow scope');
  const values = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() && !line.startsWith(' ')) break;
    const entry = mappingEntry(line);
    if (entry) values.push(`${entry.key}: ${entry.value}`.trim());
  }
  return values;
}

function prJobBlock(source, job) {
  const match = source.match(new RegExp(`^  ${escapeRegexp(job)}:\\s*$`, 'm'));
  assert.ok(match, `workflow must define job ${job}`);
  const rest = source.slice(match.index + match[0].length);
  const next = rest.match(/^  [A-Za-z0-9_-]+:\s*$/m);
  return next ? source.slice(match.index, match.index + match[0].length + next.index) : source.slice(match.index);
}

function prJobCondition(block) {
  const match = block.match(/^    if: \|\n((?:      [^\n]*\n)+)/m);
  assert.ok(match, 'job must declare a folded if: block');
  return match[1].split('\n').map((line) => line.trim()).filter(Boolean).join(' ');
}

function prContainsPredicate(label) {
  return new RegExp(`contains\\(github\\.event\\.pull_request\\.labels\\.\\*\\.name, '${escapeRegexp(label)}'\\)`);
}

// Evaluate a job `if:` expression against a synthetic pull_request context.
// Only the contexts this workflow is allowed to use are understood; anything
// else (for example a pre-event `github.event.label.name` shortcut) fails.
function evaluatePrLabels(condition, { labels, draft = false, eventName = 'pull_request' }) {
  const expression = condition
    .replaceAll('github.event_name', JSON.stringify(eventName))
    .replaceAll('github.event.pull_request.draft', String(draft))
    .replace(/contains\(github\.event\.pull_request\.labels\.\*\.name,\s*'([^']*)'\)/g, (_, label) => `labels.includes(${JSON.stringify(label)})`);
  assert.doesNotMatch(expression, /github\./, `condition uses an unsupported pull_request context: ${condition}`);
  return new Function('labels', `"use strict"; return (${expression});`)(labels);
}

function assertPrInstallerCaller(source) {
  const name = PR_INSTALLER_FILE;
  const executable = source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');

  // Trigger: exactly the reviewed pull_request events, never pull_request_target.
  const onBlock = prWorkflowOnBlock(source);
  const triggerKeys = onBlock.split('\n').flatMap((line) => {
    const entry = mappingEntry(line);
    return entry && entry.indent === 2 ? [entry.key] : [];
  });
  assert.deepEqual(triggerKeys, ['pull_request'], `${name} must trigger only on pull_request`);
  const typesMatch = onBlock.match(/^  pull_request:\n    types: \[([^\]]+)\]$/m);
  assert.ok(typesMatch, `${name} must declare the pull_request types list`);
  assert.deepEqual(typesMatch[1].split(',').map((value) => value.trim()), PR_INSTALLER_EVENTS, `${name} must use exactly the reviewed pull_request events`);
  assert.doesNotMatch(executable, /pull_request_target/, `${name} must never use pull_request_target`);
  assert.doesNotMatch(executable, /github\.event\.label\.name/, `${name} must re-evaluate the post-event label set, not the event's own label`);

  // Scope: read-only, zero secrets, no cache/write privileges, no cross-run artifact.
  assert.deepEqual(prWorkflowPermissions(source), ['contents: read'], `${name} must declare only contents: read at workflow scope`);
  assert.equal((source.match(/^permissions:\s*$/gm) ?? []).length, 1, `${name} must declare workflow permissions exactly once`);
  for (const forbidden of [/contents:\s*write/, /\bwrite-all\b/, /^\s*id-token:/m, /^\s*pull-requests:/m, /^\s*packages:/m, /^\s*cache:/m]) {
    assert.doesNotMatch(executable, forbidden, `${name} must not grant ${forbidden}`);
  }
  assert.doesNotMatch(executable, /\$\{\{\s*secrets\./, `${name} must not reference any secret`);
  assert.doesNotMatch(executable, /^\s*secrets:/m, `${name} must not declare a secrets mapping`);
  assertNoSecretRunInterpolation(executable, name);
  assert.doesNotMatch(executable, /actions\/download-artifact@/, `${name} must not download artifacts from another run`);

  // Per-PR concurrency cancels a stale run when the head SHA or labels change.
  assert.match(source, /^concurrency:\n  group: pr-installers-\$\{\{ github\.event\.pull_request\.number \}\}\n  cancel-in-progress: true$/m, `${name} must cancel stale runs per pull request`);

  // Exactly the approval job and the two platform callers.
  assert.deepEqual(Object.keys(callerJobKeys(source)).sort(), ['approve', 'macos', 'windows'], `${name} must declare exactly the approval job and both platform callers`);

  const approve = prJobBlock(source, 'approve');
  const windows = prJobBlock(source, 'windows');
  const macos = prJobBlock(source, 'macos');

  // The approval job is a secret-free environment gate that runs no PR code.
  assert.match(approve, /^    runs-on: ubuntu-latest$/m, `${name} approval must run on ubuntu-latest`);
  assert.match(approve, /^    environment: native-installer-debug$/m, `${name} approval must enter the secret-free native-installer-debug environment`);
  assert.match(approve, /^    permissions:\n      contents: read$/m, `${name} approval must be read-only`);
  assert.doesNotMatch(approve, /^\s+uses:/m, `${name} approval must call no action`);
  assert.doesNotMatch(approve, /actions\/checkout|gradlew|bridgeInstaller|setup-java|setup-python/, `${name} approval must not check out or build anything`);
  assert.doesNotMatch(approve, /secrets/, `${name} approval must be secret-free`);
  assert.equal((executable.match(/^\s*environment:/gm) ?? []).length, 1, `${name} must assign a protected environment only to the approval job`);
  const approveIndex = source.search(/^  approve:\s*$/m);
  assert.ok(approveIndex !== -1, `${name} must declare the approve job`);

  // The conditions: pull_request, non-draft, current label presence.
  const conditions = {
    approve: prJobCondition(approve),
    windows: prJobCondition(windows),
    macos: prJobCondition(macos),
  };
  assert.match(conditions.approve, /github\.event_name == 'pull_request'/, `${name} approval must be pull_request-only`);
  assert.match(conditions.approve, /github\.event\.pull_request\.draft == false/, `${name} approval must skip drafts`);
  for (const label of Object.values(PR_INSTALLER_LABELS)) {
    assert.match(conditions.approve, prContainsPredicate(label), `${name} approval must run for the ${label} label`);
  }

  for (const [platform, builder] of Object.entries(PR_INSTALLER_BUILDERS)) {
    const block = platform === 'windows' ? windows : macos;
    const jobIndex = source.search(new RegExp(`^  ${platform}:\\s*$`, 'm'));
    assert.ok(approveIndex < jobIndex, `${name} approval must precede the ${platform} build`);
    assert.match(block, new RegExp(`^    uses: \\./\\.github/workflows/${escapeRegexp(builder)}$`, 'm'), `${platform} must call the ${builder} producer`);
    assert.match(block, /^    needs: approve$/m, `${platform} must wait for approval`);
    assert.doesNotMatch(block, /^\s*environment:/m, `${platform} must not enter a protected environment`);
    assert.doesNotMatch(block, /^\s*secrets:/m, `${platform} must pass no secret`);
    assert.doesNotMatch(block, /github\.sha\b/, `${platform} must build the pull request head commit, never the merge commit`);
    assert.match(block, /^      commit-sha: \$\{\{ github\.event\.pull_request\.head\.sha \}\}$/m, `${platform} must pass the exact PR head SHA`);
    assert.match(block, /^      build-kind: debug$/m, `${platform} must build the debug installer only`);
    assert.doesNotMatch(block, /build-kind: release/, `${platform} must never build a release channel`);
    const artifact = block.match(/^      artifact-name: (.+)$/m);
    assert.ok(artifact, `${platform} must name its debug artifact`);
    assert.equal(artifact[1].trim(), PR_INSTALLER_ARTIFACT_NAMES[platform], `${platform} must encode the PR number, head SHA and run ID in the artifact name`);
    const condition = conditions[platform];
    assert.match(condition, /github\.event_name == 'pull_request'/, `${platform} must only run on pull_request`);
    assert.match(condition, /github\.event\.pull_request\.draft == false/, `${platform} must skip drafts`);
    assert.match(condition, prContainsPredicate(PR_INSTALLER_LABELS[platform]), `${platform} must require the ${PR_INSTALLER_LABELS[platform]} label`);
    for (const [other, label] of Object.entries(PR_INSTALLER_LABELS)) {
      if (other === platform) continue;
      assert.doesNotMatch(condition, prContainsPredicate(label), `${platform} must not build for ${other}'s label`);
    }
  }

  // Behavior: no label -> nothing, each label -> its platform, both -> both.
  // `unlabeled` is modelled by the post-event label set, so removing a label
  // deselects that platform on the next run.
  const selected = (labels) => Object.keys(PR_INSTALLER_BUILDERS).filter((platform) => evaluatePrLabels(conditions[platform], { labels }));
  const matrix = [
    { labels: [], expected: [] },
    { labels: ['unrelated label'], expected: [] },
    { labels: [PR_INSTALLER_LABELS.windows], expected: ['windows'] },
    { labels: [PR_INSTALLER_LABELS.macos], expected: ['macos'] },
    { labels: [PR_INSTALLER_LABELS.windows, PR_INSTALLER_LABELS.macos], expected: ['windows', 'macos'] },
    { labels: ['unrelated label', PR_INSTALLER_LABELS.macos], expected: ['macos'] },
    { labels: [PR_INSTALLER_LABELS.macos], expected: ['macos'] }, // Windows label removed
    { labels: [PR_INSTALLER_LABELS.windows], expected: ['windows'] }, // macOS label removed
  ];
  for (const { labels, expected } of matrix) {
    assert.deepEqual(selected(labels), expected, `${name} labels ${JSON.stringify(labels)} must select ${JSON.stringify(expected)}`);
    assert.equal(
      evaluatePrLabels(conditions.approve, { labels }),
      expected.length > 0,
      `${name} approval must run exactly when a labeled platform is selected (${JSON.stringify(labels)})`,
    );
  }
  for (const job of Object.keys(conditions)) {
    assert.equal(evaluatePrLabels(conditions[job], { labels: Object.values(PR_INSTALLER_LABELS), draft: true }), false, `${name} job ${job} must skip drafts`);
    assert.equal(evaluatePrLabels(conditions[job], { labels: Object.values(PR_INSTALLER_LABELS), eventName: 'push' }), false, `${name} job ${job} must only run on pull_request`);
  }

  // Approval-boundary honesty: a PR editing its own pull_request workflow can
  // remove this workflow-local gate; resisting a malicious writer needs a
  // separately approved trusted dispatcher. Do not claim tamper resistance.
  const comments = source.split('\n').filter((line) => line.trimStart().startsWith('#')).join('\n');
  assert.match(comments, /workflow-local convenience gate/, `${name} must document the approval boundary as a workflow-local convenience gate`);
  assert.match(comments, /not a tamper-resistant/, `${name} must not claim the approval gate is tamper-resistant`);
  assert.match(comments, /edits its own `?pull_request`? workflow/, `${name} must state that a PR can edit its own pull_request workflow`);
  assert.match(comments, /can remove this job/, `${name} must state that such an edit can remove the approval job`);
  assert.match(comments, /trusted-collaborator[^.]*zero-secret/, `${name} must scope the gate to the trusted-collaborator zero-secret debug model`);
  assert.match(comments, /separately approved trusted dispatcher/, `${name} must point a hostile-writer requirement at a separately approved trusted dispatcher`);
  assert.match(comments, /fork[^.]*workflow approval/i, `${name} must document GitHub's additional fork workflow approval`);
  assert.match(comments, /NOT FOR RELEASE/, `${name} must mark the debug output as not for release`);
}

test('PR installer caller builds only labeled platforms from the exact PR head SHA after approval', async () => {
  const source = await workflow(PR_INSTALLER_FILE);
  assertPrInstallerCaller(source);
  // The build jobs carry no secret and no environment, so fork PRs get nothing
  // beyond the read-only token (GitHub may additionally hold fork runs for its
  // own workflow approval; the workflow header says so).
  for (const platform of Object.keys(PR_INSTALLER_BUILDERS)) {
    const block = prJobBlock(source, platform);
    assert.doesNotMatch(block, /secrets:/, `${platform} must remain secret-free for fork pull requests`);
    assert.doesNotMatch(block, /^\s*environment:/m, `${platform} must remain outside the approval environment for fork pull requests`);
  }
});

test('PR installer caller re-evaluates the current label set on every reviewed pull_request event', async () => {
  const source = await workflow(PR_INSTALLER_FILE);
  const onBlock = prWorkflowOnBlock(source);
  assert.deepEqual(
    onBlock.split('\n').flatMap((line) => {
      const entry = mappingEntry(line);
      return entry && entry.indent === 2 ? [entry.key] : [];
    }),
    ['pull_request'],
    'the only trigger may be pull_request',
  );
  const types = onBlock.match(/^  pull_request:\n    types: \[([^\]]+)\]$/m);
  assert.ok(types, 'pull_request types must be declared inline');
  assert.deepEqual(types[1].split(',').map((value) => value.trim()), PR_INSTALLER_EVENTS, 'every reviewed event must re-evaluate the label set');
  const executable = source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
  for (const forbidden of [/pull_request_target/, /github\.event\.label\.name/, /^\s*push:/m, /^\s*schedule:/m, /^\s*workflow_dispatch:/m]) {
    assert.doesNotMatch(executable, forbidden, `the PR installer caller must not use ${forbidden}`);
  }
  // The post-event label set is what `unlabeled` and `synchronize` see.
  const conditions = {
    approve: prJobCondition(prJobBlock(source, 'approve')),
    windows: prJobCondition(prJobBlock(source, 'windows')),
    macos: prJobCondition(prJobBlock(source, 'macos')),
  };
  assert.deepEqual(
    Object.keys(PR_INSTALLER_BUILDERS).filter((platform) => evaluatePrLabels(conditions[platform], { labels: [PR_INSTALLER_LABELS.macos] })),
    ['macos'],
    'removing the Windows label must leave only the macOS build selected',
  );
  assert.deepEqual(
    Object.keys(PR_INSTALLER_BUILDERS).filter((platform) => evaluatePrLabels(conditions[platform], { labels: [PR_INSTALLER_LABELS.windows] })),
    ['windows'],
    'removing the macOS label must leave only the Windows build selected',
  );
  assert.equal(evaluatePrLabels(conditions.approve, { labels: [] }), false, 'removing every label must not request approval');
});

test('PR installer approval job is secret-free and gates both platform builds', async () => {
  const source = await workflow(PR_INSTALLER_FILE);
  const approve = prJobBlock(source, 'approve');
  assert.match(approve, /^    runs-on: ubuntu-latest$/m, 'the approval job must run on ubuntu-latest');
  assert.match(approve, /^    environment: native-installer-debug$/m, 'the approval job must reference native-installer-debug');
  assert.match(approve, /^    permissions:\n      contents: read$/m, 'the approval job must be read-only');
  assert.doesNotMatch(approve, /secrets|actions\/checkout|gradlew|bridgeInstaller|bridgePackage/, 'the approval job must not use secrets, checkout or build');
  const approveIndex = source.search(/^  approve:\s*$/m);
  const windowsIndex = source.search(/^  windows:\s*$/m);
  const macosIndex = source.search(/^  macos:\s*$/m);
  assert.ok(approveIndex !== -1 && windowsIndex !== -1 && macosIndex !== -1, 'all three jobs must exist');
  assert.ok(approveIndex < windowsIndex && approveIndex < macosIndex, 'the approval job must precede both platform builds');
  for (const platform of Object.keys(PR_INSTALLER_BUILDERS)) {
    const block = prJobBlock(source, platform);
    assert.match(block, /^    needs: approve$/m, `${platform} must depend on the approval job`);
    assert.doesNotMatch(block, /^\s*environment:/m, `${platform} must not repeat the environment`);
  }
});

test('PR installer caller keeps a read-only zero-secret scope and cancels stale per-PR runs', async () => {
  const source = await workflow(PR_INSTALLER_FILE);
  assert.deepEqual(prWorkflowPermissions(source), ['contents: read'], 'workflow scope must be contents: read only');
  assert.equal((source.match(/^permissions:\s*$/gm) ?? []).length, 1, 'only the workflow scope may declare permissions');
  assert.match(source, /^concurrency:\n  group: pr-installers-\$\{\{ github\.event\.pull_request\.number \}\}\n  cancel-in-progress: true$/m, 'per-PR concurrency must cancel stale runs');
  const executable = source.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
  assert.doesNotMatch(executable, /\$\{\{\s*secrets\./, 'no secret expression may appear');
  assert.doesNotMatch(executable, /^\s*secrets:/m, 'no secrets mapping may appear');
  assert.doesNotMatch(executable, /actions\/download-artifact@/, 'the PR path must not consume another run\'s artifacts');
  for (const forbidden of [/contents:\s*write/, /write-all/, /id-token:/, /pull-requests:/, /packages:/, /cache:/]) {
    assert.doesNotMatch(executable, forbidden, `the PR path must not grant ${forbidden}`);
  }
  for (const platform of Object.keys(PR_INSTALLER_BUILDERS)) {
    const block = prJobBlock(source, platform);
    assert.match(block, /^      build-kind: debug$/m, `${platform} must request a debug build`);
    assert.match(block, /^      commit-sha: \$\{\{ github\.event\.pull_request\.head\.sha \}\}$/m, `${platform} must build the PR head SHA`);
    assert.doesNotMatch(block, /github\.sha\b/, `${platform} must not fall back to the merge SHA`);
  }
});

test('PR installer caller contract rejects routing, approval, scope and boundary regressions', async () => {
  const source = await workflow(PR_INSTALLER_FILE);
  const mutations = {
    'merge SHA instead of head SHA': (text) => text.replaceAll('commit-sha: ${{ github.event.pull_request.head.sha }}', 'commit-sha: ${{ github.sha }}'),
    'missing approval dependency': (text) => text.replaceAll('    needs: approve\n', ''),
    'draft PR allowed': (text) => text.replaceAll('      github.event.pull_request.draft == false &&\n', ''),
    'wrong Windows label': (text) => text.replaceAll("'build-windows-installer'", "'windows build'"),
    'retired Windows label': (text) => text.replaceAll("'build-windows-installer'", "'windows-installer-build'"),
    'retired macOS label': (text) => text.replaceAll("'build-macos-installer'", "'mac-installer-build'"),
    'pre-event label shortcut': (text) => text.replace(
      "contains(github.event.pull_request.labels.*.name, 'build-windows-installer')",
      "github.event.label.name == 'build-windows-installer'",
    ),
    'pull_request_target trigger': (text) => text.replace('  pull_request:\n    types:', '  pull_request_target:\n    types:'),
    'extra push trigger': (text) => text.replace('  pull_request:\n    types:', '  push:\n  pull_request:\n    types:'),
    'edited event list': (text) => text.replace('synchronize, ready_for_review]', 'synchronize, edited]'),
    'secret mapping': (text) => text.replace(
      '    uses: ./.github/workflows/build-native-windows.yml',
      '    secrets:\n      TOKEN: ${{ secrets.TOKEN }}\n    uses: ./.github/workflows/build-native-windows.yml',
    ),
    'write permission': (text) => text.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'),
    'cache permission': (text) => text.replace('permissions:\n  contents: read', 'permissions:\n  contents: read\n  cache: write'),
    'environment on a build job': (text) => text.replace(
      '    uses: ./.github/workflows/build-native-macos.yml',
      '    environment: native-installer-debug\n    uses: ./.github/workflows/build-native-macos.yml',
    ),
    'wrong approval environment': (text) => text.replace('environment: native-installer-debug', 'environment: native-installer'),
    'release build kind': (text) => text.replaceAll('      build-kind: debug', '      build-kind: release'),
    'artifact without head SHA': (text) => text.replaceAll('-${{ github.event.pull_request.head.sha }}-run-', '-run-'),
    'artifact without run ID': (text) => text.replaceAll('}-run-${{ github.run_id }}', '}'),
    'approval checks out code': (text) => text.replace(
      '    steps:\n',
      '    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\n',
    ),
    'approval runs a build': (text) => text.replace('    steps:\n', '    steps:\n      - run: ./gradlew bridgeInstallerDebug\n'),
    'non-cancelling concurrency': (text) => text.replace('cancel-in-progress: true', 'cancel-in-progress: false'),
    'wrong concurrency group': (text) => text.replace('group: pr-installers-${{ github.event.pull_request.number }}', 'group: pr-installers'),
    'artifact download': (text) => `${text}\n  stray:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/download-artifact@37930b1c2abaa49bbe596cd826c3c89aef350131 # v7\n`,
    'removed approval-boundary honesty': (text) => text
      // Remove only the honesty comment lines: replacing path separators would corrupt the
      // reusable-workflow paths and fail the contract for an unrelated reason.
      .replace('# - The approve job is a workflow-local convenience gate.\n', '')
      .replace('# - It is not a tamper-resistant security boundary.\n', '')
      .replace('# - A pull request that edits its own `pull_request` workflow can remove this job.\n', ''),
    'claimed tamper resistance': (text) => text.replace('not a tamper-resistant', 'a tamper-resistant'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change the workflow`);
    assert.throws(() => assertPrInstallerCaller(mutated), `the contract must reject "${label}"`);
  }
  // The honesty mutation only removes comment lines, so it must fail on the specific
  // approval-boundary diagnostic; failing elsewhere would mean an unrelated check fired.
  const dishonest = mutations['removed approval-boundary honesty'](source);
  assert.throws(
    () => assertPrInstallerCaller(dishonest),
    (error) => /approval boundary as a workflow-local convenience gate/.test(error.message),
    'removing the approval-boundary honesty must fail the workflow-local convenience gate diagnostic',
  );
});

// Task 11: `android/` becomes an independent Gradle build at the layout cut-over, but it never
// carries a second wrapper. Until the cut-over the two shims delegate to the repository-root
// wrapper, so `cd android && ./gradlew …` works while exactly one gradle-wrapper.jar and one
// distribution remain in the repository. The shims are real LF files, never symlinks.
const ANDROID_SHIM_CONTENTS = {
  'android/gradlew': '#!/bin/sh\nexec "$(dirname "$0")/../gradlew" "$@"\n',
  'android/gradlew.bat': '@call "%~dp0..\\gradlew.bat" %*\n',
};

test('android shims delegate to the root wrapper, are not symlinks, use LF and the repository has exactly one gradle-wrapper.jar', async () => {
  for (const [name, expected] of Object.entries(ANDROID_SHIM_CONTENTS)) {
    const info = lstatSync(join(repository, name));
    assert.ok(!info.isSymbolicLink(), `${name} must not be a symlink`);
    assert.ok(info.isFile(), `${name} must be a regular file`);
    const bytes = readFileSync(join(repository, name));
    assert.ok(!bytes.includes('\r'), `${name} must use LF line endings`);
    assert.equal(bytes.toString('utf8'), expected, `${name} must delegate to the root wrapper`);
  }
  const shim = lstatSync(join(repository, 'android/gradlew'));
  assert.ok((shim.mode & 0o111) !== 0, 'the POSIX android/gradlew shim must be executable');
  // The shims must keep LF on checkout on every host, including Windows.
  const attributes = (await readFile(new URL('android/.gitattributes', root), 'utf8')).split('\n');
  for (const line of ['gradlew text eol=lf', 'gradlew.bat text eol=lf']) {
    assert.ok(attributes.includes(line), `android/.gitattributes must declare "${line}"`);
  }
  const tracked = spawnSync('git', ['ls-files'], { cwd: repository, encoding: 'utf8' });
  assert.equal(tracked.status, 0, `git ls-files failed: ${tracked.stderr}`);
  const wrapperJars = tracked.stdout.split('\n').filter((path) => path === 'gradle-wrapper.jar' || path.endsWith('/gradle-wrapper.jar'));
  assert.deepEqual(wrapperJars, ['gradle/wrapper/gradle-wrapper.jar'], 'the repository must track exactly one gradle-wrapper.jar, the root wrapper');
});

// ---------------------------------------------------------------------------------------------------------
// Task 15: the Android cut-over. Android Gradle commands run from android/, the repository guards run from
// the repository root and scan the relocated sources, and tooling proves the root aliases with a dry run.

const ROOT_ANDROID_ALIASES = [
  'assembleDebug', 'assembleRelease', 'testDebugUnitTest', 'lintDebug',
  'spotlessCheck', 'detekt', 'connectedDebugAndroidTest', 'protocolCheck',
];

function stepRunText(step) {
  return runCommands(step.join('\n')).join('\n');
}

function stepContaining(jobText, needle) {
  const step = steps(jobText).find((candidate) => candidate.join('\n').includes(needle));
  assert.ok(step, `job must define a step containing "${needle}"`);
  return step;
}

function stepWorkingDirectory(step) {
  const entries = step.map(mappingEntry).filter((entry) => entry?.key === 'working-directory');
  assert.ok(entries.length <= 1, 'a step must declare at most one working-directory');
  return entries[0]?.value.trim() ?? null;
}

// The key/value entries nested directly under a step's `with:` mapping. Action inputs must live here;
// a step-level key with the same name would be an invalid action step.
function stepWithEntries(step) {
  const withIndex = step.findIndex((line) => {
    const entry = mappingEntry(line);
    return entry?.key === 'with' && entry.value.trim() === '';
  });
  if (withIndex === -1) return null;
  const withIndent = mappingEntry(step[withIndex]).indent;
  const entries = [];
  for (let index = withIndex + 1; index < step.length; index += 1) {
    const line = step[index];
    if (line.trim() && line.match(/^\s*/)[0].length <= withIndent) break;
    const entry = mappingEntry(line);
    if (entry && entry.indent === withIndent + 2) entries.push({ key: entry.key, value: entry.value.trim() });
  }
  return entries;
}

function gradleSteps(jobText) {
  return steps(jobText).filter((step) => /(?:^|\s)\.\/gradlew(?:\s|$)/.test(stepRunText(step)));
}

function assertAndroidCheckLayout(source, scriptText, pairingScriptText) {
  const jobs = workflowJobBlocks(executableYaml(source));
  assert.deepEqual(Object.keys(jobs).sort(), ['instrumented-tests', 'lint', 'release-hook-guard', 'unit-tests'], 'check-android must keep its four jobs');
  for (const job of ['lint', 'release-hook-guard', 'unit-tests']) {
    const gradle = gradleSteps(jobs[job]);
    assert.ok(gradle.length > 0, `check-android/${job} must run Gradle`);
    for (const step of gradle) {
      assert.equal(stepWorkingDirectory(step), 'android', `check-android/${job} Gradle steps must run from android/`);
    }
  }
  // The emulator runner executes its script from android/ through its working-directory input. Both
  // are action inputs inside `with:`, never step-level keys: a step-level `working-directory` would be
  // an invalid action step that ignores the directory.
  const emulator = steps(jobs['instrumented-tests']).find((step) => stepUses(step).some((use) => use.startsWith('reactivecircus/android-emulator-runner')));
  assert.ok(emulator, 'instrumented-tests must use the Android emulator runner');
  const withEntries = stepWithEntries(emulator);
  assert.ok(withEntries, 'the emulator runner must declare a with: mapping');
  assert.deepEqual(withEntries.filter((entry) => entry.key === 'working-directory'), [{ key: 'working-directory', value: 'android' }], 'the emulator working-directory must be an action input inside with:');
  assert.deepEqual(withEntries.filter((entry) => entry.key === 'script'), [{ key: 'script', value: './gradlew connectedDebugAndroidTest' }], 'the emulator script input must run the Android-root task');
  const usesIndent = mappingEntry(emulator.find((line) => mappingEntry(line)?.key === 'uses')).indent;
  const stepLevelKeys = emulator.map(mappingEntry).filter((entry) => entry?.indent === usesIndent).map((entry) => entry.key);
  assert.ok(!stepLevelKeys.includes('working-directory') && !stepLevelKeys.includes('script'), 'the emulator runner inputs must not be step-level keys');

  // Repository guards run from the root. The raw-Log and Kotlin pairing-code guards are scripts;
  // their scope is read from the script text, never from an inline workflow body.
  const mac = stepContaining(jobs.lint, 'check-mac-comparisons');
  assert.equal(stepRunText(mac).trim(), 'node scripts/check-mac-comparisons.mjs --scan android/app/src/main', 'the MAC guard must scan android/app/src/main from the root');
  assert.equal(stepWorkingDirectory(mac), null, 'the MAC guard must run from the repository root');
  const log = stepContaining(jobs.lint, 'android/scripts/check-raw-log.sh');
  assert.equal(stepRunText(log).trim(), 'android/scripts/check-raw-log.sh', 'the raw-Log guard must run its script');
  assert.equal(stepWorkingDirectory(log), null, 'the raw-Log guard must run from the repository root');
  const rawLogGreps = scriptText.split('\n').filter((line) => line.includes('--include=*.kt'));
  assert.equal(rawLogGreps.length, 3, 'android/scripts/check-raw-log.sh must keep its three greps');
  for (const line of rawLogGreps) {
    assert.match(line, /android\/app\/src\/main android\/app\/src\/debug --include=\*\.kt/, 'each raw-Log grep must scan the relocated main and debug sources');
    assert.match(line, /grep -v "LogSink\.kt"/, 'each raw-Log grep must keep the LogSink.kt exemption');
  }
  const pairing = stepContaining(jobs.lint, 'android/scripts/check-pairing-code.sh');
  assert.equal(stepRunText(pairing).trim(), 'android/scripts/check-pairing-code.sh', 'the Kotlin pairing-code guard must run its script');
  assert.equal(stepWorkingDirectory(pairing), null, 'the pairing-code guard must run from the repository root');
  assert.match(pairingScriptText, /android\/app\/src\/debug --include=\*\.kt/, 'the Kotlin pairing-code guard must scan android/app/src/debug');
  assert.doesNotMatch(pairingScriptText, /web-extension\/src\/debug/, 'the web-extension pairing-code guard belongs to web-extension / lint');

  // The root-only host-JNI prebuild is gone; the NDK version comes from the Android build.
  assert.doesNotMatch(executableYaml(source), /rustHostJni/, 'check-android must not run the root-only rustHostJni alias');
  for (const job of ['release-hook-guard', 'instrumented-tests']) {
    const ndk = stepContaining(jobs[job], 'rustNdkVersion');
    assert.equal(stepWorkingDirectory(ndk), 'android', `check-android/${job} must read rustNdkVersion from android/`);
  }
  // The Android outputs live under android/.
  assert.match(source, /path: android\/app\/build\/test-results\//, 'unit-test results upload must read android/app/build/test-results/');
  assert.match(source, /path: \|\n\s+android\/app\/build\/outputs\/androidTest-results\/\n\s+android\/system-tests\/build\/outputs\/androidTest-results\/\n/, 'instrumented results upload must read the results of both modules');
}

test('check-android runs Gradle from android and guards from the root', async () => {
  const source = await workflow('check-android.yml');
  const scripts = {
    rawLog: await readFile(new URL('android/scripts/check-raw-log.sh', root), 'utf8'),
    pairing: await readFile(new URL('android/scripts/check-pairing-code.sh', root), 'utf8'),
  };
  assertAndroidCheckLayout(source, scripts.rawLog, scripts.pairing);
  const mutations = {
    'gradle from the root': (text) => text.replace('      - run: ./gradlew spotlessCheck --stacktrace\n        working-directory: android\n', '      - run: ./gradlew spotlessCheck --stacktrace\n'),
    'guard from android': (text) => text.replace('        run: node scripts/check-mac-comparisons.mjs --scan android/app/src/main\n', '        working-directory: android\n        run: node scripts/check-mac-comparisons.mjs --scan android/app/src/main\n'),
    'scan outside the relocated root': (text) => text.replace('--scan android/app/src/main', '--scan web-extension/src'),
    'guards off the relocated sources': (text) => text.replaceAll('android/app/src/main', 'app/src/main'),
    'raw-log invocation changed': (text) => text.replace('        run: android/scripts/check-raw-log.sh\n', '        run: android/scripts/other.sh\n'),
    'raw-log guard from android': (text) => text.replace('      - name: Guard against raw android.util.Log usage outside LogSink.kt\n        run: android/scripts/check-raw-log.sh\n', '      - name: Guard against raw android.util.Log usage outside LogSink.kt\n        working-directory: android\n        run: android/scripts/check-raw-log.sh\n'),
    'pairing invocation changed': (text) => text.replace('        run: android/scripts/check-pairing-code.sh\n', '        run: android/scripts/other.sh\n'),
    'pairing guard from android': (text) => text.replace('      - name: Guard against pairing-code logging in the Kotlin debug surface\n        run: android/scripts/check-pairing-code.sh\n', '      - name: Guard against pairing-code logging in the Kotlin debug surface\n        working-directory: android\n        run: android/scripts/check-pairing-code.sh\n'),
    'root host-JNI prebuild': (text) => text.replace('      - run: ./gradlew testDebugUnitTest\n        working-directory: android\n', '      - run: ./gradlew rustHostJni\n      - run: ./gradlew testDebugUnitTest\n        working-directory: android\n'),
    'ndk from the root': (text) => text.replace('        working-directory: android\n        run: |\n          NDK_VERSION="$(./gradlew -q rustNdkVersion)"', '        run: |\n          NDK_VERSION="$(./gradlew -q rustNdkVersion)"'),
    'emulator directory at step level': (text) => text
      .replace('      - uses: reactivecircus/android-emulator-runner@4c44018e59b437e86cdfc41da381398f93ed8808 # v2\n        with:\n', '      - uses: reactivecircus/android-emulator-runner@4c44018e59b437e86cdfc41da381398f93ed8808 # v2\n        working-directory: android\n        with:\n')
      .replace('          working-directory: android\n          script: ./gradlew connectedDebugAndroidTest\n', '          script: ./gradlew connectedDebugAndroidTest\n'),
    'stale upload path': (text) => text.replace('path: android/app/build/test-results/', 'path: app/build/test-results/'),
    'emulator results of one module': (text) => text.replace('            android/system-tests/build/outputs/androidTest-results/\n', ''),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change check-android.yml`);
    assert.throws(() => assertAndroidCheckLayout(mutated, scripts.rawLog, scripts.pairing), `the contract must reject "${label}"`);
  }
  const scriptMutations = {
    'first raw-Log grep narrowed to main': {
      script: 'rawLog',
      mutate: (text) => text.replace('android/app/src/main android/app/src/debug --include=*.kt', 'android/app/src/main --include=*.kt'),
    },
    'second raw-Log grep narrowed to main': {
      script: 'rawLog',
      mutate: (text) => text.replace('grep -rnE "Log\\.[dweiv]\\(" android/app/src/main android/app/src/debug --include=*.kt', 'grep -rnE "Log\\.[dweiv]\\(" android/app/src/main --include=*.kt'),
    },
    'LogSink.kt filter dropped': {
      script: 'rawLog',
      mutate: (text) => text.replaceAll(' | grep -v "LogSink.kt"', ''),
    },
    'web pairing guard back in android': {
      script: 'pairing',
      mutate: (text) => text.replace('exit $fail', 'if grep -rnE "x" web-extension/src/debug --include=*.ts; then exit 1; fi\nexit $fail'),
    },
  };
  for (const [label, { script, mutate }] of Object.entries(scriptMutations)) {
    const mutated = mutate(scripts[script]);
    assert.notEqual(mutated, scripts[script], `mutation "${label}" must change the ${script} guard script`);
    const rawLogScript = script === 'rawLog' ? mutated : scripts.rawLog;
    const pairingScript = script === 'pairing' ? mutated : scripts.pairing;
    assert.throws(() => assertAndroidCheckLayout(source, rawLogScript, pairingScript), `the contract must reject "${label}"`);
  }
});

const NDK_EXPORT = 'echo "ANDROID_NDK_HOME=$ANDROID_SDK_ROOT/ndk/$NDK_VERSION" >> "$GITHUB_ENV"';
const NDK_SDKMANAGER_INSTALL = '"$ANDROID_SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" "ndk;$NDK_VERSION"';

// GitHub's ubuntu-latest image presets ANDROID_NDK_HOME to its own NDK, and the Rust build
// resolves ANDROID_NDK_HOME first. A job that installs the pinned NDK but leaves the preset
// in place resolves the runner default and fails requireNdkVersion, so every install step
// must both run sdkmanager and export the installed path through $GITHUB_ENV.
function assertPinnedNdkExports(source, name) {
  const installs = [];
  for (const [job, block] of Object.entries(workflowJobBlocks(executableYaml(source)))) {
    for (const step of steps(block)) {
      const stepName = step.map(mappingEntry).find((entry) => entry?.key === 'name')?.value.trim();
      if (stepName !== 'Install pinned Android NDK') continue;
      installs.push(job);
      const commands = stepRunText(step).split('\n').map((line) => line.trim());
      const installAt = commands.indexOf(NDK_SDKMANAGER_INSTALL);
      assert.notEqual(installAt, -1, `${name}/${job} must install the pinned NDK with sdkmanager`);
      const exportAt = commands.indexOf(NDK_EXPORT);
      assert.notEqual(exportAt, -1, `${name}/${job} must export ANDROID_NDK_HOME to $GITHUB_ENV`);
      assert.ok(exportAt > installAt, `${name}/${job} must export ANDROID_NDK_HOME after installing it`);
    }
  }
  assert.ok(installs.length > 0, `${name} must install the pinned Android NDK`);
  return installs;
}

test('every pinned Android NDK install exports the installed path to $GITHUB_ENV', async () => {
  // Job counts: the install happens once per NDK-using job, and no job may lose the export.
  const expectedInstalls = {
    'check-android.yml': 2,
    'check-rust.yml': 3,
    'build-android.yml': 1,
    'build-rust.yml': 1,
  };
  for (const [name, count] of Object.entries(expectedInstalls)) {
    const source = await workflow(name);
    assert.equal(assertPinnedNdkExports(source, name).length, count, `${name} must install the pinned NDK in every NDK-using job`);
    // Dropping the export from the first install step must fail, even when other steps keep it.
    const dropped = source.replace(`          ${NDK_EXPORT}\n`, '');
    assert.notEqual(dropped, source, `removing the $GITHUB_ENV export must change ${name}`);
    assert.throws(() => assertPinnedNdkExports(dropped, name), `the contract must reject ${name} without the $GITHUB_ENV export`);
    const replaced = source.replace(NDK_EXPORT, 'echo "ANDROID_NDK_HOME=/usr/local/lib/android/sdk/ndk/27.3.13750724" >> "$GITHUB_ENV"');
    assert.notEqual(replaced, source, `changing the exported path must change ${name}`);
    assert.throws(() => assertPinnedNdkExports(replaced, name), `the contract must reject ${name} exporting an unpinned NDK path`);
  }
});

function assertWebExtensionGuards(source, pairingScriptText) {
  const lint = workflowJobBlocks(executableYaml(source)).lint;
  const mac = stepContaining(lint, 'check-mac-comparisons');
  assert.equal(stepRunText(mac).trim(), 'node scripts/check-mac-comparisons.mjs --scan web-extension/src', 'web-extension lint must scan web-extension/src from the root');
  assert.equal(stepWorkingDirectory(mac), null, 'the MAC guard must run from the repository root');
  const pairing = stepContaining(lint, 'web-extension/scripts/check-pairing-code.sh');
  assert.equal(stepRunText(pairing).trim(), 'web-extension/scripts/check-pairing-code.sh', 'the pairing-code guard must run its script');
  assert.equal(stepWorkingDirectory(pairing), null, 'the pairing-code guard must run from the repository root');
  assert.match(pairingScriptText, /web-extension\/src\/debug --include=\*\.ts/, 'the web-extension pairing-code guard must scan web-extension/src/debug');
  assert.match(pairingScriptText, /PairingCode/, 'the web-extension pairing-code guard must inspect code-bearing values');
}

test('web-extension lint runs the MAC and pairing-code guards', async () => {
  const source = await workflow('check-web-extension.yml');
  const pairingScript = await readFile(new URL('web-extension/scripts/check-pairing-code.sh', root), 'utf8');
  assertWebExtensionGuards(source, pairingScript);
  const mutations = {
    'root scan removed': (text) => text.replace('node scripts/check-mac-comparisons.mjs --scan web-extension/src', 'node scripts/check-mac-comparisons.mjs'),
    'android scan': (text) => text.replace('--scan web-extension/src', '--scan android/app/src/main'),
    'guard from the extension directory': (text) => text.replace('        run: node scripts/check-mac-comparisons.mjs --scan web-extension/src\n', '        working-directory: web-extension\n        run: node scripts/check-mac-comparisons.mjs --scan web-extension/src\n'),
    'pairing step invocation changed': (text) => text.replace('        run: web-extension/scripts/check-pairing-code.sh\n', '        run: web-extension/scripts/other.sh\n'),
    'pairing guard from the extension directory': (text) => text.replace('      - name: Guard against pairing-code logging in the Chrome debug surface\n        run: web-extension/scripts/check-pairing-code.sh\n', '      - name: Guard against pairing-code logging in the Chrome debug surface\n        working-directory: web-extension\n        run: web-extension/scripts/check-pairing-code.sh\n'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change check-web-extension.yml`);
    assert.throws(() => assertWebExtensionGuards(mutated, pairingScript), `the contract must reject "${label}"`);
  }
  const scriptMutations = {
    'pairing scan narrowed': (text) => text.replace('web-extension/src/debug --include=*.ts', 'web-extension/src --include=*.ts'),
    'PairingCode dropped': (text) => text.replace('PairingCode|', ''),
  };
  for (const [label, mutate] of Object.entries(scriptMutations)) {
    const mutated = mutate(pairingScript);
    assert.notEqual(mutated, pairingScript, `mutation "${label}" must change the extension pairing-code script`);
    assert.throws(() => assertWebExtensionGuards(source, mutated), `the contract must reject "${label}"`);
  }
});

function dryRunAliases(script) {
  const start = script.indexOf('./gradlew --dry-run ');
  assert.ok(start >= 0, 'check-root-aliases.sh must run a Gradle dry run');
  // The command may wrap with a trailing backslash; join it before reading the alias arguments.
  const command = script.slice(start).split('\n').map((line) => line.trim().replace(/\\$/, '')).join(' ');
  const args = command.match(/^\.\/gradlew --dry-run ([^>]+) >/);
  assert.ok(args, 'the dry run must name its aliases on the command line');
  return args[1].trim().split(/\s+/).filter((arg) => !arg.startsWith('--'));
}

test('tooling resolves every root alias with --dry-run and the inventory distinguishes dry-run from execution', async () => {
  const tooling = await workflow('check-tooling.yml');
  const script = await readFile(new URL('verify/check-root-aliases.sh', root), 'utf8');
  assert.deepEqual(dryRunAliases(script), ROOT_ANDROID_ALIASES, 'the dry run must name every root alias exactly once');
  const step = stepContaining(workflowJobBlocks(executableYaml(tooling))['unit-tests'], 'sh verify/check-root-aliases.sh');
  assert.equal(stepRunText(step).trim(), 'sh verify/check-root-aliases.sh', 'tooling must run the root alias check');
  assert.match(script, /--self-test/, 'the alias check must expose its self-test mode');
  assert.match(script, /taskThatDoesNotExist/, 'the self-test must alias a task that does not exist');

  // The executed-command inventory still reports one owner per executed alias (Android or protocol),
  // never tooling; aliases that only the root keeps (for example assembleRelease) execute nowhere.
  const sources = {};
  for (const node of CHECK_WORKFLOWS) sources[`check-${node}.yml`] = await workflow(`check-${node}.yml`);
  for (const alias of ROOT_ANDROID_ALIASES) {
    assert.ok(!inventoryOwners(sources, alias).includes('check-tooling.yml'), `${alias} must not be executed by tooling`);
  }
  for (const executed of ['testDebugUnitTest', 'lintDebug', 'connectedDebugAndroidTest', 'protocolCheck']) {
    const owners = inventoryOwners(sources, executed);
    assert.equal(owners.length, 1, `${executed} must still be executed in exactly one check workflow, found ${owners.join(', ') || 'none'}`);
  }

  // A dry run is not an execution: an inline fixture proves the filter itself. Without --dry-run the
  // same command owns the alias, so removing the filter would be detected here.
  const dryRunFixture = 'jobs:\n  a:\n    steps:\n      - run: ./gradlew --dry-run testDebugUnitTest\n';
  assert.deepEqual(inventoryOwners({ 'fixture.yml': dryRunFixture }, 'testDebugUnitTest'), [], 'a --dry-run command must not count as an execution');
  const executedFixture = dryRunFixture.replace(' --dry-run', '');
  assert.notEqual(executedFixture, dryRunFixture, 'the fixture mutation must remove --dry-run');
  assert.deepEqual(inventoryOwners({ 'fixture.yml': executedFixture }, 'testDebugUnitTest'), ['fixture.yml'], 'without --dry-run the same command must own the alias');

  // Drop the --dry-run and the same alias becomes an execution, so the inventory reports two owners.
  const executed = tooling.replace('        run: sh verify/check-root-aliases.sh --self-test\n', '        run: sh verify/check-root-aliases.sh --self-test\n      - run: ./gradlew testDebugUnitTest\n');
  assert.notEqual(executed, tooling, 'the execution mutation must change check-tooling.yml');
  assert.equal(inventoryOwners({ 'check-tooling.yml': executed, 'check-android.yml': sources['check-android.yml'] }, 'testDebugUnitTest').length, 2, 'an executed alias must be distinguished from a dry run');
});

function assertToolingAliasSteps(source) {
  const commands = shellCommands(executableYaml(source)).map((command) => command.trim());
  for (const expected of ['sh verify/check-root-aliases.sh', 'sh verify/check-root-aliases.sh --self-test', 'node --test scripts/check-mac-comparisons.test.mjs']) {
    assert.equal(commands.filter((command) => command === expected).length, 1, `tooling must run "${expected}" exactly once`);
  }
}

function assertHarnessChecks(source, tools) {
  assertStepsCanFail(executableYaml(source), 'check-tooling.yml');
  assert.doesNotMatch(executableYaml(source).replaceAll(JDK_STEPS, ''), /^\s*(?:- )?if:/m, 'tooling must not skip a check');
  const commands = shellCommands(executableYaml(source)).map((command) => command.trim());
  for (const tool of tools) {
    const expected = `node .agents/harness/${tool}/cli.mjs check`;
    assert.equal(commands.filter((command) => command === expected).length, 1, `tooling must run "${expected}" exactly once`);
  }
}

test('tooling checks every installed agent harness tool', async () => {
  const lock = JSON.parse(readFileSync(new URL('../../.agents/harness/lock.json', import.meta.url), 'utf8'));
  const tools = Object.keys(lock.tools);
  assert.ok(tools.length >= 7, 'the lock must list the installed tools');
  const source = await workflow('check-tooling.yml');
  assertHarnessChecks(source, tools);
  assert.throws(() => assertHarnessChecks(source, [...tools, 'later-tool']), /later-tool/, 'a locked tool without a check step must fail');
  for (const tool of tools) {
    const mutated = source.replace(`        run: node .agents/harness/${tool}/cli.mjs check\n`, '');
    assert.notEqual(mutated, source, `removing the ${tool} check must change check-tooling.yml`);
    assert.throws(() => assertHarnessChecks(mutated, tools), `the contract must reject a missing ${tool} check`);
    for (const key of ['if: false', 'continue-on-error: true']) {
      const muted = source.replace(`        run: node .agents/harness/${tool}/cli.mjs check\n`, (line) => `        ${key}\n${line}`);
      assert.notEqual(muted, source, `"${key}" must change check-tooling.yml`);
      assert.throws(() => assertHarnessChecks(muted, tools), `the contract must reject "${key}" on the ${tool} check`);
    }
  }
});

const HOOKED_RULE_TESTS = 'node --test scripts/hooked-rules.test.mjs';

test('tooling runs the behaviour tests of the hook-delivered rules', async () => {
  const check = (source) => {
    const executable = executableYaml(source);
    assertStepsCanFail(executable, 'check-tooling.yml');
    assert.doesNotMatch(executable.replaceAll(JDK_STEPS, ''), /^\s*(?:- )?if:/m, 'tooling must not skip a check');
    const runs = shellCommands(executable).filter((command) => command.trim() === HOOKED_RULE_TESTS);
    assert.equal(runs.length, 1, `tooling must run "${HOOKED_RULE_TESTS}" exactly once`);
  };
  const source = await workflow('check-tooling.yml');
  check(source);
  const line = `        run: ${HOOKED_RULE_TESTS}\n`;
  for (const [label, replacement] of Object.entries({
    'missing step': '',
    'skipped step': `        if: false\n${line}`,
    'ignored failure': `        continue-on-error: true\n${line}`,
  })) {
    const mutated = source.replace(line, replacement);
    assert.notEqual(mutated, source, `mutation "${label}" must change check-tooling.yml`);
    assert.throws(() => check(mutated), `the contract must reject a ${label}`);
  }
});

test('tooling runs the alias check, its self-test and the MAC guard tests', async () => {
  const source = await workflow('check-tooling.yml');
  assertToolingAliasSteps(source);
  for (const expected of ['sh verify/check-root-aliases.sh', 'sh verify/check-root-aliases.sh --self-test', 'node --test scripts/check-mac-comparisons.test.mjs']) {
    const mutated = source.replace(`        run: ${expected}\n`, '');
    assert.notEqual(mutated, source, `removing "${expected}" must change check-tooling.yml`);
    assert.throws(() => assertToolingAliasSteps(mutated), `the contract must reject a missing "${expected}" step`);
  }
});

const EVALUATOR_TESTS = 'python3 -m unittest test_strict_background_finalize test_evaluator_hashes test_m6_phone_clock_adjudication test_scenario_matrix';

test('tooling runs the tests of the recorded feasibility evaluators', async () => {
  const check = (source) => {
    const executable = executableYaml(source);
    assertStepsCanFail(executable, 'check-tooling.yml');
    assert.doesNotMatch(executable.replaceAll(JDK_STEPS, ''), /^\s*(?:- )?if:/m, 'tooling must not skip a check');
    const step = stepContaining(workflowJobBlocks(executable)['unit-tests'], EVALUATOR_TESTS);
    assert.ok(step.includes('        working-directory: native-bridge/feasibility/scripts'), 'the tests import each other from their folder');
    assert.equal(shellCommands(executable).filter((command) => command.trim() === EVALUATOR_TESTS).length, 1, `tooling must run "${EVALUATOR_TESTS}" exactly once`);
  };
  const source = await workflow('check-tooling.yml');
  check(source);
  const mutated = source.replace(`        run: ${EVALUATOR_TESTS}\n`, '');
  assert.notEqual(mutated, source, 'removing the step must change check-tooling.yml');
  assert.throws(() => check(mutated), 'the contract must reject a missing evaluator test step');
});

// The docs node is plain Python against the system interpreter, plus three commands of the agent harness on
// the pinned Node: the instruction-file lint, the rule check and the pointer-block check. It installs no package (no npm, pip, Java or Gradle setup) and
// its commands download nothing. Every `run:` step must start with one of these prefixes or be exactly
// one of the three, so a registry install or a download cannot hide behind a docs check.
const DOCS_RUN_ALLOWLIST = ['python3 docs/checks/', 'python3 -m unittest'];
const DOCS_HARNESS_COMMANDS = [
  'node .agents/harness/instruction-files/cli.mjs lint',
  'node .agents/harness/rule-engine/cli.mjs check',
  'node .agents/harness/rule-engine/cli.mjs pointers --check',
];

function assertDocsCheckWorkflow(source, name = 'check-docs.yml') {
  assert.match(source, /^on:\n  workflow_call:\n/m, `${name} must be reusable`);
  assert.match(source, /commit-sha:[\s\S]*?required:\s*true/, `${name} must require the source commit`);
  assert.doesNotMatch(source, /artifact-name:/, `${name} must not take an artifact name`);
  assert.match(source, /^permissions:\n  contents: read\n/m, `${name} must be read-only at workflow scope`);
  assert.doesNotMatch(source, /^ {4}permissions:/m, `${name} must not override permissions at job scope`);
  assert.match(source, /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7/, `${name} must use the pinned checkout`);
  assert.doesNotMatch(source, /secrets\./, `${name} must not use secrets`);

  const executable = executableYaml(source);
  assertStepsCanFail(executable, name);
  const jobs = workflowJobBlocks(executable);
  assert.deepEqual(Object.keys(jobs).sort(), ['agent-files', 'unit-tests'], `${name} must define the agent-file and unit-test jobs`);
  for (const [job, block] of Object.entries(jobs)) {
    assert.match(block, new RegExp(`^    name: ${escapeRegexp(job)}\\s*$`, 'm'), `${name} must report job ${job} as ${job}`);
    assert.match(block, /^    runs-on: ubuntu-latest\s*$/m, `${name} job ${job} must run on Linux`);
    assert.match(block, /ref: \$\{\{ inputs\.commit-sha \}\}/, `${name} job ${job} must check out the requested commit`);
    assert.doesNotMatch(block, /strategy:/, `${name} job ${job} must be a single plain job`);
    const setups = block.match(/uses: \S*\/setup-\S*/g) ?? [];
    assert.equal(setups.length, job === 'agent-files' ? 1 : 0, `${name} job ${job} must be a single plain job; only agent-files sets up Node`);
  }
  // Allow-list: no dependency install and no download may appear as a docs command.
  const runs = runCommands(executable).map((command) => command.trim());
  for (const run of runs) {
    assert.ok(DOCS_HARNESS_COMMANDS.includes(run) || DOCS_RUN_ALLOWLIST.some((prefix) => run.startsWith(prefix)), `${name} run command "${run}" must start with python3 docs/checks/ or python3 -m unittest, or be an agent harness check`);
  }
  assert.doesNotMatch(source, /^\s*environment:/m, `${name} must not enter any environment`);
  assert.doesNotMatch(executable, /\bgit push\b/, `${name} must not push`);
  assert.equal(runs.length, 7, `${name} must run exactly the offline guard, the agent-file check, the site guard and their tests, and the agent harness checks`);
  const agentFiles = jobs['agent-files'];
  assert.match(agentFiles, /^      - run: python3 docs\/checks\/check_offline\.py --root \.$/m, `${name} must run the offline guard from the repository root`);
  assert.match(agentFiles, /^      - run: python3 docs\/checks\/check_agent_files\.py --root \.$/m, `${name} must run the agent-file check from the repository root`);
  assertPinnedNode(agentFiles, `${name} agent-files`);
  assert.doesNotMatch(executable, /^\s*(?:- )?if:/m, `${name} must not skip a check`);
  for (const command of DOCS_HARNESS_COMMANDS) {
    assert.equal(runs.filter((run) => run === command).length, 1, `${name} must run "${command}" exactly once`);
    assert.ok(agentFiles.includes(`      - run: ${command}\n`), `${name} must run "${command}" in agent-files`);
  }
  const offlineGuard = agentFiles.indexOf('      - run: python3 docs/checks/check_offline.py --root .');
  const agentFileCheck = agentFiles.indexOf('      - run: python3 docs/checks/check_agent_files.py --root .');
  assert.ok(offlineGuard !== -1 && agentFileCheck !== -1, `${name} must define both the offline guard and the agent-file check`);
  assert.ok(offlineGuard < agentFileCheck, `${name} must run the offline guard before the agent-file check`);
  for (const command of DOCS_HARNESS_COMMANDS) {
    assert.ok(offlineGuard < agentFiles.indexOf(`      - run: ${command}`), `${name} must run the offline guard before "${command}"`);
  }
  assert.match(agentFiles, /^      - run: python3 docs\/checks\/check_site\.py --root \.$/m, `${name} must run the documentation site guard from the repository root`);
  assert.match(jobs['unit-tests'], /^      - run: python3 -m unittest discover -s docs\/checks -p 'test_\*\.py' -v$/m, `${name} must run the agent-file check suite`);

  for (const forbidden of [/\bnpm\b/, /\bnpx\b/, /\bpip\b/, /\bcurl\b/, /\bwget\b/, /setup-java/, /setup-gradle/]) {
    assert.doesNotMatch(executable, forbidden, `${name} must install nothing but the pinned Node (found ${forbidden})`);
  }
}

test('docs workflow runs only the offline guard, the agent-file check, the site guard and their tests from the allow-list', async () => {
  const source = await workflow('check-docs.yml');
  assertDocsCheckWorkflow(source);

  const mutations = {
    'npm ci': 'npm ci',
    'npm install': 'npm install',
    npx: 'npx esbuild',
    'pip install': 'pip install requests',
    'python3 -m pip install': 'python3 -m pip install requests',
    curl: 'curl https://example.invalid/install.sh',
    wget: 'wget https://example.invalid/install.sh',
  };
  for (const [label, command] of Object.entries(mutations)) {
    const mutated = `${source}\n      - run: ${command}\n`;
    assert.notEqual(mutated, source, `mutation "${label}" must change check-docs.yml`);
    assert.throws(() => assertDocsCheckWorkflow(mutated), /must start with python3/, `the contract must reject "${label}"`);
  }

  // A forbidden install cannot hide behind an allow-listed prefix, in a chained command or a
  // YAML block scalar: either the command no longer matches the allow-list or the count changes.
  const chained = `${source}\n      - run: python3 docs/checks/check_agent_files.py --root . ; npm ci\n`;
  assert.notEqual(chained, source, 'the chained-install mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(chained), /exactly the offline guard, the agent-file check, the site guard/, 'the contract must reject a chained install');

  const blockScalar = `${source}\n      - run: |\n          python3 docs/checks/check_agent_files.py --root .\n          npm ci\n`;
  assert.notEqual(blockScalar, source, 'the block-scalar mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(blockScalar), /must start with python3/, 'the contract must reject a block-scalar install');

  const renamed = source.replace('python3 docs/checks/check_agent_files.py --root .', 'python3 scripts/check_agent_files.py --root .');
  assert.notEqual(renamed, source, 'the moved-check mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(renamed), /must start with python3/);
  const dropped = source.replace(/^ *- run: python3 -m unittest discover -s docs\/checks -p 'test_\*\.py' -v\n/m, '');
  assert.notEqual(dropped, source, 'the dropped-tests mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(dropped), /exactly the offline guard, the agent-file check, the site guard/);
  const droppedGuard = source.replace(/^ *- run: python3 docs\/checks\/check_site\.py --root \.\n/m, '');
  assert.notEqual(droppedGuard, source, 'the dropped-guard mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(droppedGuard), /exactly the offline guard, the agent-file check, the site guard/);
  const guardArgs = source.replace('python3 docs/checks/check_site.py --root .', 'python3 docs/checks/check_site.py --root docs');
  assert.notEqual(guardArgs, source, 'the guard-arguments mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(guardArgs), /must run the documentation site guard/);
  const droppedOfflineGuard = source.replace(/^ *- run: python3 docs\/checks\/check_offline\.py --root \.\n/m, '');
  assert.notEqual(droppedOfflineGuard, source, 'the dropped-offline-guard mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(droppedOfflineGuard), /exactly the offline guard, the agent-file check, the site guard/);
  const offlineLine = '      - run: python3 docs/checks/check_offline.py --root .\n';
  const agentFileLine = '      - run: python3 docs/checks/check_agent_files.py --root .\n';
  const reorderedGuard = source.replace(offlineLine + agentFileLine, agentFileLine + offlineLine);
  assert.notEqual(reorderedGuard, source, 'the reordered-offline-guard mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(reorderedGuard), /before the agent-file check/);
  const offlineGuardArgs = source.replace('python3 docs/checks/check_offline.py --root .', 'python3 docs/checks/check_offline.py --root docs');
  assert.notEqual(offlineGuardArgs, source, 'the offline-guard-arguments mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(offlineGuardArgs), /offline guard from the repository root/);
  const mutationsOf = (command) => {
    const line = `      - run: ${command}\n`;
    return {
      'ignored failure': [(text) => text.replace(line, `${line}        continue-on-error: true\n`), /must fail when a step fails/],
      'skipped command': [(text) => text.replace(line, `${line}        if: false\n`), /must not skip a check/],
      'dropped command': [(text) => text.replace(line, ''), /exactly the offline guard/],
      'other arguments': [(text) => text.replace(line, `      - run: ${command} --repo docs\n`), /must start with python3/],
      'another Node script': [(text) => text.replace(line, '      - run: node scripts/check-mac-comparisons.mjs\n'), /must start with python3/],
      'command before the offline guard': [(text) => text.replace(line, '').replace(offlineLine, line + offlineLine), /must run the offline guard before/],
    };
  };
  const nodeSetup = PINNED_NODE_STEP;
  const nodeMutations = {
    'unpinned Node setup': [(text) => text.replace(/actions\/setup-node@\S+ # v6/, 'actions/setup-node@v6'), /pinned Node/],
    'another Node version': [(text) => text.replace("node-version: '26.8.1'", "node-version: '24'"), /pinned Node/],
    'Node in the unit-test job': [(text) => `${text}${nodeSetup}`, /only agent-files sets up Node/],
    'Java setup': [(text) => text.replace(nodeSetup, `${nodeSetup}      - uses: actions/setup-java@b6effb05e454b25005698d916606bdc6ffcbf961 # v5\n`), /only agent-files sets up Node/],
  };
  const labelled = [
    ...Object.entries(nodeMutations),
    ...DOCS_HARNESS_COMMANDS.flatMap((command) => Object.entries(mutationsOf(command)).map(([label, mutation]) => [`${label}: ${command}`, mutation])),
  ];
  for (const [label, [mutate, expected]] of labelled) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change check-docs.yml`);
    assert.throws(() => assertDocsCheckWorkflow(mutated), expected, `the contract must reject "${label}"`);
  }
  const environment = source.replace('  agent-files:\n', '  agent-files:\n    environment: docs\n');
  assert.notEqual(environment, source, 'the environment mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(environment), /must not enter any environment/);
  const pushed = source.replace('python3 docs/checks/check_site.py --root .', 'python3 docs/checks/check_site.py --root . ; git push');
  assert.notEqual(pushed, source, 'the git-push mutation must change check-docs.yml');
  assert.throws(() => assertDocsCheckWorkflow(pushed), /must not push/);
});

function assertBuildAndroidArtifacts(source) {
  const jni = source.slice(source.indexOf('- name: Verify APK JNI allow-list'), source.indexOf('- name: Stage release APK, mapping, and checksums'));
  assert.match(jni, /APK="android\/app\/build\/outputs\/apk\/release\/app-release-unsigned\.apk"/, 'build-android must read the relocated release APK');
  const stage = source.slice(source.indexOf('- name: Stage release APK, mapping, and checksums'), source.indexOf('- uses: actions/upload-artifact'));
  assert.match(stage, /cp "android\/app\/build\/outputs\/apk\/release\/\$APK"/, 'build-android must stage the relocated release APK');
  assert.match(stage, /cp android\/app\/build\/outputs\/mapping\/release\/mapping\.txt/, 'build-android must stage the relocated mapping');
  assert.doesNotMatch(source, /(?<!android\/)app\/build\/outputs/, 'build-android must not read the pre-move app/build/outputs paths');
  const version = source.slice(source.indexOf('- name: Assert derived version matches'), source.indexOf('- name: Verify APK JNI allow-list'));
  assert.match(version, /working-directory: android/, 'the Android app task must run from android/');
}

test('build-android reads the relocated APK', async () => {
  const source = await workflow('build-android.yml');
  assertBuildAndroidArtifacts(source);
  const mutations = {
    'pre-move APK': (text) => text.replace('android/app/build/outputs/apk/release/app-release-unsigned.apk', 'app/build/outputs/apk/release/app-release-unsigned.apk'),
    'pre-move mapping': (text) => text.replace('android/app/build/outputs/mapping/release/mapping.txt', 'app/build/outputs/mapping/release/mapping.txt'),
    'pre-move staging': (text) => text.replace('cp "android/app/build/outputs/apk/release/$APK"', 'cp "app/build/outputs/apk/release/$APK"'),
    'app task from the root': (text) => text.replace(/(      - name: Assert derived version matches the version tag\n        if: inputs\.version-tag != ''\n)        working-directory: android\n/, '$1'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = mutate(source);
    assert.notEqual(mutated, source, `mutation "${label}" must change build-android.yml`);
    assert.throws(() => assertBuildAndroidArtifacts(mutated), `the contract must reject "${label}"`);
  }
});

test('every Java setup tries Azul Zulu first and Temurin only when Zulu fails', async () => {
  let pairs = 0;
  for (const name of await workflowFiles()) {
    const source = await workflow(name);
    const found = source.split(JDK_STEPS).length - 1;
    assert.equal((source.match(/uses: actions\/setup-java@/g) ?? []).length, found * 2, `${name} must set up Java only by the Zulu and Temurin pair`);
    pairs += found;
  }
  assert.ok(pairs > 0, 'the workflows must set up Java');
});

// Gate D rows D.sbom, D.licences, D.abi and D.network: CI runs each check and its tests.
test('CI runs the Android licence, release APK and network checks and their tests', async () => {
  const script = await readFile(new URL('verify/verify-supply-chain.sh', root), 'utf8');
  for (const check of ['check-android-licenses.mjs', 'check-network.mjs']) assert.match(script, new RegExp(`^node verify/${check}$`, 'm'));
  assert.match(await readFile(new URL('verify/generate-sboms.sh', root), 'utf8'), /^"\$root\/android\/gradlew" .* :app:releaseSbom$/m);
  const tests = ['android-licenses', 'release-apk', 'network'].map((name) => `verify/test/${name}.test.mjs`);
  const tooling = executedShellCommands(await workflow('check-tooling.yml'));
  assert.ok(tooling.includes(`node --test ${tests.join(' ')}`), 'tooling must run the tests of the checks');
  const apk = 'node verify/check-release-apk.mjs android/app/build/outputs/apk/release/app-release-unsigned.apk';
  for (const name of ['check-android.yml', 'build-android.yml']) {
    const source = await workflow(name);
    assert.ok(executedShellCommands(source).some((run) => run.includes(apk)), `${name} must check the release APK`);
    // `import.meta.main` needs this Node; an older one would run nothing and pass.
    assert.ok(source.indexOf("node-version: '26.8.1'") < source.indexOf(apk) && source.includes("node-version: '26.8.1'"), `${name} must set up Node before the check`);
  }
});

test('a Tauri crate in the lock file of the host or the installer is found', async (t) => {
  const { tauriCrates } = await import(new URL('verify/verify-sboms.mjs', root));
  assert.deepEqual(await tauriCrates(repository), []);
  const copy = mkdtempSync(join(tmpdir(), 'veles-tauri-'));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  for (const [folder, name] of [['host', 'serde'], ['installer', 'tauri-utils']]) {
    mkdirSync(join(copy, 'native-bridge', folder), { recursive: true });
    writeFileSync(join(copy, 'native-bridge', folder, 'Cargo.lock'), `[[package]]\nname = "${name}"\nversion = "1.0.0"\n`);
  }
  assert.deepEqual(await tauriCrates(copy), [`${join('native-bridge', 'installer', 'Cargo.lock')} holds the Tauri crate tauri-utils`]);
});
