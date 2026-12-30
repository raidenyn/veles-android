import { describe, expect, it } from 'vitest';
import { OtpHistory } from '../../src/delivery/history';
import {
    parseHistory,
    serializeHistory,
    type HistorySnapshot,
} from '../../src/delivery/history-store';
import type { OtpEventRecord } from '../../src/delivery/records';

const PHONE_A = 'aa'.repeat(16);
const PHONE_B = 'bb'.repeat(16);

function event(n: number, lifetime: number, phone = PHONE_A): OtpEventRecord {
    return {
        phoneInstallationId: phone,
        eventId: n.toString(16).padStart(32, '0'),
        receiptEpochSeconds: 0n,
        remainingLifetime: lifetime,
        code: `code-${n}`,
        merchant: '',
        amountMagnitude: 0n,
        amountScale: 0,
        currency: 'THB',
    };
}

/** A monotonic and a wall clock the test moves, and timers it fires by hand. */
class Clocks {
    mono = 0;
    wallValue = 10_000_000;
    changes = 0;
    private next = 1;
    readonly timers = new Map<number, { fn: () => void; ms: number }>();
    readonly armed: number[] = [];

    deps = {
        monotonic: () => this.mono,
        wall: () => this.wallValue,
        setTimeout: (fn: () => void, ms: number) => {
            const id = this.next++;
            this.timers.set(id, { fn, ms });
            this.armed.push(ms);
            return id;
        },
        clearTimeout: (handle: unknown) => {
            this.timers.delete(handle as number);
        },
        onChange: () => {
            this.changes += 1;
        },
    };

    /** Both clocks move together, as on an awake computer. */
    at(ms: number): void {
        this.wallValue += ms - this.mono;
        this.mono = ms;
    }

    fire(): void {
        const [id, timer] = [...this.timers][0];
        this.timers.delete(id);
        this.at(this.mono + timer.ms);
        timer.fn();
    }
}

function setup() {
    const clocks = new Clocks();
    const history = new OtpHistory(clocks.deps);
    const add = (phone: string, ...events: OtpEventRecord[]) =>
        history.merge(history.begin(phone), events);
    const ids = () => history.entries().map((entry) => entry.code);
    return { clocks, history, add, ids };
}

