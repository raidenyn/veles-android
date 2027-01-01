// The last step of a release package: the finished ZIP must hold exactly the files of the folder
// that was checked, byte by byte. Standard library only.
//
//   node scripts/check-package.mjs <folder>
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const DEFLATED = 8;

/** The end record is the last one of the file, before a comment of at most 65535 bytes. */
function endRecord(zip) {
    const first = Math.max(0, zip.length - 22 - 0xffff);
    for (let at = zip.length - 22; at >= first; at--) {
        if (zip.readUInt32LE(at) === END) return at;
    }
    throw new Error('not a ZIP: no end record');
}

function content(zip, at) {
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    return zip.readUInt16LE(at + 10) === DEFLATED ? inflateRawSync(data) : data;
}

/** The files of the central directory, by name; directory entries are left out. */
function zipFiles(zip) {
    const end = endRecord(zip);
    const files = new Map();
    let at = zip.readUInt32LE(end + 16);
    for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
        if (zip.readUInt32LE(at) !== ENTRY) throw new Error('not a ZIP: damaged directory');
        const length = zip.readUInt16LE(at + 28);
        const name = zip.toString('utf8', at + 46, at + 46 + length);
        if (files.has(name)) throw new Error(`not a ZIP for a release: ${name} is there twice`);
        if (!name.endsWith('/')) files.set(name, content(zip, at));
        at += 46 + length + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    }
    return files;
}

function folderFiles(folder) {
    return readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) =>
            join(entry.parentPath, entry.name)
                .slice(resolve(folder).length + 1)
                .replaceAll('\\', '/'),
        );
}

/** @returns the problems, empty when the ZIP and the folder are the same */
export function compareZip(zip, folder) {
    const packed = zipFiles(zip);
    const checked = new Set(folderFiles(resolve(folder)));
    const problems = [];
    for (const name of [...new Set([...packed.keys(), ...checked])].sort()) {
        if (!checked.has(name)) problems.push(`${name} is only in the package`);
        else if (!packed.has(name)) problems.push(`${name} is not in the package`);
        else if (!packed.get(name).equals(readFileSync(join(folder, name))))
            problems.push(`${name} differs`);
    }
    return problems;
}

function main(folder) {
    const { version } = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
    const output = fileURLToPath(new URL('../../build/web-extension/', import.meta.url));
    const zip = join(output, `veles-extension-${version}.zip`);
    const problems = compareZip(readFileSync(zip), folder);
    for (const problem of problems) console.error(`check-package: ${problem}`);
    if (problems.length > 0) process.exit(1);
    console.log(`check-package: ${zip} holds the checked folder`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        main(resolve(process.argv[2] ?? 'dist'));
    } catch (failure) {
        console.error(`check-package: ${failure.message}`);
        process.exit(1);
    }
}
