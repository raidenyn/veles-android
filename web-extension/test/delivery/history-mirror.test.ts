import { describe, expect, it } from 'vitest';

import { OtpHistory } from '../../src/delivery/history';
import { HistoryMirror } from '../../src/delivery/history-mirror';
import {
    HISTORY_KEY,
    parseHistory,
    serializeHistory,
    type HistoryLock,
    type SessionArea,
} from '../../src/delivery/history-store';
import type { OtpEventRecord } from '../../src/delivery/records';

const PHONE = 'aa'.repeat(16);
const WALL = 1_000_000;

function event(n: number): OtpEventRecord {
    return {
        phoneInstallationId: PHONE,
        eventId: n.toString(16).padStart(32, '0'),
        receiptEpochSeconds: 0n,
        remainingLifetime: 600,
        code: `code-${n}`,
        merchant: '',
        amountMagnitude: 0n,
        amountScale: 0,
        currency: 'THB',
    };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => (resolve = done));
    return { promise, resolve };
}

async function turns(): Promise<void> {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

function setup(initial?: unknown) {
    const data = new Map<string, unknown>(initial === undefined ? [] : [[HISTORY_KEY, initial]]);
    const calls: string[] = [];
    const holds: { get?: Promise<void>; set?: Promise<void> } = {};
    const failures = { get: false, set: false, lock: null as Error | null };
    const area: SessionArea = {
        async get(key) {
            calls.push('get');
            await holds.get;
            if (failures.get) throw new Error('read');
            return data.has(key) ? { [key]: data.get(key) } : {};
        },
        async set(items) {
            calls.push('set');
            await holds.set;
            if (failures.set) throw new Error('write');
            for (const [key, value] of Object.entries(items)) data.set(key, value);
        },
        async remove(key) {
            calls.push('remove');
            data.delete(key);
        },
    };
    const lock: HistoryLock = async (operation) => {
        if (failures.lock !== null) throw failures.lock;
        return operation();
    };
    let mirror: HistoryMirror | null = null;
    const history = new OtpHistory({
        monotonic: () => 0,
        wall: () => WALL,
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        onChange: () => mirror?.changed(),
    });
    mirror = new HistoryMirror({
        area,
        lock,
        notify: () => calls.push('notify'),
        history,
        wall: () => WALL,
    });
    const add = (n: number) => history.merge(history.begin(PHONE), [event(n)]);
    const phones = async () => new Set([PHONE]);
    const stored = () =>
        parseHistory(data.get(HISTORY_KEY))?.entries.map((each) => each.event.code) ?? null;
    return { area, data, calls, holds, failures, history, mirror, add, phones, stored };
}

function saved(...numbers: number[]): unknown {
    return JSON.parse(
        JSON.stringify(
            serializeHistory({
                highestWall: WALL,
                entries: numbers.map((n) => ({ event: event(n), wallExpiry: WALL + 1_000 })),
            }),
        ),
    );
}

describe('HistoryMirror', () => {
    it('writes nothing before the load ended and once after it', async () => {
        const s = setup(saved(1));
        const hold = deferred();
        s.holds.get = hold.promise;

        const load = s.mirror.load(s.phones);
        s.add(2);
        await turns();
        expect(s.calls).toEqual(['get']);
        hold.resolve();
        await load;

        expect(s.calls).toEqual(['get', 'set', 'notify']);
        expect(s.stored()).toEqual(['code-2', 'code-1']);
    });

    it('lets a clear during the load reach the store', async () => {
        const s = setup(saved(1));
        const hold = deferred();
        const load = s.mirror.load(async () => {
            await hold.promise;
            return new Set([PHONE]);
        });
        await turns();

        s.history.clear();
        hold.resolve();
        await load;

        expect(s.data.has(HISTORY_KEY)).toBe(false);
        expect(s.history.entries()).toEqual([]);
    });

    it('drops events of phones it is not told about', async () => {
        const s = setup(saved(1));

        await s.mirror.load(async () => new Set<string>());

        expect(s.data.has(HISTORY_KEY)).toBe(false);
    });

    it('treats a failed phone read as no known phone', async () => {
        const s = setup(saved(1));

        await s.mirror.load(() => Promise.reject(new Error('trust')));

        expect(s.history.entries()).toEqual([]);
        expect(s.data.has(HISTORY_KEY)).toBe(false);
    });

    it('joins changes made during a write into one more write', async () => {
        const s = setup();
        await s.mirror.load(s.phones);
        s.calls.length = 0;
        const hold = deferred();
        s.holds.set = hold.promise;

        s.add(1);
        await turns();
        s.add(2);
        s.add(3);
        s.add(4);
        s.holds.set = undefined;
        hold.resolve();
        await turns();

        expect(s.calls.filter((call) => call === 'set')).toHaveLength(2);
        expect(s.stored()).toHaveLength(4);
    });

    it('removes the key for an empty history', async () => {
        const s = setup();
        await s.mirror.load(s.phones);
        s.add(1);
        await turns();
        s.calls.length = 0;

        s.history.clear();
        await turns();

        expect(s.calls).toEqual(['remove', 'notify']);
    });

    it('tries to remove the key once after a failed write and goes on', async () => {
        const s = setup();
        await s.mirror.load(s.phones);
        s.calls.length = 0;
        s.failures.set = true;

        s.add(1);
        await turns();
        expect(s.calls).toEqual(['set', 'remove', 'notify']);
        s.failures.set = false;
        s.add(2);
        await turns();

        expect(s.stored()).toHaveLength(2);
    });

    it('treats a failed read as nothing stored', async () => {
        const s = setup(saved(1));
        s.failures.get = true;

        await s.mirror.load(s.phones);

        expect(s.calls).toEqual(['get', 'remove', 'notify']);
    });

    it('does not count a lock that was taken as a failure', async () => {
        const s = setup();
        await s.mirror.load(s.phones);
        s.calls.length = 0;
        s.failures.lock = new DOMException('stolen', 'AbortError');

        s.add(1);
        await turns();

        expect(s.calls).toEqual(['notify']);
    });

    it('leaves the store alone after stop', async () => {
        const s = setup(saved(1));
        const hold = deferred();
        s.holds.get = hold.promise;
        const load = s.mirror.load(s.phones);

        s.mirror.stop();
        s.add(2);
        hold.resolve();
        await load;

        expect(s.calls).toEqual(['get']);
        expect(s.stored()).toEqual(['code-1']);
    });
});
