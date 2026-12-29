// Tar archives written by hand, as far as verify/lib/tar.mjs reads them.
import { gzipSync } from 'node:zlib';

function header(name, size, type) {
  const block = Buffer.alloc(512);
  block.fill(' ', 148, 156);
  block.write(name.slice(0, 100), 0);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write(type, 156);
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

function entry(name, contents, type = '0') {
  const bytes = Buffer.from(contents);
  const padding = Buffer.alloc((512 - (bytes.length % 512)) % 512);
  return Buffer.concat([header(name, bytes.length, type), bytes, padding]);
}

// A pax record counts its own length.
function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body);
  while (length !== Buffer.byteLength(body) + String(length).length) length = Buffer.byteLength(body) + String(length).length;
  return `${length}${body}`;
}

export const paxRecords = (type, key, value) => entry('pax', paxRecord(key, value), type);
export const paxEntry = (name, contents) => Buffer.concat([entry('pax', paxRecord('path', name), 'x'), entry(name.slice(0, 100), contents)]);
export const gnuEntry = (name, contents) => Buffer.concat([entry('././@LongLink', `${name}\0`, 'L'), entry(name.slice(0, 100), contents)]);
export const tar = (...entries) => Buffer.concat([...entries, Buffer.alloc(1024)]);
export const tarEntry = entry;

// A `.crate` as cargo writes it: a gzipped tar below `<name>-<version>/`.
export const crate = (root, files) => gzipSync(tar(...Object.entries(files).map(([name, text]) => entry(`${root}/${name}`, text))));
