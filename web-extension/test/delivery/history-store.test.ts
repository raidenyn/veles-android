import { describe, expect, it } from 'vitest';

import {
    HISTORY_KEY,
    parseHistory,
    readLive,
    serializeHistory,
    sweep,
    writeHistory,
    type HistorySnapshot,
    type SessionArea,
    type StoredEntry,
} from '../../src/delivery/history-store';
import type { OtpEventRecord } from '../../src/delivery/records';

const PHONE = 'aa'.repeat(16);

function event(n: number, extra: Partial<OtpEventRecord> = {}): OtpEventRecord {
    return {
        phoneInstallationId: PHONE,
        eventId: n.toString(16).padStart(32, '0'),
        receiptEpochSeconds: 2n ** 63n,
        remainingLifetime: 600,
        code: '00A1B2',
        merchant: 'ร้าน "A" <b>',
        amountMagnitude: 2n ** 60n,
        amountScale: 2,
        currency: 'THB',
        ...extra,
    };
}

function entry(n: number, wallExpiry: number): StoredEntry {
    return { event: event(n), wallExpiry };
}

function snapshot(highestWall: number, ...entries: StoredEntry[]): HistorySnapshot {
    return { highestWall, entries };
}

/** The stored form after the JSON round trip that Chrome applies. */
function stored(value: HistorySnapshot): Record<string, unknown> {
    return JSON.parse(JSON.stringify(serializeHistory(value))) as Record<string, unknown>;
}

function memoryArea(
    initial?: unknown,
): SessionArea & { data: Map<string, unknown>; log: string[] } {
    const data = new Map<string, unknown>(initial === undefined ? [] : [[HISTORY_KEY, initial]]);
    const log: string[] = [];
    return {
        data,
        log,
        async get(key) {
            return data.has(key) ? { [key]: data.get(key) } : {};
        },
        async set(items) {
            log.push('set');
            for (const [key, value] of Object.entries(items)) data.set(key, value);
        },
        async remove(key) {
            log.push('remove');
            data.delete(key);
        },
    };
}

type Path = (value: {
    highestWall: unknown;
    version: unknown;
    entries: { wallExpiry: unknown; event: Record<string, unknown> }[];
}) => void;

function damaged(change: Path): unknown {
    const value = stored(snapshot(1_000, entry(1, 2_000))) as unknown as Parameters<Path>[0];
    change(value);
    return value;
}

