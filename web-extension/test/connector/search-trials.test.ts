import { describe, expect, it, vi } from 'vitest';

import { synthesizeInternal } from '../../src/connector/errors';
import type { ConnectOutcome } from '../../src/connector/phone-connects';
import { SearchTrials } from '../../src/connector/search-trials';

async function turns(): Promise<void> {
    for (let n = 0; n < 10; n += 1) await Promise.resolve();
}

const failure = synthesizeInternal('connect');
const failed = (scope: 'address' | 'phone' | 'capacity' | 'bluetooth' | 'bridge') =>
    ({ kind: 'failed', scope, failure }) as const;

interface Connect {
    peerId: string;
    handle: string;
    answer(outcome: ConnectOutcome): Promise<void>;
}

function setup() {
    const world = {
        phones: ['A'],
        devices: [{ handle: 'd2', label: 'two' }] as {
            handle: string;
            label: string;
            platformHint?: string;
        }[],
        taken: new Set<string>(),
    };
    const connects: Connect[] = [];
    const takenReads = vi.fn<(peerId?: string) => Promise<Set<string>>>(async () => world.taken);
    const onChange = vi.fn();
    const trials = new SearchTrials({
        wanted: () => world.phones,
        devices: () => world.devices,
        taken: takenReads,
        connect: (peerId, handle) =>
            new Promise<ConnectOutcome>((resolve) => {
                connects.push({
                    peerId,
                    handle,
                    answer: async (outcome) => {
                        resolve(outcome);
                        await turns();
                    },
                });
            }),
        onChange,
    });
    const poke = async () => {
        trials.poke();
        await turns();
    };
    const handles = () => connects.map((each) => each.handle);
    const states = (peerId = 'A') => Object.fromEntries(trials.states(peerId));
    const tries = () => connects.map(({ peerId, handle }) => [peerId, handle]);
    const two = () =>
        (world.devices = [
            { handle: 'd2', label: 'two' },
            { handle: 'd1', label: 'one' },
        ]);
    const choose = async (
        handle: string,
        stillWanted: () => boolean = () => true,
        run?: () => Promise<ConnectOutcome | null>,
        peerId = 'A',
    ) => {
        const chosen = trials.choose(
            handle,
            peerId,
            stillWanted,
            run ??
                (() =>
                    new Promise<ConnectOutcome>((resolve) => {
                        connects.push({
                            peerId: 'choice',
                            handle,
                            answer: async (outcome) => {
                                resolve(outcome);
                                await turns();
                            },
                        });
                    })),
        );
        await turns();
        return chosen;
    };
    return {
        world,
        trials,
        connects,
        takenReads,
        onChange,
        poke,
        handles,
        tries,
        states,
        two,
        choose,
    };
}

