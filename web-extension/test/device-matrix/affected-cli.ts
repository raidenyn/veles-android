// `npm run device-affected -- <base>`: the device cases that the changes since `base` affect.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
    affected,
    expected,
    stale,
    type Affected,
    type AreaTable,
    type Expected,
    type Seconds,
} from './affected.ts';
import type { Case, Platform } from './case.ts';
import type { Coverage } from './coverage.ts';

const USAGE = 'usage: affected-cli.ts <base> [--computer windows|macos]';
const LIMIT_SECONDS = 300;

type Git = (...args: string[]) => string;

const names = (output: string): string[] => output.split('\0').filter((name) => name !== '');

/** The changes from the merge base to the working tree, from the repository's root. */
export function changedFiles(git: Git, base: string): string[] {
    const unknown = `no such commit: ${base}`;
    if (base.startsWith('-')) throw new Error(unknown);
    let from: string;
    try {
        from = git('merge-base', base, 'HEAD').trim();
    } catch {
        throw new Error(unknown);
    }
    // Without renames a moved file counts at both places.
    const changed = names(git('diff', '--name-only', '--no-renames', '-z', from));
    const added = names(git('ls-files', '--others', '--exclude-standard', '-z'));
    return [...new Set([...changed, ...added])].sort();
}

function runLines(run: Affected['runs'][number], times: Expected): string[] {
    const rehearsals =
        times.rehearsals > 0 ? `, and about ${times.rehearsals} s more for rehearsals` : '';
    const paths = run.cases.map((name) => `test/device-matrix/cases/${name}.json`).join(' ');
    return [
        `Run on ${run.platform}, about ${times.total} s${rehearsals}:`,
        ...times.cases.map(
            (one) => `  ${one.name} ${one.seconds} s${one.estimate ? ' (estimate)' : ''}`,
        ),
        ...(times.total > LIMIT_SECONDS
            ? ['This is more than 5 minutes: say so in the pull request.']
            : []),
        `npm run device-matrix -- ${paths} <output folder> --computer ${run.platform}`,
    ];
}

function headLines(result: Affected): string[] {
    if (result.files.length === 0) {
        return [
            'The change does not touch the contract with real devices: no device case is affected.',
        ];
    }
    return [
        'Changed files of the contract:',
        ...result.files.map((one) => `  ${one.file}: ${one.topics.join(', ')}`),
    ];
}

function listLines(result: Affected): string[] {
    const failing = result.failing.map((one) => `${one.name} (issue ${one.issues.join(', ')})`);
    return [
        ...(result.covered.length > 0
            ? [`Covered by automated tests, not chosen: ${result.covered.join(', ')}`]
            : []),
        ...(failing.length > 0 ? [`Fails today, not in the run: ${failing.join(', ')}`] : []),
        ...result.notes.map((note) => `note: ${note}`),
    ];
}

/** `times` has one entry for each run of the result, in its order. */
export function report(result: Affected, times: Expected[], unmatched: string[]): string {
    return [
        ...headLines(result),
        ...listLines(result),
        ...unmatched.map((pattern) => `warning: no file matches ${pattern} in areas.json`),
        ...result.runs.flatMap((run, index) => runLines(run, times[index])),
    ].join('\n');
}

function parse(args: string[]): { base: string; computer: Platform | null } {
    const [base, flag, computer, ...more] = args;
    if (base === undefined || more.length > 0) throw new Error(USAGE);
    if (flag === undefined) return { base, computer: null };
    if (flag !== '--computer' || (computer !== 'windows' && computer !== 'macos')) {
        throw new Error(USAGE);
    }
    return { base, computer };
}

const json = <T>(file: string): T =>
    JSON.parse(readFileSync(join(import.meta.dirname, file), 'utf8')) as T;

const readCases = (): Record<string, Case> =>
    Object.fromEntries(
        readdirSync(join(import.meta.dirname, 'cases'))
            .filter((file) => file.endsWith('.json'))
            .map((file) => [file.replace(/\.json$/, ''), json<Case>(`cases/${file}`)]),
    );

const gitIn =
    (folder: string): Git =>
    (...args) =>
        execFileSync('git', args, {
            cwd: folder,
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
        });

function main(args: string[]): void {
    const { base, computer } = parse(args);
    const root = gitIn(import.meta.dirname)('rev-parse', '--show-toplevel').trim();
    const git = gitIn(root);
    const table = json<AreaTable>('areas.json');
    const tests = readCases();
    const seconds = json<Seconds>('case-seconds.json');
    const result = affected({
        changed: changedFiles(git, base),
        table,
        coverage: json<Coverage>('coverage.json'),
        cases: tests,
        computer,
    });
    const times = result.runs.map((run) => expected(run.cases, run.platform, { tests, seconds }));
    console.log(report(result, times, stale(table, names(git('ls-files', '-z')))));
}

if (process.argv[1] === import.meta.filename) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        console.error((error as Error).message);
        process.exitCode = 1;
    }
}
