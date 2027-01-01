// The pairing benchmark of the browser: 100 pairings on the packaged WASM core in Chrome, after a
// warm-up of 10, written as a record for docs/checks/pairing_benchmark.py. It is run by hand on
// the computers that are judged; it is part of no test suite.
//
//   node scripts/benchmark-pairing.mjs --output <file> [--chrome <path> | --cdp <url>]
//                                      [--device <name>]
//
// The page and the core are built here and given to the browser by request interception, so that
// one way works for a launched Chrome and for one behind a debugging port; nothing listens.
/* global navigator */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { build } from 'vite';

import { wasmDigest } from './benchmark-wasm.mjs';

const root = resolve(import.meta.dirname, '..');
const ORIGIN = 'https://veles-benchmark.invalid';
const COUNTS = { warmup: 10, pairings: 100 };
const TYPES = { js: 'text/javascript', wasm: 'application/wasm' };

const { values } = parseArgs({
    options: {
        output: { type: 'string' },
        chrome: { type: 'string' },
        cdp: { type: 'string' },
        device: { type: 'string' },
    },
});

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** The commit that the measured build comes from; a changed tree has none. */
function commit() {
    if (git('status', '--porcelain') !== '') {
        throw new Error('the tree has changes: commit them, so that the record names the code');
    }
    return git('rev-parse', 'HEAD');
}

async function buildPage(folder) {
    await build({
        configFile: false,
        logLevel: 'error',
        root,
        build: {
            outDir: folder,
            minify: false,
            modulePreload: false,
            rollupOptions: {
                preserveEntrySignatures: 'strict',
                input: { benchmark: join(root, 'test/benchmark/page.ts') },
                output: { entryFileNames: '[name].js', assetFileNames: 'assets/[name][extname]' },
            },
        },
    });
}

/** Isolation headers give `performance.now()` its full resolution. */
async function serve(route, folder) {
    const path = new URL(route.request().url()).pathname;
    const headers = {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
    };
    if (path === '/') {
        return route.fulfill({ contentType: 'text/html', headers, body: '<!doctype html>' });
    }
    return route.fulfill({
        contentType: TYPES[path.split('.').pop()],
        headers,
        body: await readFile(join(folder, path)),
    });
}

async function measureIn(browser, folder) {
    const context = await browser.newContext();
    try {
        await context.route(`${ORIGIN}/**`, (route) => serve(route, folder));
        const page = await context.newPage();
        await page.goto(`${ORIGIN}/`);
        const system = await page.evaluate(async () => {
            const data = await navigator.userAgentData.getHighEntropyValues([
                'platformVersion',
                'architecture',
            ]);
            return { ...data, threads: navigator.hardwareConcurrency };
        });
        const times = await page.evaluate(
            async ([url, counts]) => (await import(url)).run(counts),
            [`${ORIGIN}/benchmark.js`, COUNTS],
        );
        return { system, times };
    } finally {
        await context.close();
    }
}

function open() {
    if (values.cdp) return chromium.connectOverCDP(values.cdp);
    return chromium.launch({
        channel: 'chromium',
        executablePath: values.chrome ?? process.env.VELES_TEST_CHROMIUM,
        headless: true,
    });
}

if (!values.output || (values.chrome && values.cdp)) {
    throw new Error('usage: --output <file> [--chrome <path> | --cdp <url>] [--device <name>]');
}
const measured = commit();
const folder = await mkdtemp(join(tmpdir(), 'veles-benchmark-'));
try {
    await buildPage(folder);
    const browser = await open();
    try {
        const { system, times } = await measureIn(browser, folder);
        const record = {
            schema: 1,
            device:
                values.device ??
                `${system.platform} ${system.architecture} with ${system.threads} threads`,
            system: `${system.platform} ${system.platformVersion}`.trim(),
            versions: { chrome: browser.version(), wasm_sha256: await wasmDigest(folder) },
            commit: measured,
            warmup: COUNTS.warmup,
            endpoint: 'browser',
            times_ms: times,
        };
        await writeFile(values.output, `${JSON.stringify(record, null, 2)}\n`);
        console.log(`wrote ${values.output}`);
    } finally {
        await browser.close();
    }
} finally {
    await rm(folder, { recursive: true, force: true });
}
