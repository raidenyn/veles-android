// The page of `scripts/benchmark-pairing.mjs`: whole pairings on the packaged core. Only the
// browser's own work is counted (party B: start, exchange, confirm, finish); the phone's side
// runs too, outside the count.
import { pairing_command } from '../../rust-wasm/pkg/veles_crypto.js';
import { PairingExecution, initPairingCore } from '../../src/pairing/core';
import { contextOf } from '../pairing/enrollment-harness';

export interface Counts {
    warmup: number;
    pairings: number;
}

const CAPS = Uint8Array.of(0x01, 0x02);

/** One command of the phone's side (party A). Returns the payload behind the status byte. */
function phone(command: number[]): Uint8Array {
    const response = pairing_command(Uint8Array.from(command));
    if (response[0] !== 0) throw new Error(`the phone's core refused command ${command[1]}`);
    return response.slice(1);
}

/** A public context as a real pairing builds it, with a new id and new nonces. */
function newContext(): Uint8Array {
    const random = (bytes: number) => crypto.getRandomValues(new Uint8Array(bytes));
    return contextOf(random(16), random(16), random(16), CAPS, CAPS);
}

/** Six digits without modulo bias: a value above the last whole million is drawn again. */
function newCode(): string {
    const limit = 2 ** 32 - (2 ** 32 % 1_000_000);
    let value: number;
    do [value] = crypto.getRandomValues(new Uint32Array(1));
    while (value >= limit);
    return String(value % 1_000_000).padStart(6, '0');
}

/** The time of the browser's steps in one pairing, in the unit of `now`. */
function pairOnce(now: () => number): number {
    let total = 0;
    const timed = <T>(step: () => T): T => {
        const before = now();
        const result = step();
        total += now() - before;
        return result;
    };
    const code = newCode();
    const context = newContext();
    const digits = [...code].map((digit) => digit.charCodeAt(0));
    const started = phone([1, 1, 1, ...digits, ...context]);
    const handle = [...started.slice(0, 8)];
    try {
        const { execution, point } = timed(() => PairingExecution.start(code, context));
        try {
            const confirmation = phone([1, 2, ...handle, ...point]);
            timed(() => execution.exchange(started.slice(8)));
            const answer = timed(() => execution.confirm(confirmation));
            phone([1, 3, ...handle, ...answer]);
            const key = timed(() => execution.finish());
            const shared = phone([1, 4, ...handle]);
            if (shared.join() !== key.join()) throw new Error('the two keys differ');
        } finally {
            execution.close();
        }
    } finally {
        pairing_command(Uint8Array.from([1, 5, ...handle]));
    }
    return total;
}

/** The times of `pairings` pairings, after `warmup` pairings that are not reported. */
export function measure({ warmup, pairings }: Counts, now: () => number): number[] {
    const times = Array.from({ length: warmup + pairings }, () => pairOnce(now));
    return times.slice(warmup);
}

/** The entry the script calls in the browser. */
export async function run(counts: Counts): Promise<number[]> {
    await initPairingCore();
    return measure(counts, () => performance.now());
}
