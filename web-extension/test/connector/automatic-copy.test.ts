import { describe, expect, it } from 'vitest';

import {
    AutomaticCopy,
    COPY_TIMEOUT_MS,
    type AutomaticCopyPorts,
} from '../../src/connector/automatic-copy';
import type { OtpEventRecord } from '../../src/delivery/records';

interface Deferred<T> {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(error: Error): void;
}

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
}

const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve(undefined);
};

function event(phone: string, code: string): OtpEventRecord {
    return {
        phoneInstallationId: phone,
        eventId: `event-${code}`,
        receiptEpochSeconds: 0n,
        remainingLifetime: 600,
        code,
        merchant: '',
        amountMagnitude: 0n,
        amountScale: 0,
        currency: 'THB',
    };
}

const PHONE = event('aa', '00A1B2');
const OTHER = event('bb', '123456');

function rig() {
    const loads = deferred<boolean>();
    const saves: (Deferred<undefined> & { on: boolean })[] = [];
    const copies: (Deferred<boolean> & { code: string; copyId: string; expiresAt: number })[] = [];
    const cancelled: string[] = [];
    /** The events that left the history. */
    const gone = new Set<OtpEventRecord>();
    let ids = 0;
    const failedSaves: boolean[] = [];
    let changes = 0;
    let now = 0;
    let next = 1;
    const timers = new Map<number, { at: number; fn: () => void }>();
    const ports: AutomaticCopyPorts = {
        load: () => loads.promise,
        save: (on) => {
            const save = { ...deferred<undefined>(), on };
            saves.push(save);
            return save.promise;
        },
        copy: (code, limit) => {
            const copy = { ...deferred<boolean>(), code, ...limit };
            copies.push(copy);
            return copy.promise;
        },
        cancel: (copyId) => cancelled.push(copyId),
    };
    const automatic = new AutomaticCopy({
        ports,
        onChange: () => {
            changes++;
        },
        onSaveFailed: (on) => failedSaves.push(on),
        held: (event) => (gone.has(event) ? null : { expiresAt: 99_000, remainingMillis: 60_000 }),
        newId: () => `copy-${++ids}`,
        setTimeout: (fn, ms) => {
            timers.set(next, { at: now + ms, fn });
            return next++;
        },
        clearTimeout: (handle) => timers.delete(handle as number),
    });
    return {
        automatic,
        loads,
        saves,
        copies,
        failedSaves,
        cancelled,
        /** The event leaves the history, as by expiry, removal, reset or newer events. */
        leave: (event: OtpEventRecord) => {
            gone.add(event);
            automatic.retain();
        },
        timers,
        changes: () => changes,
        advance: async (ms: number) => {
            now += ms;
            for (const [id, timer] of [...timers]) {
                if (timer.at > now) continue;
                timers.delete(id);
                timer.fn();
            }
            await flush();
        },
    };
}

async function loaded(on: boolean) {
    const r = rig();
    const load = r.automatic.load();
    r.loads.resolve(on);
    await load;
    return r;
}

