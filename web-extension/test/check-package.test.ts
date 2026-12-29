import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import yazl from 'yazl';

import { compareZip } from '../scripts/check-package.mjs';

const temporary = mkdtempSync(join(tmpdir(), 'veles-zip-'));
afterAll(() => rmSync(temporary, { recursive: true, force: true }));

const files: Record<string, string> = {
    'background.js': 'export {};\n',
    'popup.html': '<!doctype html>\n',
    'chunks/a.js': 'export const a = 1;\n',
};

function folderOf(content: Record<string, string>): string {
    const folder = mkdtempSync(join(temporary, 'folder-'));
    for (const [name, text] of Object.entries(content)) {
        mkdirSync(dirname(join(folder, name)), { recursive: true });
        writeFileSync(join(folder, name), text);
    }
    return folder;
}

async function zipOf(content: Record<string, string>): Promise<Buffer> {
    const zip = new yazl.ZipFile();
    zip.addEmptyDirectory('chunks');
    for (const [name, text] of Object.entries(content)) zip.addBuffer(Buffer.from(text), name);
    const chunks: Buffer[] = [];
    await new Promise((done, failed) => {
        zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
        zip.outputStream.once('end', done);
        zip.outputStream.once('error', failed);
        zip.end();
    });
    return Buffer.concat(chunks);
}

describe('the package against the checked folder', () => {
    const folder = folderOf(files);
    const popup = 'popup.html';
    const without = Object.fromEntries(Object.entries(files).filter(([name]) => name !== popup));

    it.each([
        ['the same files', files, []],
        ['a changed file', { ...files, 'background.js': 'x' }, ['background.js differs']],
        ['an added file', { ...files, 'new.js': 'x' }, ['new.js is only in the package']],
        ['a missing file', without, ['popup.html is not in the package']],
    ])('reports %s', async (_name, content, problems) => {
        expect(compareZip(await zipOf(content), folder)).toEqual(problems);
    });

    it('refuses what is no package', () => {
        expect(() => compareZip(Buffer.from('not a zip'), folder)).toThrow(/ZIP/);
    });

    it('fails the command when the package does not exist', () => {
        const empty = folderOf({ 'manifest.json': '{"version":"0.0.0.7"}' });
        const run = spawnSync(
            process.execPath,
            [join(__dirname, '..', 'scripts', 'check-package.mjs'), empty],
            { encoding: 'utf8' },
        );

        expect(run.status).toBe(1);
        expect(run.stderr).toContain('veles-extension-0.0.0.7.zip');
    });
});
