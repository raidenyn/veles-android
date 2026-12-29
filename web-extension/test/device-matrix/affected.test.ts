import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    affected,
    areaOf,
    expected,
    matches,
    stale,
    tableProblems,
    type AreaTable,
    type Seconds,
} from './affected.ts';
import type { Case, Platform } from './case.ts';
import { automatedCases, type Coverage } from './coverage.ts';

const HERE = import.meta.dirname;
const json = <T>(file: string): T => JSON.parse(readFileSync(join(HERE, file), 'utf8')) as T;
const TABLE = json<AreaTable>('areas.json');
const COVERAGE = json<Coverage>('coverage.json');
const CASES = Object.fromEntries(
    readdirSync(join(HERE, 'cases'))
        .filter((file) => file.endsWith('.json'))
        .map((file) => [file.replace('.json', ''), json<Case>(`cases/${file}`)]),
);

const A = 'android/app/src/main/java/me/nagaev/veles';
const H = 'native-bridge/host';
const W = 'web-extension/src';

const run = (changed: string[], computer: Platform | null = null) =>
    affected({ changed, table: TABLE, coverage: COVERAGE, cases: CASES, computer });

/** What the files lead to, to run or covered. */
const named = (file: string) => {
    const got = run([file]);
    return [...got.runs.flatMap((one) => one.cases), ...got.covered];
};

describe('matches', () => {
    it.each<[string, string, boolean]>([
        ['a/*.rs', 'a/b.rs', true],
        ['a/*.rs', 'a/b/c.rs', false],
        ['a/**', 'a/b/c.rs', true],
        ['a/**/*.md', 'a/b.md', true],
        ['a/**/*.md', 'a/b/c.md', true],
        ['a/x.ts', 'a/xxts', false],
    ])('%s on %s', (pattern, path, want) => {
        expect(matches(pattern, path)).toBe(want);
    });
});

describe('affected', () => {
    it.each<[string, string[], Platform]>([
        [`${A}/sharing/SharingGattServer.kt`, ['smoke', 'stop-app', 'delivery'], 'windows'],
        [`${H}/src/winrt.rs`, ['service-held', 'close-tab'], 'windows'],
        [`${H}/src/macos.rs`, ['radio-links', 'close-tab'], 'macos'],
        [
            `${A}/permissions/services/CompanionAssociationService.kt`,
            ['smoke', 'stop-app'],
            'windows',
        ],
        ['native-bridge/installer/src/operations.rs', ['kill-host', 'close-browser'], 'windows'],
        ['native-bridge/installer/src/platform/macos.rs', ['kill-host', 'close-browser'], 'macos'],
        ['native-bridge/src/manifest.mjs', ['kill-host', 'close-browser'], 'windows'],
        ['native-bridge/scripts/manifests.mjs', ['kill-host', 'close-browser'], 'windows'],
        [`${A}/otp/PackageReplacedReceiver.kt`, ['smoke', 'stop-app'], 'windows'],
        ['protocol/v1/envelope.schema.json', ['pair-again', 'delivery'], 'windows'],
        [`${W}/session/engine.ts`, ['delivery'], 'windows'],
    ])('leads from %s to its cases', (file, cases, platform) => {
        const got = run([file]);
        expect(got.runs.map((one) => one.platform)).toEqual([platform]);
        expect(named(file)).toEqual(expect.arrayContaining(cases));
    });

    it('chooses the smoke case alone when tests cover the rest', () => {
        const got = run([`${A}/delivery/AndroidPhoneStateSource.kt`]);
        expect(got.runs).toEqual([{ platform: 'windows', cases: ['smoke'] }]);
        expect(got.covered).toContain('locked-default-policy');
    });

    it('names a failing case with its issue and does not run it', () => {
        const changed = [`${W}/connector/phones.ts`];
        const table = structuredClone(COVERAGE);
        for (const row of table['other-fails']) row.fault = 1;
        const got = affected({
            changed,
            table: TABLE,
            coverage: table,
            cases: CASES,
            computer: null,
        });
        expect(got.failing).toContainEqual({ name: 'other-fails', issues: [1] });
        expect(got.runs[0].cases).not.toContain('other-fails');
        expect(run(changed).covered).toContain('other-fails');
    });

    it('runs a case on the platform where its fault does not hold', () => {
        const table = structuredClone(COVERAGE);
        for (const row of table['close-host-killed'])
            Object.assign(row, { fault: 1, faultOn: 'windows' });
        const made = (file: string) =>
            affected({
                changed: [file],
                table: TABLE,
                coverage: table,
                cases: CASES,
                computer: null,
            });
        expect(made(`${H}/src/macos.rs`).runs[0].cases).toContain('close-host-killed');
        const windows = made(`${H}/src/winrt.rs`);
        expect(windows.failing.map((one) => one.name)).toContain('close-host-killed');
        expect(windows.runs[0].cases).not.toContain('close-host-killed');
        expect(run([`${H}/src/winrt.rs`]).runs[0].cases).toContain('close-host-killed');
    });

    it('runs shared cases on macOS when only macOS code changed beside them', () => {
        const got = run([`${H}/src/macos.rs`, `${H}/Cargo.toml`]);
        expect(got.runs.map((one) => one.platform)).toEqual(['macos']);
        expect(got.runs[0].cases).toContain('delivery');
    });

    it('gives one run for each computer when both backends changed, shared cases on the first', () => {
        const got = run([`${H}/src/winrt.rs`, `${H}/src/macos.rs`, 'protocol/v1/a.json']);
        expect(got.runs.map((one) => one.platform)).toEqual(['windows', 'macos']);
        expect(got.runs[0].cases).toContain('pair-again');
        expect(got.runs[1].cases).not.toContain('pair-again');
    });

    it.each([
        `${H}/src`,
        `${H}/vendor/bluest/src`,
        'native-bridge/installer/src',
        'native-bridge/src-tauri/src',
        'rust/veles-crypto/src',
        'protocol/v1',
        ...'sharing session pairing trust crypto delivery permissions/services otp'
            .split(' ')
            .map((folder) => `${A}/${folder}`),
        ...'connector background delivery session pairing trust'
            .split(' ')
            .map((folder) => `${W}/${folder}`),
    ])('gives cases to a new file under %s', (root) => {
        const extension = root.startsWith(W) ? 'ts' : root.startsWith(A) ? 'kt' : 'rs';
        expect(run([`${root}/BrandNew.${extension}`]).runs.length).toBeGreaterThan(0);
    });

    it('is empty for documentation, tests and a settings screen', () => {
        const got = run([
            'docs/index.mdx',
            'web-extension/test/trust.test.ts',
            `${A}/settings/SettingsScreen.kt`,
        ]);
        expect(got).toEqual({ files: [], runs: [], covered: [], failing: [], notes: [] });
    });

    it('says why a file of a root has no case', () => {
        const got = run([`${W}/connector/dialogs.ts`]);
        expect(got.runs).toEqual([]);
        expect(got.notes).toEqual(['only what the page shows']);
    });

    it('counts a moved file at both places', () => {
        const got = run([`${W}/session/old.ts`, `${W}/trust/new.ts`]);
        expect(got.files.map((one) => one.file)).toEqual([
            `${W}/session/old.ts`,
            `${W}/trust/new.ts`,
        ]);
    });

    it('puts smoke first, then the cases that hand a page on, then the others', () => {
        const [{ cases }] = run([`${A}/sharing/SharingService.kt`]).runs;
        expect(cases[0]).toBe('smoke');
        expect(cases.at(-1)).toBe('kill-scheduled');
    });
});

