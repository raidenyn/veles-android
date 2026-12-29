import { describe, expect, it } from 'vitest';

import { AutomaticCopies } from '../src/background/automatic-copies';

const ID = '0b5c8d0e-2f5a-4c3e-9a4b-1d2e3f405162';
const ID2 = '7a1e2c3d-4b5a-4697-88a9-bacbdcedfe0f';
const UNKNOWN = '11111111-2222-4333-8444-555555555555';

function rig() {
    let now = 1_000;
    const copies = new AutomaticCopies(() => now);
    return { copies, now: () => now, at: (ms: number) => (now = ms) };
}

describe('the waiting automatic copies of the worker', () => {
    it('admits until the end time, which is itself too late', () => {
        const r = rig();
        const admit = r.copies.begin(ID, 2_000);

        expect(admit?.()).toBe(true);
        r.at(2_000);
        expect(admit?.()).toBe(false);
    });

    it.each([
        ['an id that is no UUID', 'not-a-uuid', 2_000],
        ['a missing id', undefined, 2_000],
        ['an end time that is no number', ID2, Number.NaN],
        ['an end time without end', ID2, Number.POSITIVE_INFINITY],
        ['a text as end time', ID2, '2000'],
    ])('refuses %s', (_name, id, expiresAt) => {
        expect(rig().copies.begin(id, expiresAt as number)).toBeNull();
    });

    it('refuses a cancelled copy', () => {
        const { copies } = rig();
        const admit = copies.begin(ID, 2_000);

        copies.cancel(ID);

        expect(admit?.()).toBe(false);
    });

    it('takes a cancel only with the token of the copy', () => {
        const { copies } = rig();
        const admit = copies.begin(ID, 2_000, 'token');

        expect(copies.cancel(ID, 'other')).toBe(false);
        expect(admit?.()).toBe(true);
        expect(copies.cancel(ID, 'token')).toBe(true);
        expect(admit?.()).toBe(false);
    });

    it('stores nothing for the cancel of an unknown id', () => {
        const { copies } = rig();

        copies.cancel(UNKNOWN);

        expect(copies.begin(UNKNOWN, 2_000)?.()).toBe(true);
    });

    it('takes an id again only after its copy ended', () => {
        const { copies } = rig();
        copies.begin(ID, 2_000);

        expect(copies.begin(ID, 2_000)).toBeNull();
        copies.cancel(ID);
        copies.end(ID);

        expect(copies.begin(ID, 2_000)?.()).toBe(true);
    });
});