describe('OtpHistory', () => {
    it('merges by phone and event id', () => {
        const { history, add } = setup();
        add(PHONE_A, event(1, 60));
        add(PHONE_A, event(1, 60));
        expect(history.entries()).toHaveLength(1);
        add(PHONE_B, event(1, 60, PHONE_B));
        expect(history.entries()).toHaveLength(2);
    });

    it('an arrival reads the clocks now and keeps the generations', () => {
        const { clocks, history, ids } = setup();
        const opened = history.begin(PHONE_A);
        clocks.at(100_000);

        const arrived = history.arrived(opened);
        history.removePhone(PHONE_A);

        expect(arrived).toEqual({ ...opened, monotonic: 100_000, wall: 10_100_000 });
        expect(history.merge(arrived, [event(1, 60)])).toBe(false);
        expect(ids()).toEqual([]);
    });

    it('an arrival after a wall clock step back empties the history', () => {
        const { clocks, history, add, ids } = setup();
        add(PHONE_A, event(1, 600));
        const opened = history.begin(PHONE_A);
        clocks.wallValue -= 60_000;

        history.arrived(opened);

        expect(ids()).toEqual([]);
    });

    it('counts from the request', () => {
        const { clocks, history, ids } = setup();
        const anchor = history.begin(PHONE_A);
        clocks.at(4_000);
        history.merge(anchor, [event(1, 60)]);
        clocks.at(59_999);
        expect(ids()).toEqual(['code-1']);
        clocks.at(60_000);
        expect(ids()).toEqual([]);
    });

    it('repeat never extends', () => {
        const { clocks, add, ids } = setup();
        add(PHONE_A, event(1, 100));
        clocks.at(10_000);
        add(PHONE_A, event(1, 600));
        clocks.at(99_999);
        expect(ids()).toEqual(['code-1']);
        clocks.at(100_000);
        expect(ids()).toEqual([]);
    });

    it('repeat can shorten', () => {
        const { clocks, add, ids } = setup();
        add(PHONE_A, event(1, 600));
        clocks.at(10_000);
        add(PHONE_A, event(1, 50));
        clocks.at(59_999);
        expect(ids()).toEqual(['code-1']);
        clocks.at(60_000);
        expect(ids()).toEqual([]);
    });

    it('lifetime zero is not stored', () => {
        const { add, ids } = setup();
        expect(add(PHONE_A, event(1, 0))).toBe(true);
        expect(ids()).toEqual([]);
    });

    it('limit across phones', () => {
        const { add, ids } = setup();
        add(PHONE_A, event(1, 100), event(2, 200), event(3, 300), event(4, 400));
        add(PHONE_B, event(5, 500, PHONE_B), event(6, 550, PHONE_B), event(7, 600, PHONE_B));
        expect(ids()).toEqual(['code-7', 'code-6', 'code-5', 'code-4', 'code-3']);
    });

    it('sleep', () => {
        const { clocks, add, ids } = setup();
        add(PHONE_A, event(1, 600));
        clocks.wallValue += 601_000;
        expect(ids()).toEqual([]);
    });

    it('wall set back 1 s', () => {
        const { clocks, add, ids } = setup();
        add(PHONE_A, event(1, 60));
        clocks.wallValue -= 1_000;
        expect(ids()).toEqual(['code-1']);
        clocks.at(60_000);
        expect(ids()).toEqual([]);
    });

    it('wall set back 2 001 ms', () => {
        const { clocks, add, ids } = setup();
        add(PHONE_A, event(1, 60));
        clocks.wallValue -= 2_001;
        expect(ids()).toEqual([]);
        expect(add(PHONE_A, event(2, 60))).toBe(true);
        expect(ids()).toEqual(['code-2']);
    });

    it('wall set back during a pull', () => {
        const { clocks, history, ids } = setup();
        const anchor = history.begin(PHONE_A);
        clocks.wallValue = 6_400_000;
        history.merge(anchor, [event(1, 60)]);
        clocks.wallValue = 6_459_999;
        expect(ids()).toEqual(['code-1']);
        clocks.wallValue = 6_460_000;
        expect(ids()).toEqual([]);
    });

    it('small steps back do not add up', () => {
        const { clocks, add, ids } = setup();
        add(PHONE_A, event(1, 600));
        for (let step = 0; step < 2; step += 1) {
            clocks.wallValue -= 1_000;
            expect(ids()).toEqual(['code-1']);
        }
        clocks.wallValue -= 1_000;
        expect(ids()).toEqual([]);
    });

    it('removePhone', () => {
        const { history, add, ids } = setup();
        const anchorA = history.begin(PHONE_A);
        const anchorB = history.begin(PHONE_B);
        add(PHONE_A, event(1, 60));
        add(PHONE_B, event(2, 70, PHONE_B));
        history.removePhone(PHONE_A);
        expect(ids()).toEqual(['code-2']);
        expect(history.merge(anchorA, [event(3, 60)])).toBe(false);
        expect(history.merge(anchorB, [event(4, 80, PHONE_B)])).toBe(true);
        expect(ids()).toEqual(['code-4', 'code-2']);
    });

    it('clear', () => {
        const { history, add, ids } = setup();
        const anchor = history.begin(PHONE_B);
        add(PHONE_A, event(1, 60));
        history.clear();
        expect(ids()).toEqual([]);
        expect(history.merge(anchor, [event(2, 60, PHONE_B)])).toBe(false);
        expect(ids()).toEqual([]);
    });

    it('timer purges', () => {
        const { clocks, history, add } = setup();
        add(PHONE_A, event(1, 40));
        const changes = clocks.changes;
        clocks.fire();
        clocks.fire();
        expect(clocks.armed).toEqual([30_000, 10_000]);
        expect(clocks.changes).toBeGreaterThan(changes);
        expect(history.entries()).toEqual([]);
        expect(clocks.timers.size).toBe(0);
    });

    it('dispose', () => {
        const { clocks, history, add } = setup();
        add(PHONE_A, event(1, 40));
        const changes = clocks.changes;
        history.dispose();
        expect(clocks.timers.size).toBe(0);
        expect(clocks.changes).toBe(changes);
        expect(history.entries()).toEqual([]);
    });
});

