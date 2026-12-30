// The automatic copies that the worker was asked for and that have not ended. Each one may write
// only while its code lives and the page has not cancelled it. No code is kept here.

import type { CopyEnd } from './clipboard';

export interface RunningCopy {
    /** To ask directly before the write. */
    live(): boolean;
    end: CopyEnd;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AutomaticCopies {
    /** The running copies by id, each with the token of the page that asked for it. */
    private readonly running = new Map<string, { token: unknown; cancelled: boolean }>();

    constructor(
        private readonly now: () => number,
        private readonly monotonic: () => number,
    ) {}

    /**
     * One copy that may run; null for a request without a new id and a finite end time. The time
     * that is left now also counts on the monotonic clock, so a wall clock that is set back
     * later does not extend it.
     */
    begin(copyId: unknown, expiresAt: unknown, token?: unknown): RunningCopy | null {
        if (typeof copyId !== 'string' || !UUID.test(copyId) || this.running.has(copyId))
            return null;
        if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
        const copy = { token, cancelled: false };
        this.running.set(copyId, copy);
        const monotonicEnd = this.monotonic() + expiresAt - this.now();
        const remaining = () => Math.min(expiresAt - this.now(), monotonicEnd - this.monotonic());
        return {
            live: () => !copy.cancelled && remaining() > 0,
            end: { expiresAt, remaining },
        };
    }

    /**
     * Takes effect at once. False for a running copy of another token; a cancel of an id that is
     * not running is not stored.
     */
    cancel(copyId: unknown, token?: unknown): boolean {
        const copy = typeof copyId === 'string' ? this.running.get(copyId) : undefined;
        if (copy === undefined) return true;
        if (copy.token !== token) return false;
        copy.cancelled = true;
        return true;
    }

    end(copyId: string): void {
        this.running.delete(copyId);
    }
}
