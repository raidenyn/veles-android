import { describe, expect, it } from 'vitest';

import { stoppable, waitFor, type Clock } from './waits.ts';

function fakeClock(): Clock {
    let at = 0;
    return {
        now: () => at,
        sleep: async (ms) => {
            at += ms;
        },
    };
}

describe('waitFor', () => {
    it('goes on as soon as the state holds', async () => {
        const clock = fakeClock();
        const read = () => (clock.now() >= 6_000 ? 'both' : null);
        const value = await waitFor(read, { what: 'phones', clock });
        expect(value).toBe('both');
        expect(clock.now()).toBe(6_000);
    });

    it('names the state that did not come', async () => {
        const clock = fakeClock();
        const options = { what: '2 connected phones', clock, timeout: 5_000 };
        await expect(waitFor(() => null, options)).rejects.toThrow(
            '"2 connected phones" did not happen in 5 s',
        );
    });

    it('reads once more at the limit', async () => {
        const clock = fakeClock();
        const read = async () => (clock.now() >= 1_000 ? true : null);
        const options = { what: 'x', clock, timeout: 1_000, every: 300 };
        await expect(waitFor(read, options)).resolves.toBe(true);
    });
});

describe('stoppable', () => {
    const never: Clock = { now: () => 0, sleep: () => new Promise(() => undefined) };

    it('ends a sleep that is under way and refuses the next one', async () => {
        const clock = stoppable(never);
        const sleeping = clock.sleep(1_800_000);
        clock.stop();
        await expect(sleeping).rejects.toThrow(/stopped/);
        await expect(clock.sleep(1)).rejects.toThrow(/stopped/);
        expect(clock.stopped).toBe(true);
    });

    it('sleeps again after resume, for what puts the devices back', async () => {
        const clock = stoppable(fakeClock());
        clock.stop();
        clock.resume();
        await clock.sleep(5);
        expect(clock.now()).toBe(5);
    });
});

describe('stoppable for what is not a sleep', () => {
    it('tells an abort signal, and gives a new one after resume', () => {
        const clock = stoppable(fakeClock());
        const before = clock.signal;
        clock.stop();
        expect(before.aborted).toBe(true);
        clock.resume();
        expect(clock.signal.aborted).toBe(false);
    });
});