describe('OtpHistory restore', () => {
    const PHONES = new Set([PHONE_A, PHONE_B]);

    function stored(highestWall: number, ...entries: [OtpEventRecord, number][]): HistorySnapshot {
        return {
            highestWall,
            entries: entries.map(([each, wallExpiry]) => ({ event: each, wallExpiry })),
        };
    }

    function restored(clocks: Clocks, history: OtpHistory, expiry: number, n = 1): boolean {
        const snapshot = stored(clocks.wallValue, [event(n, 600), clocks.wallValue + expiry]);
        return history.restore(snapshot, history.mark(), PHONES);
    }

    it('keeps the lifetime that is left', () => {
        const { clocks, history } = setup();
        restored(clocks, history, 100_000);

        expect(history.live()).toEqual([{ event: event(1, 600), remainingMillis: 100_000 }]);
        clocks.mono += 100_000;
        expect(history.live()).toEqual([]);
    });

    it('expires on the wall clock alone', () => {
        const { clocks, history } = setup();
        restored(clocks, history, 100_000);

        clocks.wallValue += 100_000;

        expect(history.live()).toEqual([]);
    });

    it('does not lengthen when the wall clock is slightly behind', () => {
        const { clocks, history } = setup();
        const highest = clocks.wallValue;
        clocks.wallValue = highest - 1_000;

        history.restore(stored(highest, [event(1, 600), highest + 5_000]), history.mark(), PHONES);

        expect(history.live()[0].remainingMillis).toBe(5_000);
    });

    it.each([
        [100_000, 50_000],
        [20_000, 20_000],
    ])('keeps the earlier expiry of a pull that came first (%i ms stored)', (left, expected) => {
        const { clocks, history, add } = setup();
        const mark = history.mark();
        add(PHONE_A, event(1, 50));

        history.restore(
            stored(clocks.wallValue, [event(1, 600), clocks.wallValue + left]),
            mark,
            PHONES,
        );

        expect(history.live().map((each) => each.remainingMillis)).toEqual([expected]);
    });

    it('is not extended by a later pull', () => {
        const { clocks, history, add } = setup();
        restored(clocks, history, 100_000);

        add(PHONE_A, event(1, 600));

        expect(history.live()[0].remainingMillis).toBe(100_000);
    });

    it('does nothing after a clear since the mark', () => {
        const { clocks, history } = setup();
        const mark = history.mark();
        history.clear();

        const done = history.restore(
            stored(clocks.wallValue, [event(1, 600), clocks.wallValue + 1_000]),
            mark,
            PHONES,
        );

        expect(done).toBe(false);
        expect(history.entries()).toEqual([]);
    });

    it('skips a phone removed since the mark, and a phone it does not know', () => {
        const { clocks, history } = setup();
        const mark = history.mark();
        history.removePhone(PHONE_A);
        const expiry = clocks.wallValue + 1_000;
        const other = 'cc'.repeat(16);

        history.restore(
            stored(
                clocks.wallValue,
                [event(1, 600), expiry],
                [event(2, 600, PHONE_B), expiry],
                [event(3, 600, other), expiry],
            ),
            mark,
            PHONES,
        );

        expect(history.entries().map((each) => each.code)).toEqual(['code-2']);
    });

    it('keeps the five that expire last', () => {
        const { clocks, history, add, ids } = setup();
        add(PHONE_A, event(1, 10), event(2, 200), event(3, 300));
        const wall = clocks.wallValue;

        history.restore(
            stored(
                wall,
                ...[4, 5, 6, 7].map((n): [OtpEventRecord, number] => [
                    event(n, 600, PHONE_B),
                    wall + n * 20_000,
                ]),
            ),
            history.mark(),
            PHONES,
        );

        expect(ids()).toEqual(['code-3', 'code-2', 'code-7', 'code-6', 'code-5']);
    });

    it('reports one change for a restore and none for nothing', () => {
        const { clocks, history } = setup();
        history.restore(null, history.mark(), PHONES);
        expect(clocks.changes).toBe(0);

        restored(clocks, history, 1_000);

        expect(clocks.changes).toBe(1);
    });

    it('gives the live entries as a snapshot that round trips', () => {
        const { clocks, history, add } = setup();
        add(PHONE_A, event(1, 10), event(2, 600));
        clocks.at(20_000);

        const snapshot = history.snapshot();

        expect(snapshot.entries.map((each) => each.event.code)).toEqual(['code-2']);
        expect(parseHistory(serializeHistory(snapshot))).toEqual(snapshot);
    });
});