describe('stored history', () => {
    it.each([1, 5])('round trips %i entries with bigint fields', (count) => {
        const value = snapshot(
            1_000,
            ...Array.from({ length: count }, (_, i) => entry(i + 1, 2_000 + i)),
        );

        expect(parseHistory(stored(value))).toEqual(value);
    });

    const bad: [string, unknown][] = [
        ['a string', 'x'],
        ['null', null],
        ['an extra top field', damaged((v) => Object.assign(v, { extra: 1 }))],
        ['a missing top field', damaged((v) => delete (v as { version?: unknown }).version)],
        ['version 2', damaged((v) => (v.version = 2))],
        ['an extra entry field', damaged((v) => Object.assign(v.entries[0], { extra: 1 }))],
        ['a missing entry field', damaged((v) => delete v.entries[0].wallExpiry)],
        ['an extra event field', damaged((v) => (v.entries[0].event.extra = 1))],
        ['a missing event field', damaged((v) => delete v.entries[0].event.code)],
        ['six entries', stored(snapshot(1_000, ...[1, 2, 3, 4, 5, 6].map((n) => entry(n, 2_000))))],
        ['a repeated id', stored(snapshot(1_000, entry(1, 2_000), entry(1, 3_000)))],
        ['a short phone id', damaged((v) => (v.entries[0].event.phoneInstallationId = 'aa'))],
        ['an upper case event id', damaged((v) => (v.entries[0].event.eventId = 'AB'.repeat(16)))],
        ['a negative bigint', damaged((v) => (v.entries[0].event.receiptEpochSeconds = '-1'))],
        ['a padded bigint', damaged((v) => (v.entries[0].event.amountMagnitude = '01'))],
        ['a fraction bigint', damaged((v) => (v.entries[0].event.amountMagnitude = '1.0'))],
        ['an empty bigint', damaged((v) => (v.entries[0].event.amountMagnitude = ''))],
        ['2^64', damaged((v) => (v.entries[0].event.amountMagnitude = (2n ** 64n).toString()))],
        ['lifetime 601', damaged((v) => (v.entries[0].event.remainingLifetime = 601))],
        ['lifetime 1.5', damaged((v) => (v.entries[0].event.remainingLifetime = 1.5))],
        ['an empty code', damaged((v) => (v.entries[0].event.code = ''))],
        ['a long code', damaged((v) => (v.entries[0].event.code = 'x'.repeat(17)))],
        ['a long merchant', damaged((v) => (v.entries[0].event.merchant = 'x'.repeat(65)))],
        ['a control character in code', damaged((v) => (v.entries[0].event.code = 'a\n'))],
        [
            'a control character in merchant',
            damaged((v) => (v.entries[0].event.merchant = '\u007f')),
        ],
        ['scale 9', damaged((v) => (v.entries[0].event.amountScale = 9))],
        ['currency thb', damaged((v) => (v.entries[0].event.currency = 'thb'))],
        ['a negative expiry', damaged((v) => (v.entries[0].wallExpiry = -1))],
        ['a fraction wall', damaged((v) => (v.highestWall = 0.5))],
        ['an expiry past the bound', damaged((v) => (v.entries[0].wallExpiry = 601_001))],
    ];

    it.each(bad)('rejects %s', (_name, value) => {
        expect(parseHistory(value)).toBeNull();
    });

    it('accepts an expiry at the bound', () => {
        expect(parseHistory(damaged((v) => (v.entries[0].wallExpiry = 601_000)))).not.toBeNull();
    });
});

describe('sweep', () => {
    it('drops entries at their expiry and reports the earliest', () => {
        const result = sweep(snapshot(50, entry(1, 100), entry(2, 200)), 100);

        expect(result.live?.entries).toEqual([entry(2, 200)]);
        expect(result.live?.highestWall).toBe(100);
        expect(result.count).toBe(1);
        expect(result.earliest).toBe(200);
    });

    it('keeps everything for a small step back and nothing for a large one', () => {
        const value = snapshot(10_000, entry(1, 20_000));

        expect(sweep(value, 8_000).count).toBe(1);
        expect(sweep(value, 8_000).live?.highestWall).toBe(10_000);
        expect(sweep(value, 7_999)).toEqual({ live: null, count: 0, earliest: null });
    });

    it('reports nothing live', () => {
        expect(sweep(null, 1)).toEqual({ live: null, count: 0, earliest: null });
        expect(sweep(snapshot(0, entry(1, 1)), 1)).toEqual({
            live: null,
            count: 0,
            earliest: null,
        });
    });
});

describe('readLive and writeHistory', () => {
    it.each([
        ['a malformed value', 'broken'],
        ['nothing live', stored(snapshot(0, entry(1, 100)))],
    ])('removes the key for %s', async (_name, value) => {
        const area = memoryArea(value);

        expect((await readLive(area, 500)).count).toBe(0);
        expect(area.log).toEqual(['remove']);
    });

    it('rewrites only when the sweep dropped entries', async () => {
        const value = stored(snapshot(0, entry(1, 100), entry(2, 900)));
        const area = memoryArea(value);

        expect((await readLive(area, 50)).count).toBe(2);
        expect(area.log).toEqual([]);
        expect((await readLive(area, 500)).count).toBe(1);
        expect(area.log).toEqual(['set']);
        expect(parseHistory(area.data.get(HISTORY_KEY))?.entries).toHaveLength(1);
    });

    it('writes nothing for an absent key', async () => {
        const area = memoryArea();

        expect((await readLive(area, 1)).count).toBe(0);
        expect(area.log).toEqual([]);
    });

    it('removes the key for an empty history', async () => {
        const area = memoryArea(stored(snapshot(0, entry(1, 100))));

        await writeHistory(area, snapshot(5));

        expect(area.log).toEqual(['remove']);
    });
});