describe('SearchTrials', () => {
    it('tries the newest device first and then the next', async () => {
        const r = setup();
        r.two();
        await r.poke();
        expect(r.handles()).toEqual(['d2']);
        await r.connects[0].answer(failed('phone'));

        expect(r.handles()).toEqual(['d2', 'd1']);
    });

    it('tries a device once in a search, and again after a reset', async () => {
        const r = setup();
        await r.poke();
        await r.connects[0].answer(failed('address'));
        await r.poke();
        expect(r.handles()).toEqual(['d2']);

        r.trials.reset();
        await r.poke();

        expect(r.handles()).toEqual(['d2', 'd2']);
    });

    it('does not use up a device whose try began before a reset', async () => {
        const r = setup();
        await r.poke();
        r.trials.reset();
        r.world.phones = ['B'];
        await r.connects[0].answer(failed('phone'));

        expect(r.connects.map((each) => each.peerId)).toEqual(['A', 'B']);
        expect(r.states('B')).toEqual({ d2: 'trying' });
    });

    it('runs one try at a time', async () => {
        const r = setup();
        r.two();
        for (let n = 0; n < 10; n += 1) r.trials.poke();
        await turns();

        expect(r.handles()).toEqual(['d2']);
        expect(r.trials.peerId).toBe('A');
    });

    it('passes over a device of another phone', async () => {
        const r = setup();
        r.world.devices = [
            { handle: 'd2', label: 'two', platformHint: 'other' },
            { handle: 'd1', label: 'one' },
        ];
        r.world.taken = new Set(['other']);
        await r.poke();

        expect(r.handles()).toEqual(['d1']);
        expect(r.states().d2).toBeUndefined();
    });

    it('reads the addresses only when there is a new device', async () => {
        const r = setup();
        r.world.devices = [{ handle: 'd2', label: 'two', platformHint: 'other' }];
        r.world.taken = new Set(['other']);
        for (let n = 0; n < 3; n += 1) await r.poke();

        expect(r.takenReads).toHaveBeenCalledTimes(1);
    });

    it('does nothing when the phone is no longer wanted after the read', async () => {
        const r = setup();
        r.takenReads.mockImplementation(async () => {
            r.world.phones = [];
            return new Set<string>();
        });
        await r.poke();

        expect(r.connects).toEqual([]);
    });

    it.each(['address', 'phone'] as const)('marks a device that failed for %s', async (scope) => {
        const r = setup();
        await r.poke();
        await r.connects[0].answer(failed(scope));

        expect(r.states()).toEqual({ d2: 'failed' });
    });

    it.each(['capacity', 'bluetooth', 'bridge'] as const)(
        'stops until a reset after %s failed',
        async (scope) => {
            const r = setup();
            r.two();
            await r.poke();
            await r.connects[0].answer(failed(scope));
            await r.poke();

            expect(r.handles()).toEqual(['d2']);
            expect(r.states()).toEqual({});
        },
    );

    it('runs a choice after the try and before the next device', async () => {
        const r = setup();
        r.two();
        r.world.devices.push({ handle: 'd0', label: 'zero' });
        await r.poke();
        void r.choose('d0');
        expect(r.states()).toEqual({ d2: 'trying', d0: 'next' });
        await r.connects[0].answer(failed('phone'));

        expect(r.handles()).toEqual(['d2', 'd0']);
        expect(r.trials.choosing).toBe(true);
        await r.connects[1].answer({ kind: 'connected' });
        expect(r.trials.choosing).toBe(false);
    });

    it('runs only the last of two choices', async () => {
        const r = setup();
        await r.poke();
        void r.choose('d1');
        void r.choose('d0');
        await r.connects[0].answer(failed('phone'));

        expect(r.handles()).toEqual(['d2', 'd0']);
    });

    it('drops a choice that is no longer wanted', async () => {
        const r = setup();
        let wanted = true;
        await r.poke();
        void r.choose('d1', () => wanted);
        wanted = false;
        await r.connects[0].answer(failed('phone'));

        expect(r.handles()).toEqual(['d2']);
        expect(r.trials.choosing).toBe(false);
    });

    it('drops a waiting choice that was cancelled', async () => {
        const r = setup();
        await r.poke();
        void r.choose('d1');
        r.trials.cancelChoice();
        await r.connects[0].answer(failed('phone'));

        expect(r.handles()).toEqual(['d2']);
    });

    it('is idle only after a running choice too', async () => {
        const r = setup();
        r.world.phones = [];
        void r.choose('d1');
        await turns();
        let idle = false;
        void r.trials.idle().then(() => (idle = true));
        await turns();
        expect(idle).toBe(false);

        await r.connects[0].answer({ kind: 'connected' });

        expect(idle).toBe(true);
    });

    it('ignores a choice of the device that is being tried, but not after a reset', async () => {
        const r = setup();
        await r.poke();
        void r.choose('d2');
        expect(r.trials.choosing).toBe(false);

        r.trials.reset();
        void r.choose('d2');

        expect(r.trials.choosing).toBe(true);
    });

    it('goes on with the other devices after a choice failed', async () => {
        const r = setup();
        r.two();
        r.world.phones = [];
        void r.choose('d2');
        await turns();
        r.world.phones = ['A'];
        await r.connects[0].answer(failed('phone'));

        expect(r.handles()).toEqual(['d2', 'd1']);
        expect(r.states()).toEqual({ d2: 'failed', d1: 'trying' });
    });

    it('keeps no mark for a choice that did not connect at all', async () => {
        const r = setup();
        r.world.phones = [];
        await r.choose(
            'd2',
            () => true,
            async () => null,
        );

        expect(r.states()).toEqual({});
    });

    describe('for several phones', () => {
        const both = () => {
            const r = setup();
            r.world.phones = ['A', 'B'];
            return r;
        };

        it('tries a device for the next phone after it failed for the first one', async () => {
            const r = both();
            await r.poke();
            await r.connects[0].answer(failed('phone'));
            expect(r.tries()).toEqual([
                ['A', 'd2'],
                ['B', 'd2'],
            ]);
            await r.connects[1].answer(failed('phone'));
            await r.poke();

            expect(r.connects).toHaveLength(2);
        });

        it('tries a used device for a phone that is wanted only later', async () => {
            const r = setup();
            await r.poke();
            await r.connects[0].answer(failed('phone'));
            r.world.phones = ['A', 'B'];
            await r.poke();

            expect(r.tries()).toEqual([
                ['A', 'd2'],
                ['B', 'd2'],
            ]);
        });

        it('tries all devices for the first phone before the next one', async () => {
            const r = both();
            r.two();
            await r.poke();
            for (let n = 0; n < 4; n += 1) await r.connects[n].answer(failed('phone'));

            expect(r.tries()).toEqual([
                ['A', 'd2'],
                ['A', 'd1'],
                ['B', 'd2'],
                ['B', 'd1'],
            ]);
        });

        it('comes back to the first phone for a new device', async () => {
            const r = both();
            await r.poke();
            await r.connects[0].answer(failed('phone'));
            r.world.devices = [{ handle: 'd3', label: 'three' }, ...r.world.devices];
            await r.connects[1].answer(failed('phone'));

            expect(r.tries().at(-1)).toEqual(['A', 'd3']);
        });

        it('goes to the next phone when all devices of the first belong to others', async () => {
            const r = both();
            r.world.devices = [{ handle: 'd2', label: 'two', platformHint: 'x' }];
            r.takenReads.mockImplementation(async (peerId?: string) =>
                peerId === 'A' ? new Set(['x']) : new Set<string>(),
            );
            await r.poke();

            expect(r.tries()).toEqual([['B', 'd2']]);
        });

        it('reads unreadable addresses once', async () => {
            const r = both();
            r.takenReads.mockRejectedValue(new Error('unreadable'));
            await r.poke();

            expect(r.takenReads).toHaveBeenCalledTimes(1);
            expect(r.connects).toEqual([]);
        });

        it('shows each phone only its own marks', async () => {
            const r = both();
            await r.poke();
            await r.connects[0].answer(failed('phone'));

            expect(r.states('A')).toEqual({ d2: 'failed' });
            expect(r.states('B')).toEqual({ d2: 'trying' });
            expect(r.trials.peerId).toBe('B');
        });

        it('runs a choice for a device that is tried for another phone', async () => {
            const r = both();
            await r.poke();
            await r.connects[0].answer(failed('phone'));
            void r.choose('d2');
            await turns();
            expect(r.states('A')).toEqual({ d2: 'next' });
            expect(r.trials.choosing).toBe(true);
            await r.connects[1].answer(failed('phone'));

            expect(r.tries().at(-1)).toEqual(['choice', 'd2']);
        });

        it('stops for every phone after a limit', async () => {
            const r = both();
            await r.poke();
            await r.connects[0].answer(failed('phone'));
            await r.connects[1].answer(failed('capacity'));
            r.two();
            await r.poke();

            expect(r.connects).toHaveLength(2);
        });
    });
});
