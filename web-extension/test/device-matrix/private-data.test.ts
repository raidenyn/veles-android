import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { privateData } from './private-data.ts';

/** The samples are joined from parts, so that this file itself passes the scan. */
const samples: [string, string][] = [
    ['home path', ['', 'home', 'somebody', 'x'].join('/')],
    ['home path', ['C:', 'Users', 'somebody', 'x'].join('\\')],
    ['IPv4 address', ['192', '0', '2', '7'].join('.')],
    ['Bluetooth address', ['aa', 'bb', 'cc', 'dd', 'ee', 'ff'].join(':')],
    ['extension id', 'abcdefgh'.repeat(4)],
    ['serial', `'${'0a1b'.repeat(2)}'`],
    ['code', `OTP=${'49'.repeat(3)}`],
];

describe('privateData', () => {
    it.each(samples)('finds a made-up %s without repeating it', (kind, sample) => {
        const found = privateData('f.ts', `one\n${sample}`);
        expect(found).toEqual([`f.ts:2: ${kind}`]);
    });

    it('accepts what is not private', () => {
        const text = [
            'http://127.0.0.1:9333',
            'a'.repeat(64),
            '{ "timeout": 180000 }',
            '{ "serial": "<serial>" }',
        ].join('\n');
        expect(privateData('f.json', text)).toEqual([]);
    });

    it('finds nothing in the tracked files of the tool', () => {
        const root = resolve(import.meta.dirname, '../../..');
        const folder = 'web-extension/test/device-matrix';
        const files = execFileSync('git', ['ls-files', folder], { cwd: root, encoding: 'utf8' })
            .split('\n')
            .filter((name) => name !== '' && !name.endsWith('.test.ts'));
        const found = files.flatMap((file) =>
            privateData(file, readFileSync(join(root, file), 'utf8')),
        );
        expect(found).toEqual([]);
    });
});
