// The automatic copies that the worker was asked for and that have not ended. Each one may write
// only while its code lives and the page has not cancelled it. No code is kept here.

import type { CopyEnd } from './clipboard';

export interface RunningCopy {
    /** To ask directly before the write. */
    live(): boolean;
    end: CopyEnd;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

export class AutomaticCopies {
    /** The running copies by id, each with the token of the page that asked for it. */
    private readonly running = new Map<string, { token: unknown; cancelled: boolean }>();

    constructor(
        private readonly now: () => number,
        private readonly monotonic: () => number,
    ) {}

    /**
     * One copy that may run; null for a request without a new id, a finite end time and a finite
     * time left. The shorter of the two also counts on the monotonic clock, so a wall clock that
     * is set back does not extend it later, and before the request arrived by no more than the
     * time since the page read the time left.
     */
    begin(
        copyId: unknown,
        expiresAt: unknown,
        remainingMillis: unknown,
        token?: unknown,
    ): RunningCopy | null {
        if (typeof copyId !== 'string' || !UUID.test(copyId) || this.running.has(copyId))
            return null;
        if (!isFiniteNumber(expiresAt) || !isFiniteNumber(remainingMillis)) return null;
        const copy = { token, cancelled: false };
        this.running.set(copyId, copy);
        const monotonicEnd = this.monotonic() + Math.min(expiresAt - this.now(), remainingMillis);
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
