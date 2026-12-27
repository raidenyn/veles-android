import { describe, expect, it } from 'vitest';

import { SeededInput, campaign } from './seeded';

function inputs(seed: number): Uint8Array[] {
    const input = new SeededInput(seed);
    return Array.from({ length: 50 }, (_, index) =>
        index % 2 === 0 ? input.bytes(64) : input.mutate(Uint8Array.of(1, 2, 3, 4)),
    );
}

describe('seeded input', () => {
    it('gives the same inputs for the same seed', () => {
        expect(inputs(7)).toEqual(inputs(7));
    });

    it('always changes a valid message', () => {
        const valid = Uint8Array.of(0, 0, 0);
        const input = new SeededInput(3);
        for (let index = 0; index < 1_000; index += 1) {
            expect(input.mutate(valid)).not.toEqual(valid);
        }
    });

    it('changes a value and records it as the last input', () => {
        const valid = { version: 1, list: [{ name: 'a' }] };
        const input = new SeededInput(5);
        for (let index = 0; index < 1_000; index += 1) {
            expect(input.value(valid)).not.toEqual(valid);
        }
        expect(input.last.length).toBeGreaterThan(0);
        expect(valid).toEqual({ version: 1, list: [{ name: 'a' }] });
    });

    it('names seed, run and input when a run fails', async () => {
        const failing = campaign('sample', 11, 5, (input, run) => {
            input.mutate(Uint8Array.of(9, 9));
            expect(run).toBeLessThan(2);
        });
        await expect(failing).rejects.toThrow(/^campaign sample seed=11 run=2 input=[0-9a-f]+$/);
    });
});
