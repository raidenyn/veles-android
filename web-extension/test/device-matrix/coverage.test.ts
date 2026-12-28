// Which device cases the automated tests cover: the table `coverage.json` against the case files,
// the tests that it names and the list in the documentation.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    automatedCases,
    coverageProblems,
    listedCases,
    type Coverage,
    type CoverageInput,
} from './coverage.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const CASES = resolve(import.meta.dirname, 'cases');

const TABLE: Coverage = {
    'by-test': [{ check: 'works', tests: [{ file: 'a.test.ts', name: 'it works' }] }],
    'by-device': [{ check: 'links end', device: 'the system ends links' }],
};

const input = (changed: Partial<CoverageInput> = {}): CoverageInput => ({
    table: TABLE,
    cases: { 'by-test': ['works'], 'by-device': ['links end'] },
    read: (file) => (file === 'a.test.ts' ? "it('it works', run)" : null),
    listed: ['by-test'],
    ...changed,
});

describe('coverage problems', () => {
    it('are none for a table that says what there is', () => {
        expect(coverageProblems(input())).toEqual([]);
        expect(automatedCases(TABLE)).toEqual(['by-test']);
    });

    it.each<[string, Partial<CoverageInput>, string]>([
        [
            'a case without an entry',
            { cases: { ...input().cases, other: ['x'] } },
            'other: no entry',
        ],
        ['an entry without a case', { cases: { 'by-test': ['works'] } }, 'by-device: no case'],
        [
            'a changed check',
            { cases: { ...input().cases, 'by-test': ['works well'] } },
            'by-test: no row for the check "works well"',
        ],
        [
            'a row whose check the case does not have',
            { cases: { ...input().cases, 'by-test': ['works well'] } },
            'by-test: the case has no check "works"',
        ],
        [
            'checks in another order',
            {
                table: {
                    ...TABLE,
                    'by-test': [...(TABLE['by-device'] ?? []), ...(TABLE['by-test'] ?? [])],
                },
                cases: { ...input().cases, 'by-test': ['works', 'links end'] },
            },
            'by-test: the checks are in another order than in the case',
        ],
        [
            'an empty row',
            { table: { ...TABLE, 'by-test': [{ check: 'works' }] } },
            'by-test: "works" has no test or device',
        ],
        ['a missing file', { read: () => null }, 'by-test: "works": a.test.ts does not exist'],
        [
            'a test that the file does not have',
            { read: () => 'something else' },
            'by-test: "works": a.test.ts has no "it works"',
        ],
        [
            'a row that promises a later test',
            {
                table: {
                    ...TABLE,
                    'by-device': [{ check: 'links end', device: 'd', android: 'x' } as never],
                },
            },
            'by-device: unknown field android',
        ],
        [
            'an unknown field',
            {
                table: {
                    ...TABLE,
                    'by-device': [{ check: 'links end', device: 'd', why: 'x' } as never],
                },
            },
            'by-device: unknown field why',
        ],
        [
            'a listed case that needs a device',
            { listed: ['by-device', 'by-test'] },
            'by-device: listed as automated, but the table does not say so',
        ],
        [
            'an automated case that is not listed',
            { listed: [] },
            'by-test: automated, but not listed in the documentation',
        ],
    ])('name %s', (_what, changed, problem) => {
        expect(coverageProblems(input(changed))).toContain(problem);
    });

    it('counts no case with a fault as automated', () => {
        const rows = (TABLE['by-test'] ?? []).map((row) => ({ ...row, fault: 1 }));
        expect(automatedCases({ faulty: rows })).toEqual([]);
    });

    it('reads the list between the two comments', () => {
        const text =
            'x\n<!-- automated-cases -->\n- `one`\n- `two`\n<!-- /automated-cases -->\n- `three`';
        expect(listedCases(text)).toEqual(['one', 'two']);
        expect(listedCases('no list')).toEqual([]);
    });
});

function repository(): CoverageInput {
    const read = (file: string): string | null => {
        const path = resolve(ROOT, file);
        return existsSync(path) ? readFileSync(path, 'utf8') : null;
    };
    const cases = readdirSync(CASES)
        .filter((file) => file.endsWith('.json'))
        .map((file) => {
            const found = JSON.parse(readFileSync(resolve(CASES, file), 'utf8')) as {
                checks: string[];
            };
            return [file.slice(0, -'.json'.length), found.checks] as const;
        });
    return {
        table: JSON.parse(
            read('web-extension/test/device-matrix/coverage.json') ?? '{}',
        ) as Coverage,
        cases: Object.fromEntries(cases),
        read,
        listed: listedCases(read('docs/device-runs.md') ?? ''),
    };
}

describe('the device cases of this repository', () => {
    it('have a row for every check, with tests that exist, and the documented list', () => {
        expect(coverageProblems(repository())).toEqual([]);
    });
});
