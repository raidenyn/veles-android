// The table of covered device cases and what can be wrong with it. No file access of its own, so
// that a made-up table shows each problem.

import type { Platform } from './case.ts';

export interface Row {
    /** The text of the case file, word for word. */
    check: string;
    /** `file` from the repository root; `name` is a text of that file that names the test. */
    tests?: { file: string; name: string }[];
    /** Why only a real device can show the rest. */
    device?: string;
    /** The number of the open issue of a fault that the case shows. */
    fault?: number;
    /** The only platform on which the fault holds; without it, on both. */
    faultOn?: Platform;
}

export type Coverage = Record<string, Row[]>;

export interface CoverageInput {
    table: Coverage;
    /** The checks of each case file. */
    cases: Record<string, string[]>;
    /** The content of a file, `null` when it does not exist. */
    read: (file: string) => string | null;
    /** The cases that the documentation lists as automated. */
    listed: string[];
}

const FIELDS = new Set(['check', 'tests', 'device', 'fault', 'faultOn']);

const automated = (row: Row): boolean =>
    (row.tests?.length ?? 0) > 0 && row.device === undefined && row.fault === undefined;

export function automatedCases(table: Coverage): string[] {
    return Object.keys(table)
        .filter((name) => table[name]?.every(automated))
        .sort();
}

export function listedCases(markdown: string): string[] {
    const list = /<!-- automated-cases -->([\s\S]*?)<!-- \/automated-cases -->/.exec(markdown)?.[1];
    return [...(list ?? '').matchAll(/^- `([a-z0-9-]+)`/gm)].map((match) => match[1] ?? '');
}

function sameCases({ table, cases }: CoverageInput): string[] {
    const missing = Object.keys(cases).filter((name) => table[name] === undefined);
    const extra = Object.keys(table).filter((name) => cases[name] === undefined);
    return [
        ...missing.map((name) => `${name}: no entry`),
        ...extra.map((name) => `${name}: no case`),
    ];
}

function checkProblems(rows: string[], checks: string[]): string[] {
    const problems = [
        ...checks
            .filter((check) => !rows.includes(check))
            .map((check) => `no row for the check "${check}"`),
        ...rows
            .filter((check) => !checks.includes(check))
            .map((check) => `the case has no check "${check}"`),
    ];
    if (problems.length > 0 || JSON.stringify(rows) === JSON.stringify(checks)) return problems;
    return ['the checks are in another order than in the case'];
}

function sameChecks({ table, cases }: CoverageInput): string[] {
    return Object.entries(table).flatMap(([name, rows]) => {
        const checks = cases[name];
        if (checks === undefined) return [];
        const texts = rows.map((row) => row.check);
        return checkProblems(texts, checks).map((problem) => `${name}: ${problem}`);
    });
}

function testProblem({ read }: CoverageInput, test: { file: string; name: string }): string | null {
    const content = read(test.file);
    if (content === null) return `${test.file} does not exist`;
    return content.includes(test.name) ? null : `${test.file} has no "${test.name}"`;
}

function rowProblems(input: CoverageInput, row: Row): string[] {
    const unknown = Object.keys(row)
        .filter((field) => !FIELDS.has(field))
        .map((field) => `unknown field ${field}`);
    const empty =
        (row.tests?.length ?? 0) === 0 && row.device === undefined
            ? [`"${row.check}" has no test or device`]
            : [];
    const tests = (row.tests ?? [])
        .map((test) => testProblem(input, test))
        .filter((problem) => problem !== null)
        .map((problem) => `"${row.check}": ${problem}`);
    return [...unknown, ...empty, ...tests];
}

function allRows(input: CoverageInput): string[] {
    return Object.entries(input.table).flatMap(([name, rows]) =>
        rows.flatMap((row) => rowProblems(input, row).map((problem) => `${name}: ${problem}`)),
    );
}

function sameList({ table, listed }: CoverageInput): string[] {
    const expected = automatedCases(table);
    return [
        ...listed
            .filter((name) => !expected.includes(name))
            .map((name) => `${name}: listed as automated, but the table does not say so`),
        ...expected
            .filter((name) => !listed.includes(name))
            .map((name) => `${name}: automated, but not listed in the documentation`),
    ];
}

export function coverageProblems(input: CoverageInput): string[] {
    return [sameCases, sameChecks, allRows, sameList].flatMap((problems) => problems(input));
}
