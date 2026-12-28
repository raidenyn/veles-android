import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    caseRunner,
    clock,
    countsAll,
    gate,
    makeFolder,
    mayHandOn,
    sessionRecord,
    newRun,
    noted,
    notReady,
    reachable,
    restore,
    type Session,
} from './case-run.ts';
import type { Case } from './case.ts';
import { fileStore } from './rehearsal.ts';
import type { Run } from './steps.ts';
import { TapReports } from './tap-reports.ts';

const temporary = () => mkdtempSync(join(tmpdir(), 'case-run-'));
const load = (name: string): Case =>
    JSON.parse(readFileSync(join(import.meta.dirname, 'cases', `${name}.json`), 'utf8')) as Case;

const made = (parts: Record<string, unknown> = {}) =>
    ({
        options: { output: 'out', tap: false, fakeHost: false, casePaths: ['a', 'b'], flags: [] },
        loaded: null,
        cases: [],
        taps: new TapReports(),
        ids: new Map(),
        pending: new Map(),
        ...parts,
    }) as unknown as Session;

afterEach(() => {
    vi.unstubAllEnvs();
    clock.resume();
});

describe('newRun', () => {
    it('writes into the folder of its case', async () => {
        const session = made({ browser: { context: {}, extensionId: 'id' } });
        const run = await newRun(session, { output: 'out/a' });
        expect(run.output).toBe('out/a');
    });
});

describe('makeFolder', () => {
    const options = (output: string, rehearsal: boolean) =>
        ({ output, rehearsal, casePaths: ['a.json', 'b.json'] }) as unknown as Session['options'];

    it.each([false, true])('refuses a folder with records (rehearsal %s)', async (rehearsal) => {
        for (const record of ['session.json', join('a', 'judgement.json')]) {
            const output = temporary();
            await makeFolder(options(output, false), 'a');
            writeFileSync(join(output, record), '{}');
            await expect(makeFolder(options(output, rehearsal), 'a')).rejects.toThrow('records');
        }
    });

    // The gate prints one rehearsal folder, so it must serve again, and then the real run.
    it('gives the record of a rehearsed session another name than evidence', () => {
        expect(sessionRecord(options('out', false))).toBe(join('out', 'session.json'));
        expect(sessionRecord(options('out', true))).toBe(join('out', 'rehearsal-session.json'));
    });

    it('takes a folder that holds a rehearsal only', async () => {
        const output = temporary();
        await makeFolder(options(output, true), 'a');
        writeFileSync(join(output, 'a', 'rehearsal.json'), '{}');
        expect(await makeFolder(options(output, false), 'a')).toBe(join(output, 'a'));
    });
});

describe('gate', () => {
    const long = (name: string) => ({
        name,
        path: `${name}.json`,
        text: '{}',
        test: load('stop-app'),
    });
    const run = {} as Run;

    it('names every long case without a rehearsal and one command for them', async () => {
        vi.stubEnv('VELES_BROWSER_CDP', 'http://127.0.0.1:1');
        vi.stubEnv('XDG_STATE_HOME', temporary());
        const session = made({ cases: [long('one'), long('two')] });
        await expect(gate(session, run)).rejects.toThrow(
            /^one, two: .*npm run device-matrix -- one\.json two\.json out-rehearsal/,
        );
        session.options.rehearsal = true;
        await expect(gate(session, run)).resolves.toBeUndefined();
    });
});

describe('notReady', () => {
    const page = (text: string, rows: string[]) => ({
        innerText: async () => text,
        locator: () => ({ allInnerTexts: async () => rows }),
    });
    const running = (open: unknown) => ({ openPage: () => open, entries: [] }) as unknown as Run;

    it('names an open change of the case', async () => {
        const session = made({ attached: { opposites: { open: () => [{ do: 'phone' }] } } });
        expect(await notReady(session, running(null))).toBe('a change of the case is still open');
    });

    it.each<[string, unknown]>([
        ['no connector page is open', null],
        ['the page does not show that the connector is ready', page('Starting', [])],
        ['a phone is not connected', page('Connector ready.', ['A Connected', 'B Not connected'])],
    ])('says that %s', async (why, open) => {
        expect(await notReady(made(), running(open))).toBe(why);
    });
});

describe('reachable', () => {
    const browser = (connected: boolean | null) => ({
        context: {
            browser: () => (connected === null ? null : { isConnected: () => connected }),
        },
    });

    it('stops the session when the browser is gone', () => {
        expect(() => reachable(made({ browser: browser(false) }))).toThrow('cannot be reached');
    });

    it.each([true, null])('goes on with a browser that answers (%s)', (connected) => {
        expect(() => reachable(made({ browser: browser(connected) }))).not.toThrow();
    });
});

describe('noted', () => {
    it('keeps what went wrong as a problem of the case and goes on', async () => {
        const problems: string[] = [];
        expect(await noted(problems, Promise.reject(new Error('adb failed')))).toBeNull();
        expect(await noted(problems, Promise.resolve(3))).toBe(3);
        expect(problems).toEqual(['adb failed']);
    });
});

describe('mayHandOn', () => {
    it('keeps the page of a case that already went wrong from the next one', () => {
        expect(mayHandOn(true, [])).toBe(true);
        expect(mayHandOn(true, ['adb failed'])).toBe(false);
        expect(mayHandOn(false, [])).toBe(false);
    });
});

describe('countsAll', () => {
    const phones = { a: { serial: 'one' }, b: { serial: 'two' } };
    const session = made({ loaded: { platform: 'windows', config: { phones, computers: {} } } });

    it('refuses a rehearsal that ran a file which is not counted', () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const test = load('delivery');
        expect(countsAll(session, test, ['steps/codes.ts'])).toBe(true);
        expect(countsAll(session, test, ['phone-actions/burst.ts'])).toBe(false);
        vi.restoreAllMocks();
    });
});

describe('settleEnding', () => {
    it.each([true, false])('writes the ending into the record (clean %s)', async (clean) => {
        const output = temporary();
        const session = made({ pending: new Map([['a', { own: true }]]) });
        session.options.output = output;
        await makeFolder(session.options, 'a');
        writeFileSync(join(output, 'a', 'judgement.json'), '{"clean": false}');
        await caseRunner(session).settleEnding('a', { in: 'b', clean });
        const record = JSON.parse(readFileSync(join(output, 'a', 'judgement.json'), 'utf8'));
        expect(record).toEqual({ clean, ending: { in: 'b', clean } });
    });

    it.each([true, false])('keeps a waiting rehearsal after a clean ending (%s)', async (clean) => {
        vi.stubEnv('XDG_STATE_HOME', temporary());
        const rehearsal = { id: 'setup-1', ran: [] };
        const session = made({ pending: new Map([['a', { own: true, rehearsal }]]) });
        session.options.rehearsal = true;
        await caseRunner(session).settleEnding('a', { in: 'b', clean });
        expect(await fileStore(process.env, temporary()).has('setup-1')).toBe(clean);
    });
});

describe('restore', () => {
    it('puts the changes back after a stop', async () => {
        const restored: string[] = [];
        const opposites = {
            restore: async () => {
                await clock.sleep(0);
                restored.push('done');
                return [];
            },
        };
        const phone = { settled: async () => undefined };
        const session = made({ attached: { phones: { a: phone, b: phone }, opposites } });
        clock.stop();
        expect(await restore(session)).toEqual([]);
        expect(restored).toEqual(['done']);
    });
});
