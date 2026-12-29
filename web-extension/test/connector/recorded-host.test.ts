// The replay host itself, on small made-up records.
import { describe, expect, it } from 'vitest';

import { RecordedRun, handleOf, type Line } from './recorded-host';

const T0 = 1_000_000;
const HINT_A = 'address-1';
const HINT_B = 'address-2';

const line = (at: number, dir: Line['dir'], data: Line['data'], port = 1, by = 'page'): Line => ({
    at: T0 + at,
    port,
    dir,
    by: dir === 'in' || dir === 'end' ? 'chrome' : by,
    data,
});

function opening(port: number, at: number): Line[] {
    return [
        line(at, 'open', {}, port),
        line(at, 'out', { type: 'hello', request_id: 'c1', api_versions: [1] }, port),
        line(
            at + 40,
            'in',
            {
                envelope_version: 1,
                api_version: 1,
                type: 'ready',
                request_id: 'c1',
                bridge_version: `bridge-${port}`,
                platform: 'windows',
                capabilities: ['veles_record_v1'],
            },
            port,
        ),
    ];
}

const connect = (at: number, id: string, hint: string, port = 1): Line =>
    line(at, 'out', { type: 'connect', request_id: id, platform_hint: hint }, port);

const refused = (at: number, id: string, port = 1): Line =>
    line(
        at,
        'in',
        {
            envelope_version: 1,
            api_version: 1,
            type: 'error',
            request_id: id,
            code: 'connect_failed',
            recoverability: 'retryable',
            stage: 'unreachable',
        },
        port,
    );

const connected = (at: number, id: string, n: number, hint: string, port = 1): Line =>
    line(
        at,
        'in',
        {
            envelope_version: 1,
            api_version: 1,
            type: 'connected',
            request_id: id,
            connection_handle: `connection-${n}`,
            platform_hint: hint,
        },
        port,
    );

const errors = (run: RecordedRun) =>
    run.delivered.filter(({ message }) => message.type === 'error');

