// The automatic copies that the worker was asked for and that have not ended. Each one may write
// only while its code lives and the page has not cancelled it. No code is kept here.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AutomaticCopies {
    /** The ids of the running copies; true once a copy was cancelled. */
    private readonly cancelled = new Map<string, boolean>();

    constructor(private readonly now: () => number) {}

    /**
     * The admission of one copy, to ask directly before the write; null for a request without a
     * new id and a finite end time.
     */
    begin(copyId: unknown, expiresAt: unknown): (() => boolean) | null {
        if (typeof copyId !== 'string' || !UUID.test(copyId) || this.cancelled.has(copyId))
            return null;
        if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
        this.cancelled.set(copyId, false);
        return () => this.cancelled.get(copyId) === false && this.now() < expiresAt;
    }

    /** A cancel of an id that is not running is not stored. */
    cancel(copyId: unknown): void {
        if (typeof copyId === 'string' && this.cancelled.has(copyId))
            this.cancelled.set(copyId, true);
    }

    end(copyId: string): void {
        this.cancelled.delete(copyId);
    }
}