describe('AutomaticCopy', () => {
    it.each(['off', 'rejected'])('is off after a load that is %s', async (kind) => {
        const r = rig();
        const load = r.automatic.load();
        if (kind === 'off') r.loads.resolve(false);
        else r.loads.reject(new Error('denied'));
        await load;
        await r.automatic.offer(PHONE);

        expect(r.automatic.state).toBe('off');
        expect(r.copies).toEqual([]);
    });

    it('copies the exact code once when it is on', async () => {
        const r = await loaded(true);

        void r.automatic.offer(PHONE);
        await flush();

        expect(r.automatic.state).toBe('on');
        expect(r.copies.map((copy) => copy.code)).toEqual(['00A1B2']);
    });

    it.each([true, false])('holds an offer until the load says %s', async (on) => {
        const r = rig();
        void r.automatic.load();
        void r.automatic.offer(PHONE);
        await flush();
        expect(r.automatic.state).toBe('loading');
        expect(r.copies).toEqual([]);

        r.loads.resolve(on);
        await flush();

        expect(r.copies).toHaveLength(on ? 1 : 0);
    });

    it('turns on only after the save', async () => {
        const r = await loaded(false);

        const set = r.automatic.set(true);
        await flush();
        expect(r.automatic.state).toBe('off');
        r.saves[0].resolve(undefined);
        await set;

        expect(r.automatic.state).toBe('on');
    });

    it('stays off when turning on cannot be saved', async () => {
        const r = await loaded(false);

        const set = r.automatic.set(true);
        await flush();
        r.saves[0].reject(new Error('denied'));
        await set;

        expect(r.automatic.state).toBe('off');
        expect(r.failedSaves).toEqual([true]);
    });

    it('turns off and drops the result before the save ends', async () => {
        const r = await loaded(true);
        void r.automatic.offer(PHONE);
        await flush();
        r.copies[0].resolve(true);
        await flush();

        void r.automatic.set(false);

        expect(r.automatic.state).toBe('off');
        expect(r.automatic.result).toBeNull();
        await r.automatic.offer(OTHER);
        expect(r.copies).toHaveLength(1);
    });

    it('reports a failed save of off and stays off', async () => {
        const r = await loaded(true);

        const set = r.automatic.set(false);
        await flush();
        r.saves[0].reject(new Error('denied'));
        await set;

        expect(r.automatic.state).toBe('off');
        expect(r.failedSaves).toEqual([false]);
    });

    it('does not report a failed save that a newer choice replaced', async () => {
        const r = await loaded(true);

        void r.automatic.set(false);
        const on = r.automatic.set(true);
        await flush();
        r.saves[0].reject(new Error('denied'));
        await flush();
        r.saves[1].resolve(undefined);
        await on;

        expect(r.automatic.state).toBe('on');
        expect(r.failedSaves).toEqual([]);
    });

    it('saves in the order of the clicks and ends in the last choice', async () => {
        const r = await loaded(true);

        const clicks = [false, true, false].map((on) => r.automatic.set(on));
        await flush();
        expect(r.saves).toHaveLength(1);
        for (let i = 0; i < 3; i++) {
            r.saves[i].resolve(undefined);
            await flush();
        }
        await Promise.all(clicks);

        expect(r.saves.map((save) => save.on)).toEqual([false, true, false]);
        expect(r.automatic.state).toBe('off');
    });

    it('ignores a click while the setting loads', async () => {
        const r = rig();
        void r.automatic.load();

        await r.automatic.set(true);

        expect(r.saves).toEqual([]);
    });

    it.each([
        [true, 'copied'],
        [false, 'failed'],
        ['rejected', 'failed'],
    ] as const)('shows %s as %s with the phone', async (answer, outcome) => {
        const r = await loaded(true);
        void r.automatic.offer(PHONE);
        await flush();

        if (answer === 'rejected') r.copies[0].reject(new Error('gone'));
        else r.copies[0].resolve(answer);
        await flush();

        expect(r.automatic.result).toEqual({ peerId: 'aa', outcome, attempt: 1 });
        expect(r.timers.size).toBe(0);
    });

    it('fails a copy without an answer and ignores the late one', async () => {
        const r = await loaded(true);
        void r.automatic.offer(PHONE);
        await flush();

        await r.advance(COPY_TIMEOUT_MS - 1);
        expect(r.automatic.result).toBeNull();
        await r.advance(1);
        r.copies[0].resolve(true);
        await flush();

        expect(COPY_TIMEOUT_MS).toBe(10_000);
        expect(r.automatic.result).toMatchObject({ outcome: 'failed' });
    });

    it('shows only the result of the newer of two copies', async () => {
        const r = await loaded(true);
        void r.automatic.offer(PHONE);
        void r.automatic.offer(OTHER);
        await flush();

        r.copies[1].resolve(true);
        await flush();
        r.copies[0].resolve(false);
        await flush();

        expect(r.automatic.result).toEqual({ peerId: 'bb', outcome: 'copied', attempt: 1 });
    });

    it('keeps the shown result while the next copy runs', async () => {
        const r = await loaded(true);
        void r.automatic.offer(PHONE);
        await flush();
        r.copies[0].resolve(false);
        await flush();

        void r.automatic.offer(OTHER);
        await flush();

        expect(r.automatic.result).toEqual({ peerId: 'aa', outcome: 'failed', attempt: 1 });
    });

    it('sets no result for a copy that ends after it was turned off', async () => {
        const r = await loaded(true);
        void r.automatic.offer(PHONE);
        await flush();

        void r.automatic.set(false);
        r.copies[0].resolve(false);
        await flush();

        expect(r.automatic.result).toBeNull();
    });

    it.each([
        [false, null],
        [true, 'copied'],
    ] as const)('after a manual copy, keeps a result of %s as %s', async (ok, outcome) => {
        const r = await loaded(true);
        void r.automatic.offer(PHONE);
        await flush();
        r.copies[0].resolve(ok);
        await flush();

        r.automatic.copiedByHand();

        expect(r.automatic.result?.outcome ?? null).toBe(outcome);
    });

    it('does nothing more after dispose', async () => {
        const loading = rig();
        void loading.automatic.load();
        loading.automatic.dispose();
        const before = loading.changes();
        loading.loads.resolve(true);
        await flush();
        expect(loading.changes()).toBe(before);

        const r = await loaded(true);
        const set = r.automatic.set(true);
        void r.automatic.offer(PHONE);
        await flush();
        r.automatic.dispose();
        const changes = r.changes();
        r.saves[0].reject(new Error('denied'));
        r.copies[0].resolve(false);
        await set;
        await flush();

        expect(r.changes()).toBe(changes);
        expect(r.failedSaves).toEqual([]);
        expect(r.timers.size).toBe(0);
    });
});

/** Automatic copy, loaded as on. */
async function loadedOn() {
    const context = rig();
    void context.automatic.load();
    context.loads.resolve(true);
    await flush();
    return context;
}

