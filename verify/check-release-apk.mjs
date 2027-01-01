// The native libraries of the release APK: only the three supported ABIs, every library in all three,
// no symbol table or debug section, and no exported entry of the debug-only controls (the conformance
// build of the Rust core). Usage: node verify/check-release-apk.mjs <apk>
import { readFile } from 'node:fs/promises';

import { nativeEntries, readElf } from './lib/apk-native.mjs';
import { error, mismatch } from './lib/checksum-manifest.mjs';

export const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64'];
// The word size and `e_machine` that a library under each folder must have.
const MACHINES = { 'arm64-v8a': [64, 183], 'armeabi-v7a': [32, 40], x86_64: [64, 62] };
const CORE = 'libveles_crypto.so';
// The entries that the release core exports to Java, and no other.
const CORE_ENTRIES = ['pairingCommand', 'reverseBytes'].map((name) => `Java_me_nagaev_veles_crypto_VelesCrypto_${name}`);

function setProblems(names) {
  const paths = new Set(names);
  const libraries = new Set([CORE, ...names.map((name) => name.split('/')[2])]);
  return [
    ...names.filter((name) => !ABIS.includes(name.split('/')[1])).map((name) => `${name}: ABI is not supported`),
    ...[...libraries].flatMap((library) => ABIS.filter((abi) => !paths.has(`lib/${abi}/${library}`)).map((abi) => `lib/${abi}/${library}: missing`)),
  ];
}

const isDebugSection = (name) => name === '.symtab' || /^\.z?debug/.test(name);

function entryProblems(name, exports) {
  const found = exports.filter((symbol) => /conformance/i.test(symbol)).map((symbol) => `${name}: exports the debug entry ${symbol}`);
  if (!name.endsWith(`/${CORE}`)) return found;
  const entries = exports.filter((symbol) => symbol.startsWith('Java_'));
  return [
    ...found,
    ...entries.filter((symbol) => !CORE_ENTRIES.includes(symbol) && !/conformance/i.test(symbol)).map((symbol) => `${name}: exports the unexpected entry ${symbol}`),
    ...CORE_ENTRIES.filter((symbol) => !entries.includes(symbol)).map((symbol) => `${name}: does not export ${symbol}`),
  ];
}

function machineProblems(name, bits, machine) {
  const expected = MACHINES[name.split('/')[1]];
  if (!expected || (expected[0] === bits && expected[1] === machine)) return [];
  return [`${name}: is built for another architecture (${bits}-bit, machine ${machine})`];
}

function libraryProblems(name, bytes) {
  try {
    const { bits, machine, sections, exports } = readElf(bytes);
    return [...machineProblems(name, bits, machine), ...sections.filter(isDebugSection).map((section) => `${name}: holds the section ${section}`), ...entryProblems(name, exports)];
  } catch (caught) {
    return [`${name}: ${caught.message}`];
  }
}

export function apkProblems(apk) {
  const entries = nativeEntries(apk);
  return [...setProblems(entries.map(([name]) => name)), ...entries.flatMap(([name, bytes]) => libraryProblems(name, bytes))];
}

async function main() {
  const path = process.argv[2];
  if (!path) throw error('usage: node verify/check-release-apk.mjs <apk>');
  const apk = await readFile(path).catch((caught) => { throw error(`cannot read ${path}: ${caught.code}`); });
  const problems = apkProblems(apk);
  if (problems.length > 0) throw mismatch(`release APK rejected:\n${problems.join('\n')}`);
  console.log(`${path}: ${nativeEntries(apk).length} native libraries match`);
}

if (import.meta.main) main().catch((caught) => { console.error(caught.message); process.exitCode = caught.exitCode ?? 2; });
