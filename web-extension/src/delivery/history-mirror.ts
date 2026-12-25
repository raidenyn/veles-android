// The page's side of the stored history: it reads the store once, and afterwards writes what the
// history holds after each change.

import type { OtpHistory } from './history';
import {
    HISTORY_KEY,
    readLive,
    writeHistory,
    type HistoryLock,
    type HistorySnapshot,
    type SessionArea,
} from './history-store';

export interface HistoryPorts {
    area: SessionArea;
    lock: HistoryLock;
    /** Tells the service worker that the store changed. */
    notify(): void;
}

export type HistoryMirrorDeps = HistoryPorts & {
    history: Pick<OtpHistory, 'mark' | 'restore' | 'snapshot'>;
    wall(): number;
};

/** The worker takes the lock from a page that holds it too long; the storage call is out by then. */
function isStolenLock(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

export class HistoryMirror {
    private loaded = false;
    private stopped = false;
    private dirty = false;
    private writing: Promise<void> | null = null;

    constructor(private readonly deps: HistoryMirrorDeps) {}

    /** Never rejects. A rejected `phones()` counts as no known phone. */
    async load(phones: () => Promise<ReadonlySet<string>>): Promise<void> {
        const mark = this.deps.history.mark();
        const stored = await this.read();
        let known: ReadonlySet<string>;
        try {
            known = await phones();
        } catch {
            known = new Set();
        }
        if (this.stopped) return;
        this.deps.history.restore(stored, mark, known);
        this.loaded = true;
        this.changed();
        await this.writing;
    }

    changed(): void {
        this.dirty = true;
        if (!this.loaded || this.stopped || this.writing !== null) return;
        const done = (): void => {
            this.writing = null;
            if (this.dirty) this.changed();
        };
        this.writing = this.drain().then(done, done);
    }

    /** Ends the mirror without touching the store. */
    stop(): void {
        this.stopped = true;
    }

    private async read(): Promise<HistorySnapshot | null> {
        try {
            const result = await this.deps.lock(() => readLive(this.deps.area, this.deps.wall()));
            return result.live;
        } catch {
            return null;
        }
    }

    private async drain(): Promise<void> {
        while (this.dirty && !this.stopped) {
            this.dirty = false;
            await this.write();
            if (!this.stopped) this.deps.notify();
        }
    }

    private async write(): Promise<void> {
        try {
            await this.deps.lock(async () => {
                if (this.stopped) return;
                await writeHistory(this.deps.area, this.deps.history.snapshot());
            });
        } catch (error) {
            if (!isStolenLock(error)) await this.remove();
        }
    }

    /** Better no stored codes than old ones, after a write that failed. */
    private async remove(): Promise<void> {
        if (this.stopped) return;
        try {
            await this.deps.area.remove(HISTORY_KEY);
        } catch {
            // The store is out of reach; the worker removes what expires.
        }
    }
}
