import { describe, expect, it } from 'vitest';

import {
    BADGE_OWNER_KEY,
    HistoryBadge,
    stealingLock,
    type HistoryBadgeApi,
    type StealableLocks,
} from '../src/background/history-badge';
import { HISTORY_KEY, parseHistory, serializeHistory } from '../src/delivery/history-store';

const WALL = 1_000_000;

function codes(...expiries: number[]): unknown {
    return JSON.parse(
        JSON.stringify(
            serializeHistory({
                highestWall: WALL,
                entries: expiries.map((expiry, n) => ({
                    wallExpiry: WALL + expiry,
                    event: {
                        phoneInstallationId: 'aa'.repeat(16),
                        eventId: n.toString(16).padStart(32, '0'),
                        receiptEpochSeconds: 0n,
                        remainingLifetime: 600,
                        code: `code-${n}`,
                        merchant: '',
                        amountMagnitude: 0n,
                        amountScale: 0,
                        currency: 'THB',
                    },
                })),
            }),
        ),
    );
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => (resolve = done));
    return { promise, resolve };
}

async function turns(): Promise<void> {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

type Await = 'admit' | 'owner' | 'lock' | 'alarm';

function rig(stored: unknown = codes(100_000, 200_000)) {
    const data: Record<string, unknown> = { [HISTORY_KEY]: stored };
    const badges: [string, string][] = [];
    const alarms: (number | null)[] = [];
    const holds: Partial<Record<Await, Promise<void>>> = {};
    let wall = WALL;
    let admitted = true;
    const api: HistoryBadgeApi = {
        area: {
            get: async (key) => (key in data ? { [key]: data[key] } : {}),
            set: async (items) => {
                if (BADGE_OWNER_KEY in items) await holds.owner;
                Object.assign(data, items);
            },
            remove: async (key) => {
                Reflect.deleteProperty(data, key);
            },
        },
        lock: async (operation) => {
            await holds.lock;
            return operation();
        },
        wall: () => wall,
        setBadge: async (text, title) => {
            badges.push([text, title]);
        },
        setAlarm: async (when) => {
            await holds.alarm;
            alarms.push(when);
        },
    };
    const badge = new HistoryBadge(api);
    const admit = async (): Promise<boolean> => {
        await holds.admit;
        return admitted;
    };
    return {
        badge,
        data,
        badges,
        alarms,
        holds,
        admit,
        revoke: () => {
            admitted = false;
        },
        advance: (ms: number) => {
            wall += ms;
        },
        text: () => badges.at(-1)?.[0],
    };
}

describe('HistoryBadge', () => {
    it.each([
        [codes(1_000, 2_000), '2', 'Veles OTP: 2 recent codes'],
        [codes(1_000), '1', 'Veles OTP: 1 recent code'],
        [codes(), '', 'Veles OTP'],
    ])('shows the count and its title', async (stored, text, title) => {
        const r = rig(stored);

        expect(await r.badge.changed(7, r.admit)).toBe(true);

        expect(r.badges.at(-1)).toEqual([text, title]);
        expect(r.data[BADGE_OWNER_KEY]).toBe(7);
    });

    it.each([
        [100_000, WALL + 100_000],
        [5_000, WALL + 30_000],
    ])('sets the alarm to the earliest expiry but at least 30 s ahead (%i)', async (in_, when) => {
        const r = rig(codes(in_));

        await r.badge.changed(7, r.admit);

        expect(r.alarms).toEqual([when]);
    });

    it('clears the alarm with no live code', async () => {
        const r = rig(codes());
        await r.badge.changed(7, r.admit);

        expect(r.alarms).toEqual([null]);
    });

    it('forgets the tab of a refused message only', async () => {
        const r = rig();
        r.revoke();
        r.data[BADGE_OWNER_KEY] = 7;

        expect(await r.badge.changed(7, r.admit)).toBe(false);
        expect(BADGE_OWNER_KEY in r.data).toBe(false);
        r.data[BADGE_OWNER_KEY] = 8;
        await r.badge.changed(7, r.admit);

        expect(r.data[BADGE_OWNER_KEY]).toBe(8);
        expect(r.badges).toEqual([]);
    });

    it('sweeps and counts on the alarm when a page owns the badge', async () => {
        const r = rig(codes(40_000, 200_000));
        await r.badge.changed(7, r.admit);
        r.advance(50_000);

        await r.badge.expired();

        expect(parseHistory(r.data[HISTORY_KEY])?.entries).toHaveLength(1);
        expect(r.text()).toBe('1');
        expect(r.alarms.at(-1)).toBe(WALL + 200_000);
    });

    it('sweeps on the alarm without a badge when nobody owns it', async () => {
        const r = rig(codes(40_000, 200_000));
        r.advance(50_000);

        await r.badge.expired();

        expect(parseHistory(r.data[HISTORY_KEY])?.entries).toHaveLength(1);
        expect(r.alarms).toEqual([WALL + 200_000]);
        expect(r.badges).toEqual([]);
    });

    it('clears the badge when the owner ends and keeps the codes', async () => {
        const r = rig();
        await r.badge.changed(7, r.admit);

        await r.badge.ended(7);

        expect(r.badges.at(-1)).toEqual(['', 'Veles OTP']);
        expect(BADGE_OWNER_KEY in r.data).toBe(false);
        expect(parseHistory(r.data[HISTORY_KEY])?.entries).toHaveLength(2);
    });

    it('ignores the end of another tab', async () => {
        const r = rig();
        await r.badge.changed(7, r.admit);
        const before = r.badges.length;

        await r.badge.ended(8);

        expect(r.badges).toHaveLength(before);
        expect(r.data[BADGE_OWNER_KEY]).toBe(7);
    });

    it.each(['admit', 'owner', 'lock', 'alarm'] as Await[])(
        'stays empty when the page ends while a change waits for %s',
        async (step) => {
            const r = rig();
            await r.badge.changed(7, r.admit);
            const hold = deferred();
            r.holds[step] = hold.promise;
            const changed = r.badge.changed(7, r.admit);
            await turns();

            r.revoke();
            const ended = r.badge.ended(7);
            hold.resolve();
            await Promise.all([changed, ended]);

            expect(r.text()).toBe('');
            expect(BADGE_OWNER_KEY in r.data).toBe(false);
        },
    );

    it('stays empty when the page ends while the alarm is handled', async () => {
        const r = rig();
        await r.badge.changed(7, r.admit);
        const hold = deferred();
        r.holds.lock = hold.promise;
        const expired = r.badge.expired();
        await turns();

        const ended = r.badge.ended(7);
        hold.resolve();
        await Promise.all([expired, ended]);

        expect(r.text()).toBe('');
    });

    it('shows the count when another tab ends during a change', async () => {
        const r = rig();
        const hold = deferred();
        r.holds.lock = hold.promise;
        const changed = r.badge.changed(7, r.admit);
        await turns();

        const ended = r.badge.ended(8);
        hold.resolve();
        await Promise.all([changed, ended]);

        expect(r.text()).toBe('2');
    });

    it('ends on the newer count after two quick changes', async () => {
        const r = rig(codes(1_000, 2_000));
        const first = r.badge.changed(7, r.admit);
        r.data[HISTORY_KEY] = codes(2_000);
        const second = r.badge.changed(7, r.admit);

        await Promise.all([first, second]);

        expect(r.text()).toBe('1');
    });

    it('removes a damaged store', async () => {
        const r = rig('damaged');

        await r.badge.changed(7, r.admit);

        expect(HISTORY_KEY in r.data).toBe(false);
        expect(r.text()).toBe('');
    });
});

describe('stealingLock', () => {
    function locks(held: boolean) {
        const requests: LockOptions[] = [];
        const impl: StealableLocks = {
            request: (_name, options, callback) => {
                requests.push(options);
                if (!held || options.steal === true) return callback();
                return new Promise((_resolve, reject) => {
                    options.signal?.addEventListener('abort', () =>
                        reject(new DOMException('aborted', 'AbortError')),
                    );
                });
            },
        };
        return { impl, requests };
    }

    function timers() {
        const armed: { fn: () => void; ms: number }[] = [];
        return {
            armed,
            setTimeout: (fn: () => void, ms: number) => armed.push({ fn, ms }),
            clearTimeout: () => undefined,
        };
    }

    it('runs without stealing when the lock is free', async () => {
        const free = locks(false);
        const result = await stealingLock(free.impl, timers())(async () => 'done');

        expect(result).toBe('done');
        expect(free.requests.some((each) => each.steal === true)).toBe(false);
    });

    it('takes a held lock after 2 s and runs once', async () => {
        const held = locks(true);
        const clock = timers();
        let runs = 0;
        const result = stealingLock(held.impl, clock)(async () => ++runs);
        await turns();

        expect(clock.armed.map((each) => each.ms)).toEqual([2_000]);
        expect(runs).toBe(0);
        clock.armed[0].fn();

        expect(await result).toBe(1);
        expect(held.requests.at(-1)?.steal).toBe(true);
        expect(runs).toBe(1);
    });
});
