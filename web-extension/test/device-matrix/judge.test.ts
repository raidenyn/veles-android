import { describe, expect, it } from 'vitest';

import { isClean, judge, redact, replayIndexes, verdict, withHint } from './judge';
import type { LogEntry } from './tap';

const H = 'c000000000000001';
const HINT = 'winrt:secret-address';
const RECORD = 'c2VjcmV0LXJlY29yZA==';

type Step = [at: number, dir: LogEntry['dir'], data: unknown, by?: LogEntry['by'], port?: number];

const log = (...steps: Step[]): LogEntry[] =>
    steps.map(([at, dir, data, by = 'page', port = 1]) => ({ at, port, dir, by, data }));

const post = (at: number, type: string, id: string, fields: object = {}): Step => [
    at,
    'out',
    {
        envelope_version: 1,
        type,
        request_id: id,
        ...(type === 'hello' ? { api_versions: [1] } : { api_version: 1 }),
        ...fields,
    },
];

const event = (at: number, type: string, fields: object = {}): Step => [
    at,
    'in',
    { envelope_version: 1, api_version: 1, type, ...fields },
    'chrome',
];

const ready = (at = 0): Step[] => [
    post(at, 'hello', 'h'),
    event(at, 'ready', {
        request_id: 'h',
        bridge_version: 'v',
        platform: 'windows',
        capabilities: ['veles_record_v1'],
    }),
];

const error = (at: number, id: string, code = 'connect_failed'): Step =>
    event(at, 'error', { request_id: id, code, recoverability: 'retryable', stage: 'connect' });

const link = (at: number, id: string, fields: object = { platform_hint: HINT }): Step[] => [
    post(at, 'connect', id, fields),
    event(at, 'connected', { request_id: id, connection_handle: H }),
];

const send = (at: number, id: string): Step =>
    post(at, 'send', id, { connection_handle: H, record_base64: RECORD });

const empty = {
    violations: [],
    crossed: [],
    unfinished: [],
    openAtEnd: [],
    endedTwice: [],
    repeatedSends: [],
    beforeReady: [],
    connectWaits: [],
};

