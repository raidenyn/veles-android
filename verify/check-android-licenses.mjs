// Judges the CycloneDX list of the Android app (`:app:releaseSbom`): every component has an allowed
// licence (licenses.toml), and every library that the app declares for a release is in the list. A POM
// names a licence in free text, so each name, and each component that names none, is a reviewed entry
// of verify/android-license-policy.json.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { error, mismatch } from './lib/checksum-manifest.mjs';

export async function allowedLicences(root) {
  const list = /^allow = \[([^\]]*)\]/m.exec(await readFile(join(root, 'licenses.toml'), 'utf8'))?.[1];
  if (!list) throw error('licenses.toml has no allow list');
  return new Set([...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
}

// The SPDX names that a component declares, and one line for each name that nobody reviewed.
function declaredLicences(component, policy) {
  const ids = [];
  const problems = [];
  for (const { license } of component.licenses ?? []) {
    const id = policy.names[license?.name];
    if (id) ids.push(id);
    else problems.push(`${component.purl}: unknown licence name "${license?.name}"`);
  }
  if (ids.length === 0 && problems.length === 0) problems.push(`${component.purl}: no licence is declared`);
  return { ids, problems };
}

// Every declared licence must be allowed: a POM does not say whether two names are a choice.
function componentProblems(component, policy, allowed) {
  const exception = policy.exceptions.find((entry) => entry.purl === component.purl);
  const { ids, problems } = exception ? { ids: [exception.license], problems: [] } : declaredLicences(component, policy);
  return [...problems, ...ids.filter((id) => !allowed.has(id)).map((id) => `${component.purl}: ${id} is not allowed by licenses.toml`)];
}

function exceptionProblems(entry, purls) {
  if (!entry.reason?.trim()) return [`exception ${entry.purl}: a reason is required`];
  return purls.has(entry.purl) ? [] : [`exception ${entry.purl}: the component is not in the list`];
}

export function licenceProblems(bom, policy, allowed) {
  const purls = new Set(bom.components.map((component) => component.purl));
  return [
    ...bom.components.flatMap((component) => componentProblems(component, policy, allowed)),
    ...policy.exceptions.flatMap((entry) => exceptionProblems(entry, purls)),
  ];
}

// A declaration that adds to the release app in a form that this check cannot compare with the list,
// such as a local JAR or a project.
function unreadDeclarations(build) {
  const release = /(?<=(?:^|[{;])[ \t]*)(?:add\(\s*)?"?(?:(?:release)?(?:[Ii]mplementation|[Aa]pi|[Rr]untimeOnly)|coreLibraryDesugaring)\b.*$/gm;
  return (build.match(release) ?? []).map((line) => line.trim())
    .filter((line) => !/^implementation\((?:libs\.[\w.]+|composeBom)\)$/.test(line));
}

// `group:artifact` of every `implementation(libs.…)` of the app.
async function declaredModules(root) {
  const catalog = await readFile(join(root, 'android', 'gradle', 'libs.versions.toml'), 'utf8');
  const modules = new Map();
  for (const [, alias, table, short] of catalog.matchAll(/^([\w-]+) = (?:\{ module = "([^"]+)"|"([^":]+:[^":]+):)/gm)) {
    modules.set(alias.replaceAll('-', '.'), table ?? short);
  }
  const build = await readFile(join(root, 'android', 'app', 'build.gradle.kts'), 'utf8');
  const unread = unreadDeclarations(build);
  if (unread.length > 0) throw mismatch(`dependency declarations that the check cannot read: ${unread.join('; ')}`);
  return [...build.matchAll(/^\s+implementation\(libs\.([\w.]+)\)/gm)].map(([, alias]) => {
    if (!modules.has(alias)) throw mismatch(`libs.${alias} is not a library of libs.versions.toml`);
    return modules.get(alias);
  });
}

export async function directDependencyProblems(root, bom) {
  const listed = new Set(bom.components.map((component) => component.purl.slice('pkg:maven/'.length, component.purl.lastIndexOf('@')).replace('/', ':')));
  return (await declaredModules(root)).filter((module) => !listed.has(module)).map((module) => `${module} is declared but not in the list`);
}

async function main() {
  const root = process.cwd();
  const bom = JSON.parse(await readFile(join(root, 'build', 'sbom', 'android.cdx.json'), 'utf8'));
  const policy = JSON.parse(await readFile(join(root, 'verify', 'android-license-policy.json'), 'utf8'));
  const problems = [
    ...licenceProblems(bom, policy, await allowedLicences(root)),
    ...await directDependencyProblems(root, bom),
  ];
  if (problems.length > 0) throw mismatch(`Android licence policy rejected:\n${problems.join('\n')}`);
  const reports = join(root, 'build', 'verification', 'supply-chain');
  await mkdir(reports, { recursive: true });
  const lines = bom.components.map((component) => `${component.purl}: ${(component.licenses ?? []).map(({ license }) => license.name).join(' AND ') || 'exception'}`);
  await writeFile(join(reports, 'android-licenses.txt'), `${lines.sort().join('\n')}\n`);
}

if (import.meta.main) main().catch((caught) => { console.error(caught.message); process.exitCode = caught.exitCode ?? 2; });
