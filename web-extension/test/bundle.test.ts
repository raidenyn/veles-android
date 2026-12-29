import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { buildExtensionManifest } from '../src/manifest';

function walk(dir: string, base = ''): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        const rel = base ? `${base}/${entry}` : entry;
        return statSync(path).isDirectory() ? walk(path, rel) : [rel];
    });
}

/** UTF-16LE decoded as text so probe strings cannot hide behind the wider encoding. */
function utf16leText(bytes: Uint8Array): string {
    return Buffer.from(bytes).toString('utf16le');
}

const DIST = join(__dirname, '..', 'dist');
const GUARD = join(__dirname, '..', '..', 'build', 'web-extension-guard');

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
});

// OTP-09 D5 release guard: the guard build is the production-channel artifact
// (`VELES_GUARD_BUILD=1`, output `build/web-extension-guard/`). It must contain
// no debug hook global, synthetic probe marker or debug readout test id. The
// `dist/` assertions above stay on the ordinary development build.
describe('guard bundle excludes the debug probe', () => {
    const FORBIDDEN = [
        'velesDebug',
        'Veles synthetic',
        'veles-debug-readout',
        // The development-only multi-event pull (OTP-12 D9). The literal marker is embedded in
        // the dev probe chunk; the guard build must never carry it.
        'veles-debug-pullAll',
        // The record trace of the development probe: hashes of protected records.
        'veles-debug-trace',
        // OTP-10 pairing panel surface (D5). The panel chunk is a dynamic import behind
        // the build-time `__VELES_CHANNEL__` guard, so the production build folds it
        // away entirely; these strings prove a regression would be caught.
        'veles-pairing-debug',
        'Veles pairing debug',
        'Pairing code',
        'Start pairing',
        'Cancel pairing',
        'Clear incomplete record',
        'Phone to pair',
        // OTP-11 D9 peer-management surface. Same rule: the panel chunk is tree-shaken out
        // of the production build, and these strings prove a regression is caught.
        'Known peers',
        'Peer fingerprint:',
        'full session open',
        'recovery session open: disconnect and reconnect for mutual removal',
        'no live session',
        'disconnect and reconnect for a full session',
        'Revoke peer',
        'Mutual remove',
        'Peer revoked',
        'Revoke failed: trust store unavailable',
        'Peer removed on both devices',
        'No open full session: only local removal is possible. Nothing was deleted.',
        'No response: the other device may keep its record',
        'Mutual remove failed',
        'Reset identity',
        'Reset is destructive: it deletes every trusted peer and this extension identity.',
        'Reset not confirmed: nothing was deleted',
        'Identity reset; pair again to create new trust',
        'Reset failed: trust store unavailable',
        'Peers unavailable: trust store unreadable',
        'Trust:',
    ];

    it('is a production-channel build with the expected inventory shape', () => {
        expect(statSync(GUARD).isDirectory()).toBe(true);
        const manifest = JSON.parse(readFileSync(join(GUARD, 'manifest.json'), 'utf8'));
        expect(manifest.manifest_version).toBe(3);
        expect(walk(GUARD)).toContain('background.js');
    });

    it('offers pairing on the production page', () => {
        const texts = walk(GUARD).filter((file) => /\.(html|js)$/.test(file));
        const offering = texts.filter((file) =>
            readFileSync(join(GUARD, file), 'utf8').includes('Pair a phone'),
        );
        expect(offering).toContain('connector.html');
    });

    it('contains none of the debug hook or synthetic probe strings', () => {
        const files = walk(GUARD);
        const hits: string[] = [];
        for (const file of files) {
            const bytes = readFileSync(join(GUARD, file));
            const utf8 = bytes.toString('utf8');
            const utf16 = utf16leText(bytes);
            for (const needle of FORBIDDEN) {
                if (utf8.includes(needle) || utf16.includes(needle))
                    hits.push(`${file}: ${needle}`);
            }
        }
        expect(hits).toEqual([]);
    });

    it('panel_absent_from_production_bundle', () => {
        const files = walk(GUARD);
        // A tree-shaken dynamic import leaves no chunk behind.
        expect(files.filter((file) => /pairing-panel/.test(file))).toEqual([]);
        const leaks: string[] = [];
        for (const file of files) {
            const bytes = readFileSync(join(GUARD, file));
            const utf8 = bytes.toString('utf8');
            const utf16 = utf16leText(bytes);
            for (const needle of FORBIDDEN) {
                if (utf8.includes(needle) || utf16.includes(needle))
                    leaks.push(`${file}: ${needle}`);
            }
        }
        expect(leaks).toEqual([]);
    });

    it('production_bundle_has_no_pullAll_marker', () => {
        // OTP-12 D9: `pullAll()` exists only in the development probe. Its literal marker must
        // reach the development probe chunk (a string literal survives minification) and must
        // never appear in the production guard build.
        const marker = 'veles-debug-pullAll';
        const probeChunks = walk(DIST).filter((file) => /^chunks\/probe-[^/]+\.js$/.test(file));
        expect(probeChunks).toHaveLength(1);
        expect(readFileSync(join(DIST, probeChunks[0]), 'utf8')).toContain(marker);

        const hits: string[] = [];
        for (const file of walk(GUARD)) {
            const bytes = readFileSync(join(GUARD, file));
            if (bytes.toString('utf8').includes(marker) || utf16leText(bytes).includes(marker)) {
                hits.push(file);
            }
        }
        expect(hits).toEqual([]);
    });
});
