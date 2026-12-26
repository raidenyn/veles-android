// The wait after a link that this side closed (design D1): the OS keeps it for a few seconds, and
// a connect in that time reuses it, so the phone rejects the new hello.

import { RELEASE_DELAY_MS } from './reconnect';

export interface ReleaseTimers {
    now(): number;
    setTimeout(fn: () => void, ms: number): unknown;
}

export class LinkReleases {
    private closing: ReadonlySet<string> = new Set();
    /** When the last closed link to an address ended. */
    private readonly ended = new Map<string, number>();
    private waiters: (() => void)[] = [];

    constructor(private readonly timers: ReleaseTimers) {}

    /**
     * The addresses of all links that this side is closing now. One that is no longer among them
     * ended now. An empty address is ignored.
     */
    update(closing: ReadonlySet<string>): void {
        const now = this.timers.now();
        for (const [address, at] of this.ended) {
            if (now - at >= RELEASE_DELAY_MS) this.ended.delete(address);
        }
        for (const address of this.closing) {
            if (!closing.has(address)) this.ended.set(address, now);
        }
        this.closing = new Set([...closing].filter((address) => address !== ''));
        const waiters = this.waiters;
        this.waiters = [];
        for (const wake of waiters) wake();
    }

    /** True when a connect to the address meets no old link. */
    isFree(address: string | undefined): boolean {
        if (address === undefined || address === '') return true;
        return !this.closing.has(address) && this.remaining(address) === 0;
    }

    /** Settles when [isFree] is true. */
    async free(address: string | undefined): Promise<void> {
        while (address !== undefined && !this.isFree(address)) {
            await this.next(address);
        }
    }

    private remaining(address: string): number {
        const at = this.ended.get(address);
        return at === undefined ? 0 : Math.max(0, at + RELEASE_DELAY_MS - this.timers.now());
    }

    /** The next change of the closing links, or the end of the time left. */
    private next(address: string): Promise<void> {
        return new Promise((resolve) => {
            if (this.closing.has(address)) this.waiters.push(resolve);
            else this.timers.setTimeout(resolve, this.remaining(address));
        });
    }
}
