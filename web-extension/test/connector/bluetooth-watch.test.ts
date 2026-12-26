import { describe, expect, it, vi } from 'vitest';

import { BluetoothWatch } from '../../src/connector/bluetooth-watch';

async function turns(): Promise<void> {
    for (let n = 0; n < 10; n += 1) await Promise.resolve();
}

function setup() {
    const armed: { fn: () => void; ms: number; live: boolean }[] = [];
    let answer: (result: boolean | Error) => void = () => undefined;
    const check = vi.fn(
        () =>
            new Promise<boolean>((resolve, reject) => {
                answer = (result) => (result instanceof Error ? reject(result) : resolve(result));
            }),
    );
    const watch = new BluetoothWatch({
        setTimeout: (fn: () => void, ms: number) => armed.push({ fn, ms, live: true }) - 1,
        clearTimeout: (handle: unknown) => {
            armed[handle as number].live = false;
        },
        check,
    });
    const live = () => armed.filter((each) => each.live);
    const elapse = async () => {
        const next = live()[0];
        next.live = false;
        next.fn();
        await turns();
    };
    const resolveCheck = async (result: boolean | Error) => {
        answer(result);
        await turns();
    };
    return { watch, check, armed, live, elapse, resolveCheck };
}

describe('BluetoothWatch', () => {
    it('checks after 5, 10, 20 and then every 30 s', async () => {
        const r = setup();
        r.watch.start();
        for (let n = 0; n < 4; n += 1) {
            await r.elapse();
            await r.resolveCheck(false);
        }

        expect(r.armed.map((each) => each.ms)).toEqual([5_000, 10_000, 20_000, 30_000, 30_000]);
    });

    it('arms once for two starts', () => {
        const r = setup();
        r.watch.start();
        r.watch.start();

        expect(r.armed).toHaveLength(1);
    });

    it('starts anew with 5 s after a stop', async () => {
        const r = setup();
        r.watch.start();
        await r.elapse();
        await r.resolveCheck(false);

        expect(r.watch.stop()).toBe(true);
        expect(r.watch.stop()).toBe(false);
        r.watch.start();

        expect(r.live().map((each) => each.ms)).toEqual([5_000]);
    });

    it('runs no second check while one is in flight', async () => {
        const r = setup();
        r.watch.start();
        await r.elapse();
        r.watch.start();

        expect(r.live()).toEqual([]);
        expect(r.check).toHaveBeenCalledTimes(1);
    });

    it('is idle only when the check in flight ended, also after a stop', async () => {
        const r = setup();
        r.watch.start();
        await r.elapse();
        r.watch.stop();
        let idle = false;
        void r.watch.idle().then(() => (idle = true));
        await turns();
        expect(idle).toBe(false);

        await r.resolveCheck(false);

        expect(idle).toBe(true);
    });

    it('arms nothing after a stop during a check', async () => {
        const r = setup();
        r.watch.start();
        await r.elapse();
        r.watch.stop();
        await r.resolveCheck(false);

        expect(r.live()).toEqual([]);
        expect(r.watch.active).toBe(false);
    });

    it('is inactive after a check that returns true', async () => {
        const r = setup();
        r.watch.start();
        await r.elapse();
        await r.resolveCheck(true);

        expect(r.live()).toEqual([]);
        expect(r.watch.active).toBe(false);
    });

    it('counts a check that throws as false', async () => {
        const r = setup();
        r.watch.start();
        await r.elapse();
        await r.resolveCheck(new Error('boom'));

        expect(r.live().map((each) => each.ms)).toEqual([10_000]);
    });
});