describe('device-matrix judge', () => {
    it('finds nothing in a good log', () => {
        const judgement = judge(
            log(
                ...ready(),
                ...link(10, 'c'),
                send(20, 's'),
                event(21, 'sent', {
                    request_id: 's',
                    connection_handle: H,
                }),
            ),
        );

        expect(judgement).toEqual(empty);
        expect(isClean(judgement)).toBe(true);
    });

    it('reports a request without an end on a port that lives on', () => {
        const judgement = judge(log(...ready(), post(1, 'connect', 'c', { platform_hint: HINT })));

        expect(judgement.unfinished).toEqual([2]);
        expect(isClean(judgement)).toBe(false);
    });

    it.each(['chrome', 'page', 'tap', 'driver'] as const)(
        'takes the same request as open at the end when %s ended the port',
        (by) => {
            const judgement = judge(
                log(...ready(), post(1, 'connect', 'c', { platform_hint: HINT }), [
                    2,
                    'end',
                    null,
                    by,
                ]),
            );

            expect(judgement.openAtEnd).toEqual([2]);
            expect(judgement.unfinished).toEqual([]);
            expect(isClean(judgement)).toBe(true);
        },
    );

    it('reports a second terminal event', () => {
        const judgement = judge(log(...ready(), ...link(1, 'c'), error(2, 'c')));

        expect(judgement.endedTwice).toEqual([4]);
    });

    it('reports the same record sent twice, also on two ports', () => {
        const second = log(...ready(), ...link(10, 'c'), send(20, 's')).map((entry) => ({
            ...entry,
            port: 2,
        }));
        const judgement = judge([...log(...ready(), ...link(10, 'c'), send(20, 's')), ...second]);

        expect(judgement.repeatedSends).toEqual([9]);
    });

    it('reports Bluetooth work before ready', () => {
        const judgement = judge(
            log(post(0, 'hello', 'h'), post(1, 'connect', 'c', { platform_hint: HINT })),
        );

        expect(judgement.beforeReady).toEqual([1]);
    });

    const dropped = [
        ...ready(),
        ...link(1, 'c'),
        event(100, 'disconnected', { connection_handle: H }),
    ];
    const answered = (at: number): Step[] => [send(at, 's'), error(at + 5, 's', 'unknown_handle')];

    it('takes a post that crossed the end of its handle as no violation', () => {
        const judgement = judge(log(...dropped, ...answered(200)));

        expect(judgement.crossed).toEqual([5]);
        expect(judgement.violations).toEqual([]);
        expect(isClean(judgement)).toBe(true);
    });

    it('reports the same post without an answer, or a late one', () => {
        const silent = judge(log(...dropped, send(200, 's')));
        const late = judge(log(...dropped, ...answered(400)));

        for (const judgement of [silent, late]) {
            expect(judgement.crossed).toEqual([]);
            expect(judgement.violations).toEqual([
                { kind: 'handle', type: 'send', detail: 'connection handle is unknown or ended' },
            ]);
        }
    });

    const retry = (at: number, id: string): Step =>
        post(at, 'connect', id, { platform_hint: HINT });

    it('measures the wait before each try from the loss or the end of the last try', () => {
        const judgement = judge(
            log(
                ...ready(),
                ...link(0, 'c'),
                event(0, 'disconnected', { connection_handle: H }),
                retry(1000, 'r1'),
                error(6000, 'r1'),
                retry(8000, 'r2'),
                error(28_000, 'r2'),
                retry(32_000, 'r3'),
                error(33_000, 'r3'),
            ),
        );

        expect(judgement.connectWaits).toEqual([{ target: 'target-1', waits: [1000, 2000, 4000] }]);
    });

    it('counts the repeats after busy as one try', () => {
        const judgement = judge(
            log(
                ...ready(),
                ...link(0, 'c'),
                event(0, 'disconnected', { connection_handle: H }),
                retry(1000, 'r1'),
                error(6000, 'r1'),
                retry(8000, 'r2'),
                error(8100, 'r2', 'busy'),
                retry(9000, 'b1'),
                error(9100, 'b1', 'busy'),
                retry(10_000, 'b2'),
                error(10_100, 'b2', 'busy'),
                retry(11_000, 'b3'),
                error(28_000, 'b3'),
                retry(32_000, 'r3'),
                error(33_000, 'r3'),
            ),
        );

        expect(judgement.connectWaits[0].waits).toEqual([1000, 2000, 4000]);
    });

    it('does not take an entry of a control as a host event', () => {
        const judgement = judge(
            log(...ready(), post(1, 'connect', 'c', { platform_hint: HINT }), [
                2,
                'control',
                { control: 'replay', event: { type: 'connected', request_id: 'c' } },
                'tap',
            ]),
        );

        expect(judgement.unfinished).toEqual([2]);
    });
});

describe('device-matrix redaction', () => {
    const raw = log(
        ...ready(),
        post(1, 'start_scan', 'a', { service_uuid: 'x' }),
        event(2, 'scan_state', { request_id: 'a', scan_handle: 'a'.repeat(16), status: 'started' }),
        event(3, 'device_found', {
            scan_handle: 'a'.repeat(16),
            device_handle: 'b'.repeat(16),
            label: 'Secret phone',
            platform_hint: HINT,
            advertisement: 'YWR2ZXJ0',
        }),
        ...link(4, 'c'),
        send(5, 's'),
        send(6, 't'),
        event(7, 'message', { connection_handle: H, record_base64: RECORD }),
        [8, 'page', ['Fingerprint AB12-CD34', 'Secret phone']],
        [9, 'page', ['Could not reach Secret phone at winrt:secret-address']],
        [10, 'end', 'lost Secret phone', 'chrome'],
    );
    const secrets = ['Secret phone', 'AB12-CD34'];

    it('keeps no label, address, handle, record or named text', () => {
        const text = JSON.stringify(redact(raw, secrets));

        for (const secret of [
            ...secrets,
            HINT,
            H,
            'a'.repeat(16),
            'b'.repeat(16),
            RECORD,
            'YWR2ZXJ0',
        ]) {
            expect(text).not.toContain(secret);
        }
        expect(text).toContain('connection-1');
    });

    it('keeps no key fingerprint or installation id that a page shows', () => {
        const fingerprint = 'a1'.repeat(32);
        const id = 'b2'.repeat(16);
        const text = JSON.stringify(
            redact(log([0, 'page', [`Peer fingerprint: ${fingerprint}`, `peer ${id}`]]), []),
        );

        expect(text).not.toContain(fingerprint);
        expect(text).not.toContain(id);
    });

    it('gives the same handle the same alias', () => {
        const stored = redact(raw, secrets);
        const handles = stored
            .map(
                (entry) => (entry.data as { connection_handle?: string } | null)?.connection_handle,
            )
            .filter((value) => value !== undefined);

        expect(new Set(handles)).toEqual(new Set(['connection-1']));
    });

    it('leaves a log that judges the same', () => {
        const before = judge(raw);
        const after = judge(redact(raw, secrets));

        for (const field of [
            'unfinished',
            'openAtEnd',
            'endedTwice',
            'repeatedSends',
            'beforeReady',
            'connectWaits',
        ] as const) {
            expect(after[field]).toEqual(before[field]);
        }
        expect(before.repeatedSends).not.toEqual([]);
    });

    it('changes the address of one stored phone only', () => {
        const stored = {
            peers: [
                { installationId: 'p1', platformHint: 'winrt:old' },
                { installationId: 'p2', platformHint: 'winrt:other' },
            ],
        };

        expect(withHint(stored, 'p1', 'winrt:new')).toEqual({
            peers: [
                { installationId: 'p1', platformHint: 'winrt:new' },
                { installationId: 'p2', platformHint: 'winrt:other' },
            ],
        });
        expect(stored.peers[0].platformHint).toBe('winrt:old');
    });
});

