// The checks of the release folder (`npm run package:release` and `test:bundle` build it).
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { RELEASE, releaseProblems, walk } from './release-bundle';

const temporary = mkdtempSync(join(tmpdir(), 'veles-release-'));
afterAll(() => rmSync(temporary, { recursive: true, force: true }));

const PERMISSIONS = ['alarms', 'clipboardWrite', 'nativeMessaging', 'offscreen', 'storage'];

function copy(): string {
    const folder = mkdtempSync(join(temporary, 'copy-'));
    cpSync(RELEASE, folder, { recursive: true });
    return folder;
}

function copyWith(patch: Record<string, unknown>): string {
    const folder = copy();
    const path = join(folder, 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify({ ...manifest, ...patch }));
    return folder;
}

function copyWithAppended(file: string, text: string): string {
    const folder = copy();
    appendFileSync(join(folder, file), `\n${text}\n`);
    return folder;
}

describe('release bundle', () => {
    it('has no problem', () => {
        expect(walk(RELEASE)).toContain('background.js');
        expect(releaseProblems(RELEASE)).toEqual([]);
    });

    it('offers pairing on the production page', () => {
        expect(readFileSync(join(RELEASE, 'connector.html'), 'utf8')).toContain('Pair a phone');
    });

    it('leaves no chunk of the debug panels', () => {
        expect(walk(RELEASE).filter((file) => /pairing-panel|probe|synthetic/.test(file))).toEqual(
            [],
        );
    });

    it.each([
        [{ permissions: [...PERMISSIONS, 'tabs'] }, 'permission tabs is not allowed'],
        [{ permissions: PERMISSIONS.slice(1) }, 'permission alarms is missing'],
        [{ host_permissions: ['https://*/*'] }, 'host_permissions is not allowed'],
        [{ optional_permissions: ['tabs'] }, 'optional_permissions is not allowed'],
        [{ content_scripts: [{}] }, 'content_scripts is not allowed'],
        [{ externally_connectable: {} }, 'externally_connectable is not allowed'],
        [
            { content_security_policy: { extension_pages: 'script-src https://example.com' } },
            'the content security policy differs',
        ],
    ])('names %j', (patch, problem) => {
        expect(releaseProblems(copyWith(patch))).toEqual([problem]);
    });

    it.each([
        ['background.js', "fetch('https://example.com')", 'fetch'],
        ['background.js', 'new XMLHttpRequest()', 'XMLHttpRequest'],
        ['background.js', "new WebSocket('wss://example.com')", 'WebSocket'],
        ['background.js', "new EventSource('https://example.com')", 'EventSource'],
        ['background.js', "new WebTransport('https://example.com')", 'WebTransport'],
        ['background.js', 'new RTCPeerConnection()', 'RTCPeerConnection'],
        ['background.js', "navigator.sendBeacon('https://example.com')", 'sendBeacon'],
        ['background.js', "importScripts('https://example.com/a.js')", 'importScripts'],
        ['background.js', "await import('https://example.com/a.js')", 'import('],
        ['popup.html', '<script src="//example.com/a.js"></script>', 'src='],
    ])('%s with %s uses the network', (file, text, name) => {
        expect(releaseProblems(copyWithAppended(file, text))).toEqual([
            `${file} uses the network: ${name}`,
        ]);
    });

    it('allows a link that the user opens', () => {
        const folder = copyWithAppended('popup.html', '<a href="https://example.com">site</a>');

        expect(releaseProblems(folder)).toEqual([]);
    });

    it.each(['velesDebug', 'synthetic-copy', 'veles.clipboard.copy'])('finds %s', (needle) => {
        expect(releaseProblems(copyWithAppended('background.js', `// ${needle}`))).toEqual([
            `background.js holds ${needle}`,
        ]);
    });
});
