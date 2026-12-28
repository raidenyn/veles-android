// Posts many codes in a row, while the case goes on.

import { Codes } from '../codes.ts';
import type { Action, PhoneTools } from '../phone.ts';

const BURST_CODES = 30;
const BURST_GAP = 1500;

export function create(phone: PhoneTools): Record<string, Action> {
    const { secret, clock } = phone.options;

    const postAll = async (): Promise<null> => {
        const codes = new Codes(Math.random, secret);
        for (let n = 0; n < BURST_CODES; n += 1) {
            if (n > 0) await clock.sleep(BURST_GAP);
            await phone.post(codes.make('burst'));
        }
        return null;
    };

    return {
        burst: () => {
            // The error is kept for `settled`, which the run awaits before it restores.
            phone.background(postAll().catch((error: unknown) => error));
            return Promise.resolve();
        },
    };
}
