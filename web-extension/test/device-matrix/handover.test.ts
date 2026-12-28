import type { Page } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';

import type { Browser } from './browser.ts';
import { judge } from './judge.ts';
import { Run, type Handed } from './steps.ts';
import { TapReports } from './tap-reports.ts';
import type { LogEntry } from './tap.ts';
import type { Clock } from './waits.ts';

const H = 'c000000000000001';
const RECORD = 'c2VjcmV0LXJlY29yZA==';

const out = (type: string, id: string, fields: object = {}, port = 2): LogEntry => ({
    at: 0,
    port,
    dir: 'out',
    by: 'page',
    data: {
        envelope_version: 1,
        type,
        request_id: id,
        ...(type === 'hello' ? { api_versions: [1] } : { api_version: 1 }),
        ...fields,
    },
});

const event = (type: string, fields: object, port = 2): LogEntry => ({
    at: 0,
    port,
    dir: 'in',
    by: 'chrome',
    data: { envelope_version: 1, api_version: 1, type, ...fields },
});

const mark = (dir: 'open' | 'end', port: number): LogEntry => ({
    at: 0,
    port,
    dir,
    by: 'tap',
    data: null,
});

const session = (port: number): LogEntry[] => [
    mark('open', port),
    out('hello', 'h', {}, port),
    event(
        'ready',
        {
            request_id: 'h',
            bridge_version: 'v',
            platform: 'windows',
            capabilities: ['veles_record_v1'],
        },
        port,
    ),
    out('connect', 'c', { platform_hint: 'winrt:address' }, port),
    event('connected', { request_id: 'c', connection_handle: H }, port),
    out('send', 's', { connection_handle: H, record_base64: RECORD }, port),
    event('sent', { request_id: 's' }, port),
];

function fakePage() {
    return { isClosed: () => false, close: vi.fn(async () => undefined) } as unknown as Page;
}

/** A run with a page that the tap reports from, as after a case. */
function setup(entries: LogEntry[], handed?: Handed) {
    let now = 0;
    const clock: Clock = { now: () => now, sleep: async (ms) => void (now += ms) };
    const opened: Page[] = [];
    const browser = {
        extensionId: 'id',
        context: {
            newPage: async () => {
                const page = Object.assign(fakePage(), { goto: async () => undefined });
                opened.push(page);
                return page;
            },
            pages: () => [],
        },
    } as unknown as Browser;
    const taps = new TapReports();
    const run = new Run(
        browser,
        { output: '', tap: true, fakeHost: false },
        { clock, taps, handed },
    );
    return { run, opened, taps, entries };
}

/** A run after its case: one open page whose tap reported these entries. */
async function after(entries: LogEntry[]): Promise<Run> {
    const { run } = setup([]);
    await run.steps([{ do: 'open' }]);
    const page = run.page;
    const record = run as unknown as { record(page: Page, entry: LogEntry): void };
    for (const entry of entries) record.record(page, entry);
    return run;
}

const handed = (run: Run): Handed => {
    const given = run.handOver('before');
    if (typeof given === 'string') throw new Error(given);
    return given;
};

const TWO_PORTS = [...session(1), mark('end', 1), ...session(2)];
const OTHER_RECORD = TWO_PORTS.map((entry, index) =>
    index === 5 ? out('send', 's', { connection_handle: H, record_base64: 'b3RoZXI=' }, 1) : entry,
);

describe('a hand-over', () => {
    it('gives the open port as number 1 and leaves out the ended one', async () => {
        const given = handed(await after(OTHER_RECORD));
        expect(given.entries).toHaveLength(session(1).length);
        expect(new Set(given.entries.map((entry) => entry.port))).toEqual(new Set([1]));
        expect(given.entries[0].dir).toBe('open');
        expect(given.localPort).toBe(2);
    });

    it('opens no page for the first open step, and one for a later newTab', async () => {
        const given = handed(await after(OTHER_RECORD));
        const { run, opened } = setup([], given);
        await run.steps([{ do: 'open' }], { last: false });
        expect(opened).toHaveLength(0);
        expect(run.page).toBe(given.page);
        await run.steps([{ do: 'newTab' }]);
        expect(opened).toHaveLength(1);
    });

    it('starts the log with what it carries, and takes later reports of the page', async () => {
        const given = handed(await after(OTHER_RECORD));
        const { run } = setup([], given);
        expect(run.entries[0].data).toEqual({ carried: 'before' });
        expect(run.entries).toHaveLength(given.entries.length + 1);
        expect(run.portCount).toBe(1);
        const record = run as unknown as { record(page: Page, entry: LogEntry): void };
        record.record(given.page, mark('end', 2));
        record.record(fakePage(), mark('open', 1));
        expect(run.entries.slice(-2).map((entry) => entry.port)).toEqual([1, 2]);
    });

    it('lets no message from before answer a wait', async () => {
        const { run } = setup([], handed(await after(OTHER_RECORD)));
        const wait = run.steps([{ do: 'event', type: 'connected', timeout: 1_000 }]);
        await expect(wait).rejects.toThrow('did not happen');
    });

    it('finds a record that was sent in the case before', async () => {
        const { run } = setup([], handed(await after(OTHER_RECORD)));
        const record = run as unknown as { record(page: Page, entry: LogEntry): void };
        record.record(run.page, out('send', 's2', { connection_handle: H, record_base64: RECORD }));
        expect(judge(run.entries).repeatedSends).not.toEqual([]);
    });

    it.each<[string, (run: Run) => Promise<unknown> | unknown, LogEntry[]]>([
        ['two pages', (run) => run.steps([{ do: 'newTab' }]), OTHER_RECORD],
        ['no open port', () => undefined, [...session(1), mark('end', 1)]],
        ['an unanswered request', () => undefined, session(1).slice(0, -1)],
    ])('gives a reason with %s', async (_, more, entries) => {
        const run = await after(entries);
        await more(run);
        expect(typeof run.handOver('before')).toBe('string');
    });

    it('keeps the codes and names of the case before hidden', async () => {
        const run = await after(OTHER_RECORD);
        run.secrets.add('123456');
        expect([...handed(run).secrets]).toContain('123456');
        const { run: next } = setup([], handed(await after(OTHER_RECORD)));
        expect(next.secrets).toEqual(new Set());
    });

    it('takes the page from the run that gave it', async () => {
        const run = await after(OTHER_RECORD);
        const given = handed(run);
        await run.cleanUp();
        expect(given.page.close).not.toHaveBeenCalled();
    });
});

describe('steps in two parts', () => {
    it('is completed only after the last part, and counts the steps on', async () => {
        const { run } = setup([]);
        await run.steps([{ do: 'open' }], { last: false });
        expect(run.completed).toBe(false);
        await run.steps([{ do: 'mark', text: 'end' }]);
        expect(run.completed).toBe(true);
        expect(run.durations.map((one) => one.step)).toEqual([1, 2]);
    });

    it('is completed when the case handed its page on', () => {
        const { run } = setup([]);
        run.markHanded();
        expect(run.completed).toBe(true);
    });
});