describe('the committed table', () => {
    it('has no problems', () => {
        const automated = automatedCases(COVERAGE);
        const others = Object.keys(CASES).filter((name) => !automated.includes(name));
        expect(tableProblems(TABLE, Object.keys(CASES), others)).toEqual([]);
    });

    it('names each kind of problem', () => {
        const table: AreaTable = {
            topics: { one: ['gone'], unused: [] },
            areas: [
                { paths: ['a'], topics: ['one', 'missing'] },
                { paths: ['b'], topics: [] },
            ],
            notChosen: { other: 'why' },
        };
        expect(tableProblems(table, ['lost'], ['lost'])).toEqual([
            'topic one: no case gone',
            'topic unused is not used',
            'a: no topic missing',
            'b: no topics and no note',
            'not chosen: no case other',
            'no path leads to lost',
        ]);
    });

    it('warns about a pattern without a file', () => {
        const table = { topics: {}, areas: [{ paths: ['a/*', 'gone/*'], topics: [] }] };
        expect(stale({ ...table, notChosen: {} }, ['a/b'])).toEqual(['gone/*']);
    });

    it('has a file for every pattern of the committed table', () => {
        const cwd = join(HERE, '../../..');
        const tracked = execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8' });
        expect(stale(TABLE, tracked.split('\0'))).toEqual([]);
    });

    it.each([
        'android/app/src/release/java/me/nagaev/veles/session/BuildSessionExtensions.kt',
        'android/app/src/release/java/me/nagaev/veles/delivery/EventLifetime.kt',
        'android/app/src/debug/java/me/nagaev/veles/session/BuildSessionExtensions.kt',
        'android/app/src/debug/java/me/nagaev/veles/delivery/EventLifetime.kt',
    ])('leads the build-type source %s to a case', (file) => {
        expect(named(file)).not.toEqual([]);
    });

    it('takes the first row that matches', () => {
        expect(areaOf(TABLE, `${H}/src/winrt.rs`)?.platform).toBe('windows');
    });
});

describe('expected', () => {
    const seconds: Seconds = {
        start: 20,
        fresh: 12,
        work: { delivery: { windows: 30 }, 'stop-app': { macos: 40 }, copy: { windows: 5 } },
    };
    const of = (cases: string[]) => expected(cases, 'windows', { tests: CASES, seconds });

    it('adds the times, the shared ending once', () => {
        // Both cases have 10 s of fixed waits in their endings; stop-app takes the other platform.
        const got = of(['delivery', 'stop-app']);
        const stop = got.cases[1];
        expect(got.cases[0]).toEqual({ name: 'delivery', seconds: 40, estimate: false });
        expect(stop.estimate).toBe(true);
        expect(got.total).toBe(20 + 40 + stop.seconds - 10);
        // `copy` takes over too, so one more ending is left out.
        expect(of(['delivery', 'stop-app', 'copy']).total).toBe(got.total + 15 - 10);
    });

    it('adds a fresh start and counts an unknown case as an estimate', () => {
        const got = of(['delivery', 'pull']);
        expect(got.cases[1].estimate).toBe(true);
        expect(got.total).toBe(20 + got.cases[0].seconds + got.cases[1].seconds + 12);
    });

    it('adds the rehearsals of long cases only', () => {
        expect(of(['delivery']).rehearsals).toBe(0);
        expect(of(['expired-code']).rehearsals).toBeGreaterThan(0);
    });
});
