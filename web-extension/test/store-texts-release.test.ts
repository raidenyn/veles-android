// The store statements against the release folder (`npm run test:bundle` builds it).
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { RELEASE } from './release-bundle';
import { readRelease, releaseStatementProblems, type Release } from './store-texts';

const temporary = mkdtempSync(join(tmpdir(), 'veles-store-texts-'));
afterAll(() => rmSync(temporary, { recursive: true, force: true }));

function copy(change: (folder: string) => void): Release {
    const folder = mkdtempSync(join(temporary, 'copy-'));
    cpSync(RELEASE, folder, { recursive: true });
    change(folder);
    return readRelease(folder);
}

const withCode = (text: string): Release =>
    copy((folder) => appendFileSync(join(folder, 'background.js'), `\n${text}\n`));

const withManifest = (patch: Record<string, unknown>): Release =>
    copy((folder) => {
        const path = join(folder, 'manifest.json');
        const manifest = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
        writeFileSync(path, JSON.stringify({ ...manifest, ...patch }));
    });

/** The problems without the statement in parentheses, each once. */
const problems = (release: Release): string[] => [
    ...new Set(releaseStatementProblems(release).map((line) => line.replace(/ \(.*/s, ''))),
];

describe('Chrome Web Store statements and the release package', () => {
    it('agree', () => {
        expect(releaseStatementProblems(readRelease(RELEASE))).toEqual([]);
    });

    it.each([
        ["chrome.storage.local.set({ 'veles.usage.v1': 1 })", 'not reviewed: veles.usage.v1'],
        ['chrome.storage.sync.set({})', 'used: synchronised storage'],
        ["localStorage.setItem('a', 'b')", 'used: web storage'],
        ["document.cookie = 'a'", 'used: cookies'],
        ["caches.open('a')", 'used: the cache'],
        ['navigator.clipboard.readText()', 'used: a clipboard read'],
    ])('reports %s', (code, problem) => {
        expect(problems(withCode(code))).toEqual([problem]);
    });

    it('reports a network request', () => {
        expect(problems(withCode("fetch('https://example.com')"))).toEqual([
            'background.js uses the network: fetch',
        ]);
    });

    it('reports a permission that the package no longer uses', () => {
        const release = readRelease(RELEASE);
        const without = { ...release, code: release.code.replaceAll('alarms.create(', 'x(') };

        expect(problems(without)).toEqual(['not used: an alarm']);
    });

    it('reports access to websites, a content script and a weaker policy', () => {
        expect(problems(withManifest({ host_permissions: ['https://*/*'] }))).toContain(
            'declared: host_permissions',
        );
        expect(problems(withManifest({ content_scripts: [{}] }))).toContain(
            'declared: content_scripts',
        );
        expect(
            problems(withManifest({ content_security_policy: { extension_pages: 'x' } })),
        ).toContain('the content security policy differs');
    });
});
