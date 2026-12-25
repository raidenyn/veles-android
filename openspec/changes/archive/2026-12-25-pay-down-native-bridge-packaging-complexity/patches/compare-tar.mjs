// Compares the tar code of a base commit with the working tree on random input.
// Run from the repository root: node <this file> <base commit> [cases]
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [base, count = '20000'] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'veles-tar-compare-'));
const atBase = (path) => execFileSync('git', ['show', `${base}:${path}`], { encoding: 'utf8' });
const inTree = (path) => readFileSync(path, 'utf8');

async function load(label, source, names) {
    // Keep only the node: imports and the function declarations: no main() call, no other import.
    const imports = source.match(/^import [^;]*? from 'node:[^']+';$/gms) ?? [];
    const functions = source.match(/^(?:export )?function [\s\S]*?^}$/gm) ?? [];
    const body = functions.map((f) => f.replace(/^export /, ''));
    const file = join(dir, `${label}.mjs`);
    writeFileSync(file, [...imports, ...body, `export { ${names} };`].join('\n'));
    return import(pathToFileURL(file).href);
}

const PACKAGE = 'native-bridge/scripts/package.mjs';
const READER = 'native-bridge/test/archive-reader.ts';
const writers = [
    await load('writer-base', atBase(PACKAGE), 'createTar'),
    await load('writer-tree', inTree(PACKAGE), 'createTar'),
];
const readers = [
    await load('reader-base', stripTypeScriptTypes(atBase(READER)), 'readTar'),
    await load('reader-tree', stripTypeScriptTypes(inTree(READER)), 'readTar'),
];

// Seeded generator: a failure repeats.
let state = 224;
function random(limit) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
}
const pick = (items) => items[random(items.length)];
const text = (length) => Array.from({ length }, () => pick(['a', 'b', '.', ' ', 'é', '€', '😀'])).join('');
const path = () => Array.from({ length: 1 + random(6) }, () => text(1 + random(pick([8, 40, 110])))).join('/');

const files = [0, 1, 511, 512, 513, 1500].map((size) => {
    const abs = join(dir, `file-${size}`);
    writeFileSync(abs, Buffer.alloc(size, 0x61));
    chmodSync(abs, 0o644);
    return abs;
});
const links = [1, 60, 99, 100, 101, 140].map((size) => {
    const abs = join(dir, `link-${size}`);
    symlinkSync('t'.repeat(size), abs);
    return abs;
});
files.push(join(dir, 'missing'));
links.push(join(dir, 'missing'));

function entry() {
    const mode = pick([0o644, 0o600, 0o755, 0o100, 0o010, 0o777]);
    const kind = pick(['dir', 'symlink', 'file', 'file', 'content']);
    if (kind === 'content') return { kind: 'file', rel: path(), abs: null, content: text(random(900)), mode };
    const abs = pick(kind === 'symlink' ? links : files);
    return { kind, rel: path(), abs, mode };
}

function outcome(run) {
    try {
        return { value: run() };
    } catch (error) {
        return { error: `${error.name}: ${error.message}` };
    }
}
const key = ({ value, error }) => error ?? (Buffer.isBuffer(value) ? value.toString('hex') : JSON.stringify(value));

function same(what, runs, tally) {
    const [a, b] = runs.map(outcome);
    if (key(a) !== key(b)) throw new Error(`${what} differs: ${key(a).slice(0, 300)} / ${key(b).slice(0, 300)}`);
    tally[a.error === undefined ? 'ok' : 'refused']++;
    return a.value;
}

function damage(tar) {
    const copy = Buffer.from(tar);
    for (let i = random(6); i > 0; i--) {
        const header = 512 * random(copy.length / 512);
        copy[header + random(512)] = random(256);
        // Typeflags, 'L' included, and the first byte of the magic and the prefix.
        copy[header + pick([156, 257, 345])] = pick([0, 0x30, 0x32, 0x35, 0x4c, 0x75]);
    }
    return copy.subarray(0, copy.length - random(700));
}

const written = { ok: 0, refused: 0 };
const read = { ok: 0, refused: 0 };
try {
    for (let i = 0; i < Number(count); i++) {
        const entries = Array.from({ length: random(5) }, entry);
        const tar = same('createTar', writers.map((w) => () => w.createTar(entries)), written);
        if (tar === undefined) continue;
        for (const input of [tar, damage(tar)]) same('readTar', readers.map((r) => () => r.readTar(input)), read);
    }
    console.log(`equal: createTar ${JSON.stringify(written)}, readTar ${JSON.stringify(read)}`);
} finally {
    rmSync(dir, { recursive: true, force: true });
}