describe('device-matrix judge of a run', () => {
    const CLEANUP: Step = [50, 'action', { cleanup: true }, 'driver', 0];
    const hung = post(1, 'connect', 'c', { platform_hint: HINT });

    it('judges nothing that the driver did while it cleaned up', () => {
        const judgement = judge(log(...ready(), hung, CLEANUP, [51, 'end', null, 'driver']));

        expect(judgement.unfinished).toEqual([2]);
        expect(judgement.openAtEnd).toEqual([]);
    });

    it('takes a post as crossed only when the port ended soon after it', () => {
        const judgement = judge(
            log(
                ...ready(),
                ...link(1, 'c'),
                event(100, 'disconnected', { connection_handle: H }),
                send(200, 's'),
                [5000, 'end', null],
            ),
        );

        expect(judgement.crossed).toEqual([]);
        expect(judgement.violations).toHaveLength(1);
    });

    it('takes a phone found by a search and reached again by its address as one target', () => {
        const device = 'b'.repeat(16);
        const judgement = judge(
            log(
                ...ready(),
                event(1, 'device_found', {
                    scan_handle: 'a'.repeat(16),
                    device_handle: device,
                    label: 'x',
                }),
                post(2, 'connect', 'c', { device_handle: device }),
                event(3, 'connected', {
                    request_id: 'c',
                    connection_handle: H,
                    platform_hint: HINT,
                }),
                event(100, 'disconnected', { connection_handle: H }),
                post(150, 'connect', 'r', { platform_hint: HINT }),
            ),
        );

        expect(judgement.connectWaits).toEqual([{ target: 'target-1', waits: [50] }]);
    });

    it('is clean only for a run that did every step and saw a port', () => {
        const good = judge(log(...ready()));
        const run = { completed: true, ports: 1, expectsNoPort: false };

        expect(verdict(good, run)).toBe(true);
        expect(verdict(good, { ...run, completed: false })).toBe(false);
        expect(verdict(good, { ...run, ports: 0 })).toBe(false);
        expect(verdict(good, { ...run, ports: 0, expectsNoPort: true })).toBe(true);
    });

    it('picks the events to replay by their type, and refuses one that is not there', () => {
        const entries = log(
            event(1, 'scan_state'),
            event(2, 'message', { n: 1 }),
            event(3, 'message', { n: 2 }),
        );

        expect(replayIndexes(entries, 1, 'all')).toEqual([0, 1, 2]);
        expect(replayIndexes(entries, 1, [{ type: 'message', occurrence: 1 }])).toEqual([2]);
        expect(() => replayIndexes(entries, 1, [{ type: 'sent' }])).toThrow('no sent event');
        expect(() => replayIndexes(entries, 2, 'all')).toThrow('no event');
    });

    it('removes the longest of two overlapping names first', () => {
        const text = JSON.stringify(
            redact(log([0, 'page', ['Max Mustermann and Max']]), ['Max', 'Max Mustermann']),
        );

        expect(text).not.toContain('Mustermann');
    });
});
