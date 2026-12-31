// Reads the native libraries of an APK: the zip central directory, and of each ELF file the names of
// its sections and of the symbols that it exports.
import { inflateRawSync } from 'node:zlib';

import { mismatch } from './checksum-manifest.mjs';

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const STORED = 0;
const DEFLATED = 8;

function entryData(apk, offset, method, size) {
  const start = offset + 30 + apk.readUInt16LE(offset + 26) + apk.readUInt16LE(offset + 28);
  const data = apk.subarray(start, start + size);
  if (method === STORED) return data;
  if (method === DEFLATED) return inflateRawSync(data);
  throw mismatch(`unsupported zip compression ${method}`);
}

/** `[name, bytes]` of every entry under `lib/`. */
export function nativeEntries(apk) {
  const end = apk.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || apk.readUInt32LE(end) !== END_OF_DIRECTORY) throw mismatch('not a zip file');
  const entries = [];
  let at = apk.readUInt32LE(end + 16);
  for (let index = 0; index < apk.readUInt16LE(end + 10); index += 1) {
    if (apk.readUInt32LE(at) !== DIRECTORY_ENTRY) throw mismatch('damaged zip directory');
    const nameLength = apk.readUInt16LE(at + 28);
    const name = apk.toString('utf8', at + 46, at + 46 + nameLength);
    if (name.startsWith('lib/') && !name.endsWith('/')) {
      entries.push([name, entryData(apk, apk.readUInt32LE(at + 42), apk.readUInt16LE(at + 10), apk.readUInt32LE(at + 20))]);
    }
    at += 46 + nameLength + apk.readUInt16LE(at + 30) + apk.readUInt16LE(at + 32);
  }
  return entries;
}

function text(bytes, at) {
  return bytes.toString('utf8', at, bytes.indexOf(0, at));
}

// Field offsets of the 32-bit and 64-bit formats, both little-endian.
const LAYOUT = {
  1: { shoff: 0x20, shentsize: 0x2e, word: 4, offset: 16, size: 20, link: 24, symbol: 16, info: 12, shndx: 14 },
  2: { shoff: 0x28, shentsize: 0x3a, word: 8, offset: 24, size: 32, link: 40, symbol: 24, info: 4, shndx: 6 },
};

function sectionTable(elf, layout) {
  const word = (at) => layout.word === 8 ? Number(elf.readBigUInt64LE(at)) : elf.readUInt32LE(at);
  const start = word(layout.shoff);
  const size = elf.readUInt16LE(layout.shentsize);
  const sections = Array.from({ length: elf.readUInt16LE(layout.shentsize + 2) }, (_, index) => {
    const at = start + index * size;
    return { nameAt: elf.readUInt32LE(at), offset: word(at + layout.offset), size: word(at + layout.size), link: elf.readUInt32LE(at + layout.link) };
  });
  const names = sections[elf.readUInt16LE(layout.shentsize + 4)];
  return sections.map((section) => ({ ...section, name: names ? text(elf, names.offset + section.nameAt) : '' }));
}

// A defined symbol with global or weak binding.
function exported(elf, layout, at) {
  const binding = elf[at + layout.info] >> 4;
  return (binding === 1 || binding === 2) && elf.readUInt16LE(at + layout.shndx) !== 0;
}

/** The class, machine, section names and exported symbols of one library. */
export function readElf(elf) {
  const layout = elf.toString('latin1', 0, 4) === '\x7fELF' && elf[5] === 1 ? LAYOUT[elf[4]] : undefined;
  if (!layout) throw mismatch('not a little-endian ELF file');
  const sections = sectionTable(elf, layout);
  const symbols = sections.find((section) => section.name === '.dynsym');
  if (!symbols) throw mismatch('no dynamic symbol table that can be read');
  const strings = sections[symbols.link];
  const exports = [];
  for (let at = symbols.offset; at < symbols.offset + symbols.size; at += layout.symbol) {
    if (exported(elf, layout, at)) exports.push(text(elf, strings.offset + elf.readUInt32LE(at)));
  }
  return { bits: elf[4] * 32, machine: elf.readUInt16LE(0x12), sections: sections.map((section) => section.name), exports };
}