describe('recorded host', () => {
    it('answers a request that the record does not have as the one that the test names', async () => {
        const record = [
            ...opening(1, 0),
            connect(100, 'c2', HINT_A),
            connect(100, 'c3', HINT_B),
            refused(3100, 'c2'),
            connect(3200, 'c4', HINT_B),
            refused(3700, 'c4'),
            // The first request for the second phone is open for long.
            refused(60_100, 'c3'),
        ];

        const run = await RecordedRun.play('made-up', record, {
            answeredAs: { [`connect ${HINT_A}`]: `connect ${HINT_B}` },
        });
        // Both first connects go out at 5040 ms; the refusal takes 3000, the next try 2000 more.
        await run.until(T0 + 10_500);
        expect(run.posts('connect').filter((each) => each.platform_hint === HINT_A)).toHaveLength(
            2,
        );
        expect(errors(run)).toHaveLength(1);
        // The lent answer keeps its own delay of 500 ms.
        await run.until(T0 + 10_600);
        expect(errors(run)).toHaveLength(2);
        const without = await RecordedRun.play('made-up', record);
        await expect(without.until(T0 + 10_600)).rejects.toThrow('no recorded answer to connect');
    });

    it('answers a request after the recorded delay, also when it comes later', async () => {
        const run = await RecordedRun.play(
            'made-up',
            [
                ...opening(1, 0),
                connect(100, 'c2', HINT_A),
                connect(100, 'c3', HINT_B),
                refused(3100, 'c2'),
            ],
            { staysOpen: [`connect ${HINT_B}`] },
        );
        await run.until(T0 + 7000);
        expect(run.posts('connect')).toHaveLength(2);
        const posted = run.postedAt({ type: 'connect', platform_hint: HINT_A });
        expect(posted).toBeGreaterThan(T0 + 100);
        await run.until(posted + 2999);
        expect(errors(run)).toHaveLength(0);
        await run.until(posted + 3000);
        expect(errors(run)).toHaveLength(1);
    });

    const unanswered = (): Line[] => [
        ...opening(1, 0),
        connect(5000, 'c2', HINT_A),
        connect(5000, 'c3', HINT_B),
        refused(5100, 'c2'),
        connect(6100, 'c4', HINT_A),
    ];

    it('leaves a request open that the record did not answer, when the test says so', async () => {
        const run = await RecordedRun.play('made-up', unanswered(), {
            staysOpen: [`connect ${HINT_B}`, `connect ${HINT_A}`],
        });
        await run.until(T0 + 20_000);
        expect(run.posts('connect')).toHaveLength(3);
        expect(errors(run).map(({ message }) => message.request_id)).toHaveLength(1);
    });

    it('fails for a request that the record does not answer', async () => {
        const started = RecordedRun.play('made-up', unanswered()).then((run) =>
            run.until(T0 + 20_000),
        );
        await expect(started).rejects.toThrow(
            /made-up: the record does not answer connect address-2 on port 1 at \d+ ms/,
        );
    });

    it('fails for a request that the record does not have', async () => {
        const started = RecordedRun.play(
            'made-up',
            [...opening(1, 0), connect(5000, 'c2', HINT_A)],
            { extraHints: ['address-9'], staysOpen: [`connect ${HINT_A}`] },
        ).then((run) => run.until(T0 + 20_000));
        await expect(started).rejects.toThrow(
            /made-up: no recorded answer to connect address-9 on port 1 at \d+ ms/,
        );
    });

    it('ends a link and a port at the recorded time, and gives the next port its own answers', async () => {
        const lines = [
            ...opening(1, 0),
            connect(5000, 'c2', HINT_A),
            connect(5000, 'c3', HINT_B),
            connected(5100, 'c2', 1, HINT_A),
            connected(5100, 'c3', 2, HINT_B),
            line(9000, 'in', {
                envelope_version: 1,
                api_version: 1,
                type: 'disconnected',
                connection_handle: 'connection-1',
            }),
            connect(10_000, 'c4', HINT_A),
            refused(10_100, 'c4'),
            line(10_500, 'end', 'Native host has exited.' as never),
            ...opening(2, 12_000),
            connect(17_000, 'c2', HINT_A, 2),
            connect(17_000, 'c3', HINT_B, 2),
            connected(17_100, 'c2', 3, HINT_A, 2),
            connected(17_100, 'c3', 4, HINT_B, 2),
        ];
        const run = await RecordedRun.play('made-up', lines);
        await run.until(T0 + 8999);
        expect([...run.links.keys()]).toEqual([handleOf('connection-1'), handleOf('connection-2')]);
        await run.until(T0 + 10_499);
        expect(run.fixture.ports).toHaveLength(1);
        await run.until(T0 + 30_000);
        expect(run.fixture.ports).toHaveLength(2);
        expect(run.links.has(handleOf('connection-4'))).toBe(true);
        expect(run.posts('connect')).toHaveLength(5);
    });

    it('finds nothing more once the search is stopped, as a host does', async () => {
        const scan = (at: number, id: string, status: string): Line =>
            line(at, 'in', {
                envelope_version: 1,
                api_version: 1,
                type: 'scan_state',
                request_id: id,
                scan_handle: 'scan-1',
                status,
            });
        const run = await RecordedRun.play('made-up', [
            ...opening(1, 0),
            line(6000, 'out', { type: 'start_scan', request_id: 'c2' }),
            scan(6100, 'c2', 'started'),
            line(8000, 'out', { type: 'stop_scan', request_id: 'c3', scan_handle: 'scan-1' }),
            scan(8100, 'c3', 'stopped'),
            line(9000, 'in', {
                envelope_version: 1,
                api_version: 1,
                type: 'device_found',
                scan_handle: 'scan-1',
                device_handle: 'device-1',
                platform_hint: HINT_A,
                label: 'Phone',
            }),
        ]);
        await run.until(T0 + 1000);
        void run.fixture.app.handleAction({ type: 'stop_scan', handle: handleOf('scan-1') });
        await run.until(T0 + 30_000);
        expect(run.delivered.map(({ message }) => message.type)).not.toContain('device_found');
        expect(run.fixture.view.last.error).toBeNull();
    });

    it('leaves the quiet end without a post', async () => {
        const run = await RecordedRun.play('made-up', [
            ...opening(1, 0),
            connect(5000, 'c2', HINT_A),
            connect(5000, 'c3', HINT_B),
            connected(5100, 'c2', 1, HINT_A),
            connected(5100, 'c3', 2, HINT_B),
        ]);
        await run.until(T0 + 8000);
        const before = run.posts().length;
        await run.until(T0 + 90_000);
        expect(run.posts()).toHaveLength(before);
        expect(before).toBeGreaterThan(0);
    });
});
