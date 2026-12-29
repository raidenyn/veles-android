import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { initPairingCore, openHandleCount } from '../../src/pairing/core';
import { measure } from './page';

const PACKAGE_BYTES = new URL('../../rust-wasm/pkg/veles_crypto_bg.wasm', import.meta.url);

beforeAll(async () => {
    await initPairingCore(readFileSync(PACKAGE_BYTES));
});

describe('the pairing benchmark page', () => {
    it("counts the browser's four steps of each pairing after the warm-up", () => {
        let now = 0;

        // Each reading is one tick later, so each timed step counts 1.
        const times = measure({ warmup: 2, pairings: 3 }, () => (now += 1));

        expect(times).toEqual([4, 4, 4]);
        // Two readings for each step of five pairings: the phone's side is not timed.
        expect(now).toBe(40);
        expect(openHandleCount()).toBe(0);
    });
});
