// The regular files of a tar archive by name, as `.crate` and npm archives hold them. Long names come
// from a pax or a GNU header of their own. Links and folders are no files here, so that none of them
// can stand in for the bytes a check reads.
const BLOCK = 512;

const text = (bytes) => bytes.toString('utf8').replace(/\0[\s\S]*$/, '');

// The `path` record of a pax header; a record is `<length> <key>=<value>\n`.
function paxPath(bytes) {
  for (let offset = 0; offset < bytes.length;) {
    const space = bytes.indexOf(' ', offset);
    const length = Number.parseInt(bytes.subarray(offset, space).toString('utf8'), 10);
    if (space < 0 || !(length > 0)) throw new Error('Malformed pax header in a tar archive');
    const [key, ...value] = bytes.subarray(space + 1, offset + length - 1).toString('utf8').split('=');
    if (key === 'path') return value.join('=');
    offset += length;
  }
  return undefined;
}

// The name in the header itself; only the POSIX format keeps a prefix of it in a second field.
function headerName(header) {
  const name = text(header.subarray(0, 100));
  const prefix = header.subarray(257, 263).toString('latin1') === 'ustar\0' ? text(header.subarray(345, 500)) : '';
  return prefix ? `${prefix}/${name}` : name;
}

const LONG_NAME = { x: paxPath, L: text };
const REGULAR = new Set(['0', '\0']);

export function tarFiles(buffer) {
  const files = new Map();
  let longName;
  for (let offset = 0; offset + BLOCK <= buffer.length;) {
    const header = buffer.subarray(offset, offset + BLOCK);
    if (header[0] === 0) break;
    const size = Number.parseInt(text(header.subarray(124, 136)).trim(), 8);
    const start = offset + BLOCK;
    if (!(size >= 0) || start + size > buffer.length) throw new Error('Malformed tar archive');
    const contents = buffer.subarray(start, start + size);
    const type = String.fromCharCode(header[156]);
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
    if (LONG_NAME[type]) {
      longName = LONG_NAME[type](contents);
      continue;
    }
    if (REGULAR.has(type)) files.set(longName ?? headerName(header), contents);
    longName = undefined;
  }
  return files;
}
