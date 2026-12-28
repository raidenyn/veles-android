import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { folderOf, parse, readCases, USAGE } from './case-list.ts';

const folder = mkdtempSync(join(tmpdir(), 'cases-'));
const file = (name: string, content: string): string => {
    const path = join(folder, `${name}.json`);
    writeFileSync(path, content);
    return path;
};
const good = file('good', '{ "steps": [{ "do": "open" }] }');
const wrong = file('wrong', '{ "steps": [{ "do": "fly" }] }');
const broken = file('broken', '{');

describe('parse', () => {
    it.each([[[]], [['out']], [['--fake-host', 'out']]])('refuses %j', (args) => {
        expect(() => parse(args)).toThrow(USAGE);
    });

    it('takes the last name as the folder and the others as cases', () => {
        const got = parse(['a.json', 'b.json', 'out', '--computer', 'windows', '--rehearse']);
        expect(got.casePaths).toEqual(['a.json', 'b.json']);
        expect(got.output).toBe('out');
        expect(got.flags).toEqual(['--computer', 'windows']);
        expect(folderOf(got, 'a')).toBe(join('out', 'a'));
    });

    it('takes no case for a flag of a call without a computer', () => {
        expect(parse(['a.json', 'b.json', 'out']).flags).toEqual([]);
    });

    it('writes one case into the folder itself', () => {
        expect(folderOf(parse(['a.json', 'out']), 'a')).toBe('out');
    });
});

describe('readCases', () => {
    const read = (...paths: string[]) => readCases(parse([...paths, 'out']));

    it('refuses two cases of the same name', async () => {
        const { problems } = await read(good, good);
        expect(problems).toContain('two cases are named "good"');
    });

    it('names the problems of all cases together', async () => {
        const { problems } = await read(good, wrong, broken);
        expect(problems).toEqual([
            'wrong: step 1 (fly): unknown step',
            'broken: the case file is not valid JSON',
        ]);
    });

    it('names a file that cannot be read with the problems of the others', async () => {
        const { problems } = await read(join(folder, 'gone.json'), wrong);
        expect(problems).toEqual([
            'gone: the case file cannot be read',
            'wrong: step 1 (fly): unknown step',
        ]);
    });

    it('returns the cases with their names', async () => {
        const { cases, problems } = await read(good);
        expect(problems).toEqual([]);
        expect(cases.map((one) => one.name)).toEqual(['good']);
    });
});
