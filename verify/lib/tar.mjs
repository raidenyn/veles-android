// The regular files of a tar archive by name, as `.crate` and npm archives hold them. Long names come
// from a pax or a GNU header of their own. Links and folders are no files here, so that none of them
// can stand in for the bytes a check reads. A check is only worth as much as this reading is the same
// as that of the tool that unpacks the archive, so whatever two readers could take differently is
// refused.
import { crc32, inflateRawSync } from 'node:zlib';

const BLOCK = 512;
// An unpacked crate or npm package is far below this.
const LARGEST = 1 << 29;

const refused = (what) => new Error(`Refused tar archive: ${what}`);
const text = (bytes) => bytes.toString('utf8').replace(/\0[\s\S]*$/, '');

// The records of a pax header; a record is `<length> <key>=<value>\n`.
function paxRecords(bytes) {
  const records = new Map();
  for (let offset = 0; offset < bytes.length;) {
    const space = bytes.indexOf(' ', offset);
    const digits = bytes.subarray(offset, space).toString('latin1');
    const end = offset + Number(digits);
    if (space < 0 || !/^\d+$/.test(digits) || !(end > space + 1) || end > bytes.length || bytes[end - 1] !== 10) throw refused('malformed pax header');
    const record = bytes.subarray(space + 1, end - 1).toString('utf8');
    // The tar crate splits the records at line breaks, not at their lengths.
    if (record.includes('\n')) throw refused('line break inside a pax record');
    const [key, ...value] = record.split('=');
    if (records.has(key)) throw refused(`pax record ${key} twice`);
    records.set(key, value.join('='));
    offset = end;
  }
  return records;
}

// A record that changes how the bytes of an entry are read is taken by some readers only.
function sizelessRecords(bytes) {
  const records = paxRecords(bytes);
  const size = [...records.keys()].find((key) => key === 'size' || key.startsWith('GNU.sparse'));
  if (size) throw refused(`pax ${size} record`);
  return records;
}

// A global header may describe the archive, never the name of an entry.
function checkGlobal(bytes) {
  const records = sizelessRecords(bytes);
  if (records.has('path') || records.has('linkpath')) throw refused('global pax name');
}

// The magic and version fields of a header: POSIX, GNU, or the old format without them.
const POSIX = 'ustar\x0000';
const MAGIC = new Set([POSIX, 'ustar  \0', '\0'.repeat(8)]);

// The name in the header itself; only the POSIX format keeps a prefix of it in a second field.
function headerName(header) {
  const magic = header.subarray(257, 265).toString('latin1');
  if (!MAGIC.has(magic)) throw refused(`header magic ${JSON.stringify(magic)}`);
  const name = text(header.subarray(0, 100));
  const prefix = magic === POSIX ? text(header.subarray(345, 500)) : '';
  return prefix ? `${prefix}/${name}` : name;
}

function octal(field, what) {
  const digits = field.toString('latin1').match(/^ *([0-7]+)[ \0]*$/);
  if (!digits) throw refused(`unreadable ${what}`);
  return Number.parseInt(digits[1], 8);
}

function checkChecksum(header) {
  const sum = header.reduce((total, byte, at) => total + (at >= 148 && at < 156 ? 32 : byte), 0);
  if (sum !== octal(header.subarray(148, 156), 'header checksum')) throw refused('wrong header checksum');
}

// The entry at `offset`; undefined at the all-zero block that ends an archive.
function entryAt(buffer, offset) {
  if (offset + BLOCK > buffer.length) throw refused('no end block');
  const header = buffer.subarray(offset, offset + BLOCK);
  if (header.every((byte) => byte === 0)) return undefined;
  checkChecksum(header);
  const size = octal(header.subarray(124, 136), 'size');
  const start = offset + BLOCK;
  if (start + size > buffer.length) throw refused('cut entry');
  return { header, type: String.fromCharCode(header[156]), contents: buffer.subarray(start, start + size), next: start + Math.ceil(size / BLOCK) * BLOCK };
}

const LONG_NAME = { x: (bytes) => sizelessRecords(bytes).get('path'), L: text };
const REGULAR = new Set(['0', '\0']);
const FOLDER = '5';
// Folders, and hard and symbolic links: they are part of real packages.
const PASSED_OVER = new Set([FOLDER, '1', '2']);

// Printable ASCII without `\` and `:`, which Windows reads as more than a letter of a name.
const PLAIN = /^(?:(?![\\:])[ -~])+$/;
// An empty part, or one ending in a dot or a space, which Windows drops; `.` and `..` end in a dot.
const unclear = (part) => part === '' || part.endsWith('.') || part.endsWith(' ');

// Windows and macOS do not tell names apart by case.
function checkName(name, type, seen) {
  const path = type === FOLDER ? name.replace(/\/$/, '') : name;
  if (!PLAIN.test(path) || path.split('/').some(unclear)) throw refused(`name ${JSON.stringify(name)}`);
  const folded = path.toLowerCase();
  if (seen.has(folded)) throw refused(`${JSON.stringify(name)} twice`);
  seen.add(folded);
}

// Take one entry into the reading: a long name waits in `state` for the entry it belongs to.
function takeEntry({ header, type, contents }, state) {
  if (type === 'g') return checkGlobal(contents);
  if (LONG_NAME[type]) {
    if (state.longName !== undefined) throw refused('two long names for one entry');
    state.longName = LONG_NAME[type](contents);
    return undefined;
  }
  if (!REGULAR.has(type) && !PASSED_OVER.has(type)) throw refused(`entry type ${JSON.stringify(type)}`);
  const name = state.longName ?? headerName(header);
  state.longName = undefined;
  checkName(name, type, state.seen);
  if (REGULAR.has(type)) state.files.set(name, contents);
  return undefined;
}

export function tarFiles(buffer) {
  const state = { files: new Map(), seen: new Set(), longName: undefined };
  let offset = 0;
  for (let entry = entryAt(buffer, offset); entry; entry = entryAt(buffer, offset)) {
    takeEntry(entry, state);
    offset = entry.next;
  }
  if (state.longName !== undefined) throw refused('long name without an entry');
  return state.files;
}

// The position after a NUL-terminated field of a gzip header.
function afterText(bytes, from) {
  const end = bytes.indexOf(0, from);
  if (end < 0) throw new Error('Cut gzip header');
  return end + 1;
}

// Where the compressed data of a gzip member starts.
function dataStart(bytes) {
  if (bytes.length < 18 || bytes.readUInt16BE(0) !== 0x1f8b || bytes[2] !== 8) throw new Error('Not a gzip archive');
  const flags = bytes[3];
  let at = 10;
  if (flags & 4) at += 2 + bytes.readUInt16LE(at);
  if (flags & 8) at = afterText(bytes, at);
  if (flags & 16) at = afterText(bytes, at);
  return flags & 2 ? at + 2 : at;
}

// The contents of a gzip archive of one member. Readers differ about what follows the first one, so
// nothing may.
export function gunzipOne(bytes, maxOutputLength = LARGEST) {
  const rest = bytes.subarray(dataStart(bytes));
  const { buffer, engine } = inflateRawSync(rest, { info: true, maxOutputLength });
  const trailer = rest.subarray(engine.bytesWritten);
  if (trailer.length !== 8) throw new Error('Data after the first gzip member, or a cut one');
  if (trailer.readUInt32LE(0) !== crc32(buffer) || trailer.readUInt32LE(4) !== buffer.length % 2 ** 32) throw new Error('Wrong gzip checksum');
  return buffer;
}