describe('OtpHistory reads for copying', () => {
    it('knows the events it holds and whether a lifetime is over since an anchor', () => {
        let monotonic = 0;
        let wall = 10_000_000;
        const history = new OtpHistory({
            monotonic: () => monotonic,
            wall: () => wall,
            setTimeout: () => 0,
            clearTimeout: () => undefined,
            onChange: () => undefined,
        });
        const event = {
            phoneInstallationId: 'aa'.repeat(16),
            eventId: 'bb'.repeat(16),
            receiptEpochSeconds: 0n,
            remainingLifetime: 5,
            code: '1',
            merchant: '',
            amountMagnitude: 0n,
            amountScale: 0,
            currency: 'THB',
        };
        const anchor = history.begin(event.phoneInstallationId);

        expect(history.has(event)).toBe(false);
        history.merge(anchor, [event]);
        expect(history.has(event)).toBe(true);
        monotonic = 4_999;
        expect(history.isLive(anchor, event)).toBe(true);
        monotonic = 5_000;
        expect(history.isLive(anchor, event)).toBe(false);
        monotonic = 0;
        wall += 5_000;
        expect(history.isLive(anchor, event)).toBe(false);
    });
});

describe('the end time of a held event', () => {
    it('is the wall expiry while the event is held and live', () => {
        const { clocks, history, add } = setup();
        add(PHONE_A, event(1, 60));

        expect(history.deadline(event(1, 60))).toEqual({
            expiresAt: clocks.wallValue + 60_000,
            remainingMillis: 60_000,
        });
    });

    it('comes earlier when the monotonic clock is ahead of the wall clock', () => {
        const { clocks, history, add } = setup();
        add(PHONE_A, event(1, 60));
        clocks.mono += 40_000;
        clocks.wallValue += 10_000;

        expect(history.deadline(event(1, 60))).toEqual({
            expiresAt: clocks.wallValue + 20_000,
            remainingMillis: 20_000,
        });
    });

    it.each(['the monotonic clock', 'the wall clock'])('is gone when %s ends it', (clock) => {
        const { clocks, history, add } = setup();
        add(PHONE_A, event(1, 60));

        if (clock === 'the wall clock') clocks.wallValue += 60_000;
        else clocks.mono += 60_000;

        expect(history.deadline(event(1, 60))).toBeNull();
    });

    it('is gone after the removal of the phone, a clear and newer events', () => {
        const removed = setup();
        removed.add(PHONE_A, event(1, 60));
        removed.history.removePhone(PHONE_A);
        const cleared = setup();
        cleared.add(PHONE_A, event(1, 60));
        cleared.history.clear();
        const pushedOut = setup();
        pushedOut.add(PHONE_A, event(1, 60));
        pushedOut.add(PHONE_B, ...[2, 3, 4, 5, 6].map((n) => event(n, 600, PHONE_B)));

        for (const each of [removed, cleared, pushedOut]) {
            expect(each.history.deadline(event(1, 60))).toBeNull();
        }
    });
});
