// D.abi: each way in which the native libraries of a release APK can be wrong.
import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';

import { ABIS, apkProblems } from '../check-release-apk.mjs';

const ENTRY = 'Java_me_nagaev_veles_crypto_VelesCrypto_';
const CORE = [`${ENTRY}pairingCommand`, `${ENTRY}reverseBytes`];

function strings(names) {
  const offsets = [];
  let table = '\0';
  for (const name of names) {
    offsets.push(table.length);
    table += `${name}\0`;
  }
  return { offsets, bytes: Buffer.from(table, 'latin1') };
}

// A shared library with a dynamic symbol table of `exports` and the further, empty `sections`.
function elf({ wide = true, exports = CORE, sections = [], machine = wide ? 62 : 40 } = {}) {
  const [header, entry, symbol] = wide ? [64, 64, 24] : [52, 40, 16];
  const dynstr = strings(exports);
  const symbols = Buffer.alloc(symbol * (exports.length + 1));
  exports.forEach((_, index) => {
    const at = symbol * (index + 1);
    symbols.writeUInt32LE(dynstr.offsets[index], at);
    symbols[at + (wide ? 4 : 12)] = 0x12;
    symbols.writeUInt16LE(1, at + (wide ? 6 : 14));
  });
  const names = ['.dynsym', '.dynstr', '.shstrtab', ...sections];
  const shstrtab = strings(names);
  const bodies = [symbols, dynstr.bytes, shstrtab.bytes, ...sections.map(() => Buffer.alloc(0))];
  let offset = header;
  const offsets = bodies.map((body) => {
    offset += body.length;
    return offset - body.length;
  });
  const table = Buffer.alloc(entry * (names.length + 1));
  const word = (buffer, value, at) => wide ? buffer.writeBigUInt64LE(BigInt(value), at) : buffer.writeUInt32LE(value, at);
  names.forEach((_, index) => {
    const at = entry * (index + 1);
    table.writeUInt32LE(shstrtab.offsets[index], at);
    word(table, offsets[index], at + (wide ? 24 : 16));
    word(table, bodies[index].length, at + (wide ? 32 : 20));
    if (index === 0) table.writeUInt32LE(2, at + (wide ? 40 : 24));
  });
  const head = Buffer.alloc(header);
  head.write('\x7fELF', 'latin1');
  head[4] = wide ? 2 : 1;
  head[5] = 1;
  head.writeUInt16LE(machine, 0x12);
  word(head, offset, wide ? 0x28 : 0x20);
  head.writeUInt16LE(entry, wide ? 0x3a : 0x2e);
  head.writeUInt16LE(names.length + 1, wide ? 0x3c : 0x30);
  head.writeUInt16LE(3, wide ? 0x3e : 0x32);
  return Buffer.concat([head, ...bodies, table]);
}

function zip(files, deflate = false) {
  const locals = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflate ? deflateRawSync(content) : content;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(deflate ? 8 : 0, 10);
    record.writeUInt32LE(data.length, 20);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    directory.push(record, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const good = () => Object.fromEntries(ABIS.map((abi) => [`lib/${abi}/libveles_crypto.so`, elf({ wide: abi !== 'armeabi-v7a', ...(abi === 'arm64-v8a' ? { machine: 183 } : {}) })]));
const problemsWith = (change) => apkProblems(zip({ ...good(), ...change }));
const PATH = 'lib/x86_64/libveles_crypto.so';

test('stripped libraries of the three ABIs pass, stored or deflated', () => {
  assert.deepEqual(apkProblems(zip(good())), []);
  assert.deepEqual(apkProblems(zip(good(), true)), []);
});

test('another ABI and a library that one ABI lacks are found', () => {
  assert.deepEqual(problemsWith({ 'lib/x86/libveles_crypto.so': elf() }), ['lib/x86/libveles_crypto.so: ABI is not supported']);
  assert.deepEqual(problemsWith({ 'lib/x86_64/libother.so': elf({ exports: [] }) }),
    ['lib/arm64-v8a/libother.so: missing', 'lib/armeabi-v7a/libother.so: missing']);
  const files = good();
  delete files[PATH];
  assert.deepEqual(apkProblems(zip(files)), [`${PATH}: missing`]);
  assert.equal(apkProblems(zip({})).length, 3);
});

test('a symbol table or a debug section is found, in both ELF classes', () => {
  for (const [path, wide] of [[PATH, true], ['lib/armeabi-v7a/libveles_crypto.so', false]]) {
    for (const section of ['.symtab', '.debug_info', '.zdebug_line']) {
      assert.deepEqual(problemsWith({ [path]: elf({ wide, sections: [section] }) }), [`${path}: holds the section ${section}`]);
    }
  }
});

test('a debug entry, an unexpected entry and a lost entry are found', () => {
  const conformance = 'Java_me_nagaev_veles_crypto_VelesCryptoConformance_pairingCommand';
  assert.deepEqual(problemsWith({ [PATH]: elf({ exports: [...CORE, conformance] }) }), [`${PATH}: exports the debug entry ${conformance}`]);
  assert.deepEqual(problemsWith({ [PATH]: elf({ exports: [...CORE, `${ENTRY}debugReset`] }) }), [`${PATH}: exports the unexpected entry ${ENTRY}debugReset`]);
  assert.deepEqual(problemsWith({ [PATH]: elf({ exports: [CORE[0]] }) }), [`${PATH}: does not export ${CORE[1]}`]);
});

test('a library that cannot be read fails instead of passing', () => {
  assert.deepEqual(problemsWith({ [PATH]: Buffer.from('not a library') }), [`${PATH}: not a little-endian ELF file`]);
  assert.throws(() => apkProblems(Buffer.from('not an apk')), /not a zip file/);
});

test('a library of another architecture under an ABI folder is found', () => {
  const problems = apkProblems(zip(Object.fromEntries(ABIS.map((abi) => [`lib/${abi}/libveles_crypto.so`, elf({ wide: abi !== 'armeabi-v7a', machine: 62 })]))));
  assert.deepEqual(problems, [
    'lib/arm64-v8a/libveles_crypto.so: is built for another architecture (64-bit, machine 62)',
    'lib/armeabi-v7a/libveles_crypto.so: is built for another architecture (32-bit, machine 62)',
  ]);
});
