import { describe, expect, it } from 'vitest';

import { waitFor, type Clock } from './waits.ts';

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
