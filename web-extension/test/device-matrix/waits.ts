// Waiting for a state with a bounded timeout. The clock is passed in, so tests never sleep.

export interface Clock {
    now(): number;
    sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
};

export const DEFAULT_TIMEOUT = 30_000;
/** A product search lasts at most 300 s. */
export const MAX_TIMEOUT = 330_000;

export async function waitFor<T>(
    read: () => Promise<T | null> | T | null,
    options: { what: string; clock: Clock; timeout?: number; every?: number },
): Promise<T> {
    const { what, clock, timeout = DEFAULT_TIMEOUT, every = 200 } = options;
    const limit = clock.now() + timeout;
    for (;;) {
        const value = await read();
        if (value !== null) return value;
        const left = limit - clock.now();
        if (left <= 0) throw new Error(`"${what}" did not happen in ${timeout / 1000} s`);
        await clock.sleep(Math.min(every, left));
    }
}