describe('a result that is shown', () => {
    it('is not of a copy from before the user turned copying off and on', async () => {
        const { automatic, saves, copies } = await loadedOn();
        void automatic.offer(PHONE);
        await flush();
        void automatic.set(false);
        await flush();
        saves[0].resolve(undefined);
        void automatic.set(true);
        await flush();
        saves[1].resolve(undefined);
        await flush();

        copies[0].resolve(false);
        await flush();

        expect(automatic.state).toBe('on');
        expect(automatic.result).toBeNull();
    });

    it('has a number one higher than the last shown one, also after a superseded copy', async () => {
        const { automatic, copies } = await loadedOn();
        void automatic.offer(PHONE);
        await flush();
        copies[0].resolve(true);
        await flush();
        const first = automatic.result?.attempt ?? 0;

        void automatic.offer(PHONE);
        void automatic.offer(PHONE);
        await flush();
        copies[1].resolve(true);
        copies[2].resolve(true);
        await flush();

        expect(automatic.result?.attempt).toBe(first + 1);
    });
});

describe('a copy whose code is gone', () => {
    it('is sent with an id and the end time of its event', async () => {
        const r = await loadedOn();

        void r.automatic.offer(PHONE);
        await flush();

        expect(r.copies[0]).toMatchObject({
            copyId: 'copy-1',
            expiresAt: 99_000,
            remainingMillis: 60_000,
        });
    });

    it('is not sent when the event is already gone', async () => {
        const r = await loadedOn();
        r.leave(PHONE);

        await r.automatic.offer(PHONE);

        expect(r.copies).toEqual([]);
    });

    it('is cancelled once, and its refusal is no result', async () => {
        const r = await loadedOn();
        void r.automatic.offer(PHONE);
        await flush();
        const changes = r.changes();

        r.leave(PHONE);
        r.automatic.retain();
        r.copies[0].resolve(false);
        await flush();

        expect(r.cancelled).toEqual(['copy-1']);
        expect(r.automatic.result).toBeNull();
        expect(r.changes()).toBe(changes);
    });

    it('cancels only the copy of the event that left', async () => {
        const r = await loadedOn();
        void r.automatic.offer(PHONE);
        void r.automatic.offer(OTHER);
        await flush();

        r.leave(PHONE);

        expect(r.cancelled).toEqual(['copy-1']);
    });

    it('is not cancelled after its answer', async () => {
        const r = await loadedOn();
        void r.automatic.offer(PHONE);
        await flush();
        r.copies[0].resolve(true);
        await flush();

        r.leave(PHONE);

        expect(r.cancelled).toEqual([]);
    });

    it('still shows a failure while its event is held', async () => {
        const r = await loadedOn();
        void r.automatic.offer(PHONE);
        await flush();
        r.copies[0].resolve(false);
        await flush();

        expect(r.automatic.result).toMatchObject({ outcome: 'failed' });
    });

    it('is a failure without an answer for 10 seconds, and is still cancelled later', async () => {
        const r = await loadedOn();
        void r.automatic.offer(PHONE);
        await flush();

        await r.advance(COPY_TIMEOUT_MS);
        expect(r.automatic.result).toMatchObject({ outcome: 'failed' });
        r.leave(PHONE);

        expect(r.cancelled).toEqual(['copy-1']);
    });
});

describe('a newer copy that is dropped', () => {
    async function twoWaiting() {
        const r = await loadedOn();
        void r.automatic.offer(PHONE);
        void r.automatic.offer(OTHER);
        await flush();
        return r;
    }

    it.each(['before', 'after'])(
        'does not supersede a failure that was answered %s it was dropped',
        async (when) => {
            const r = await twoWaiting();
            if (when === 'before') r.copies[0].resolve(false);
            await flush();

            r.leave(OTHER);
            r.copies[1].resolve(false);
            await flush();
            if (when === 'after') r.copies[0].resolve(false);
            await flush();

            expect(r.automatic.result).toEqual({ peerId: 'aa', outcome: 'failed', attempt: 1 });
        },
    );

    it('still supersedes the older one while it waits and when it is written', async () => {
        const r = await twoWaiting();
        r.copies[0].resolve(false);
        await flush();
        expect(r.automatic.result).toBeNull();

        r.copies[1].resolve(true);
        await flush();

        expect(r.automatic.result).toEqual({ peerId: 'bb', outcome: 'copied', attempt: 1 });
    });

    it('shows no older failure that the user answered with a copy by hand', async () => {
        const r = await twoWaiting();
        r.copies[0].resolve(false);
        await flush();

        r.automatic.copiedByHand();
        r.leave(OTHER);
        r.copies[1].resolve(false);
        await flush();

        expect(r.automatic.result).toBeNull();
    });

    it('shows no older failure whose own event is gone too', async () => {
        const r = await twoWaiting();
        r.copies[0].resolve(false);
        await flush();

        r.leave(PHONE);
        r.leave(OTHER);
        r.copies[1].resolve(false);
        await flush();

        expect(r.automatic.result).toBeNull();
    });
});
