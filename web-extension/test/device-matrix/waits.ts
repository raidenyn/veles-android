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

export interface Stoppable extends Clock {
    readonly stopped: boolean;
    /** Aborted by `stop`, for what waits without a sleep. */
    readonly signal: AbortSignal;
    /** Ends every sleep, so that whatever waits fails now. */
    stop(): void;
    /** Sleeps again: what puts the devices back waits too. */
    resume(): void;
}

export function stoppable(clock: Clock): Stoppable {
    let stopped = false;
    let abort = new AbortController();
    const wake = new Set<(error: Error) => void>();
    const ended = () => new Error('the run was stopped');
    return {
        get stopped() {
            return stopped;
        },
        now: () => clock.now(),
        sleep: (ms) =>
            new Promise((resolve, reject) => {
                if (stopped) return reject(ended());
                wake.add(reject);
                void clock.sleep(ms).then(() => {
                    wake.delete(reject);
                    resolve();
                });
            }),
        get signal() {
            return abort.signal;
        },
        stop() {
            stopped = true;
            abort.abort();
            for (const reject of wake) reject(ended());
            wake.clear();
        },
        resume() {
            stopped = false;
            abort = new AbortController();
        },
    };
}
