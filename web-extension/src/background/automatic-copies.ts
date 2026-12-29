// The automatic copies that the worker was asked for and that have not ended. Each one may write
// only while its code lives and the page has not cancelled it. No code is kept here.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AutomaticCopies {
    /** The running copies by id, each with the token of the page that asked for it. */
    private readonly running = new Map<string, { token: unknown; cancelled: boolean }>();

    constructor(private readonly now: () => number) {}

    /**
     * The admission of one copy, to ask directly before the write; null for a request without a
     * new id and a finite end time.
     */
    begin(copyId: unknown, expiresAt: unknown, token?: unknown): (() => boolean) | null {
        if (typeof copyId !== 'string' || !UUID.test(copyId) || this.running.has(copyId))
            return null;
        if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
        const copy = { token, cancelled: false };
        this.running.set(copyId, copy);
        return () => !copy.cancelled && this.now() < expiresAt;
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
