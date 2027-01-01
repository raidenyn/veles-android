import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { buildExtensionManifest } from '../src/manifest';
import { releaseProblems, walk } from './release-bundle';

const DIST = join(__dirname, '..', 'dist');

describe('dist/ contents (post-build artifact)', () => {
    it('contains exactly the expected file set', () => {
        // Run after `npm run build`. The file set is the contract: any change
        // (new chunk, new asset, new manifest field) breaks this test and forces
        // a conscious review. Chunks are asserted by their base name rather than
        // their content hash: a chunk that embeds the `version_name` (the debug
        // probe chunk does) gets a new hash on every commit, so an exact hashed
        // name would fail on unrelated revisions without any artifact change.
        //
        // The WASM asset name changes with every Rust build, so it is matched
        // by pattern instead of a pinned hashed name.
        const files = walk(DIST).sort();
        const wasm = files.filter((file) => /^assets\/veles_crypto_bg-[^/]+\.wasm$/.test(file));
        expect(wasm).toHaveLength(1);
        // Rollup/Node combinations disagree on whether the HTML entry module stays
        // `connector.js` or becomes a shared `chunks/connector-<hash>.js`. Both are the
        // connector tab module; a hash-named one embeds the WASM asset name, so match it
        // by pattern like the WASM asset.
        const connectorModules = files.filter(
            (file) => file === 'connector.js' || /^chunks\/connector-[^/]+\.js$/.test(file),
        );
        expect(connectorModules).toHaveLength(1);
        const chunkBases = [
            'clipboard',
            // The bounds of one event, shared by the clipboard helper and the decoders.
            'event-bounds',
            // The service worker's ownership module shares this chunk with the stored codes.
            'history-store',
            'modulepreload-polyfill',
            'pairing-panel',
            'probe',
            'repository',
            'storage',
            // The clipboard test of the diagnostics, a development-only dynamic import.
            'synthetic-copy',
        ];
        for (const base of chunkBases) {
            const matches = files.filter((file) =>
                new RegExp(`^chunks/${base}-[^/]+\\.js$`).test(file),
            );
            expect(matches, `chunk ${base}`).toHaveLength(1);
        }
        expect(files.filter((file) => file.startsWith('chunks/'))).toHaveLength(
            chunkBases.length + (connectorModules[0].startsWith('chunks/') ? 1 : 0),
        );
        expect(
            files.filter(
                (file) =>
                    !wasm.includes(file) &&
                    !connectorModules.includes(file) &&
                    !file.startsWith('chunks/'),
            ),
        ).toEqual([
            'background.js',
            'connector.html',
            'manifest.json',
            'offscreen.html',
            'offscreen.js',
            'options.html',
            'popup.html',
            'trust.js',
        ]);
    });

    it('writes nothing to the storage that the browser syncs', () => {
        const scripts = walk(DIST).filter((file) => file.endsWith('.js'));
        const syncing = scripts.filter((file) =>
            /storage\s*(\??\.\s*sync\b|\[\s*['"`]sync)/.test(
                readFileSync(join(DIST, file), 'utf8'),
            ),
        );
        expect(syncing).toEqual([]);
    });

    it('bundles the WASM core for the connector tab only', () => {
        const files = walk(DIST);
        const wasm = files.filter((file) => /^assets\/veles_crypto_bg-[^/]+\.wasm$/.test(file));
        expect(wasm).toHaveLength(1);
        const asset = basename(wasm[0]);
        const connectorModules = files.filter(
            (file) => file === 'connector.js' || /^chunks\/connector-[^/]+\.js$/.test(file),
        );

        // The connector tab's module references the emitted asset; it is the only
        // script that may do so.
        const referencing = files
            .filter((file) => file.endsWith('.js'))
            .filter((file) => readFileSync(join(DIST, file), 'utf8').includes(asset));
        expect(referencing).toEqual(connectorModules);

        // The MV3 service worker (background.js) and its chunks never load it.
        const background = readFileSync(join(DIST, 'background.js'), 'utf8');
        expect(background).not.toContain(asset);
        expect(background).not.toContain('veles_crypto');
        const imports = [...background.matchAll(/from\s*"\.\/(chunks\/[^"]+)"/g)];
        expect(imports.length).toBeGreaterThan(0);
        for (const [, chunk] of imports) {
            expect(readFileSync(join(DIST, chunk), 'utf8'), chunk).not.toContain('veles_crypto');
        }
    });

    it('dist/manifest.json matches the canonical generator exactly', () => {
        const emitted = JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8'));
        expect(emitted).toEqual(JSON.parse(JSON.stringify(buildExtensionManifest())));
    });

    it('ships the production connector without the test-only browser harness', () => {
        const files = walk(DIST);
        expect(files.filter((file) => /harness|fixture|browser-connector/.test(file))).toEqual([]);

        const connectorModules = files.filter(
            (file) => file === 'connector.js' || /^chunks\/connector-[^/]+\.js$/.test(file),
        );
        expect(connectorModules).toHaveLength(1);
        const connector = readFileSync(join(DIST, connectorModules[0]), 'utf8');
        expect(connector).toContain('connectNative');
        expect(connector).not.toContain('__velesConnectorHarness');
        expect(connector).not.toContain('SimulatedNativePort');
    });

    // The control of the release checks (test/release-bundle.test.ts): they find debug code.
    it('holds the debug code that the release check refuses', () => {
        expect(releaseProblems(DIST)).toContainEqual(expect.stringContaining('velesDebug'));
    });

    it('holds the pullAll marker of the development probe', () => {
        // OTP-12 D9: `pullAll()` exists only in the development probe. Its literal marker must
        // survive minification there; the release check refuses it.
        const probeChunks = walk(DIST).filter((file) => /^chunks\/probe-[^/]+\.js$/.test(file));
        expect(probeChunks).toHaveLength(1);
        expect(readFileSync(join(DIST, probeChunks[0]), 'utf8')).toContain('veles-debug-pullAll');
    });
});
