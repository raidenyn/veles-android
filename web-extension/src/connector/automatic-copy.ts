// Whether a received code is copied by itself, and how the last such copy ended. No DOM and no
// `chrome`: the app gives the three ports.

import type { OtpEventRecord } from '../delivery/records';

/** A copy that has no answer after this long counts as failed. */
export const COPY_TIMEOUT_MS = 10_000;

export interface AutomaticCopyPorts {
    load(): Promise<boolean>;
    save(on: boolean): Promise<void>;
    /** True when the code is on the clipboard. It is not written after [limit]. */
    copy(code: string, limit: CopyLimit): Promise<boolean>;
    /** The code of this copy is gone: do not write it any more. */
    cancel(copyId: string): void;
}

export interface CopyLimit {
    copyId: string;
    /** Wall clock, milliseconds. */
    expiresAt: number;
}

export type AutomaticCopyState = 'loading' | 'off' | 'on';

export interface AutomaticCopyResult {
    peerId: string;
    outcome: 'copied' | 'failed';
    /** Grows with every shown result, so that two equal results can be told apart. */
    attempt: number;
}

export interface AutomaticCopyDeps {
    ports: AutomaticCopyPorts;
    onChange(): void;
    onSaveFailed(on: boolean): void;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    /** The wall time at which the event ends, or null when it is gone. */
    held(event: OtpEventRecord): number | null;
    newId(): string;
}

/** One copy that no shown result has superseded. */
interface OpenCopy {
    event: OtpEventRecord;
    /** Undefined until the answer, or the time limit. */
    ok?: boolean;
}

export class AutomaticCopy {
    private current: AutomaticCopyState = 'loading';
    private last: AutomaticCopyResult | null = null;
    private loading: Promise<void> = Promise.resolve();
    private saves: Promise<void> = Promise.resolve();
    /** The number of the newest choice of the user and of shown results. */
    private choice = 0;
    private shown = 0;
    /** The copies in the order of their requests. */
    private open: OpenCopy[] = [];
    private readonly timers = new Set<unknown>();
    /** The copies without an answer, by id, with their events. */
    private readonly unanswered = new Map<string, OtpEventRecord>();
    private disposed = false;

    constructor(private readonly deps: AutomaticCopyDeps) {}

    get state(): AutomaticCopyState {
        return this.current;
    }

    get result(): AutomaticCopyResult | null {
        return this.last;
    }

    load(): Promise<void> {
        this.loading = this.deps.ports.load().then(
            (on) => this.loaded(on),
            () => this.loaded(false),
        );
        return this.loading;
    }

    set(on: boolean): Promise<void> {
        if (this.current === 'loading' || this.disposed) return Promise.resolve();
        const choice = ++this.choice;
        if (!on) this.turnOff();
        this.saves = this.saves.then(() => this.save(on, choice));
        return this.saves;
    }

    async offer(event: OtpEventRecord): Promise<void> {
        await this.loading;
        if (this.current !== 'on' || this.disposed) return;
        const expiresAt = this.deps.held(event);
        if (expiresAt === null) return;
        const copy: OpenCopy = { event };
        this.open.push(copy);
        const ok = await this.copyInTime(event, expiresAt);
        if (!this.open.includes(copy) || this.current !== 'on' || this.disposed) return;
        copy.ok = ok;
        this.publish();
    }

    /**
     * Shows the newest copy once it has ended. A copy that was dropped because its code is gone
     * is no result and supersedes nothing: the one before it is then the newest.
     */
    private publish(): void {
        const newest = this.open.at(-1);
        if (newest?.ok === undefined) return;
        if (!newest.ok && this.deps.held(newest.event) === null) {
            this.open.pop();
            this.publish();
            return;
        }
        this.open = [];
        this.last = {
            peerId: newest.event.phoneInstallationId,
            outcome: newest.ok ? 'copied' : 'failed',
            attempt: ++this.shown,
        };
        this.deps.onChange();
    }

    /** Cancels the waiting copies whose events left the history. */
    retain(): void {
        for (const [copyId, event] of this.unanswered) {
            if (this.deps.held(event) !== null) continue;
            this.unanswered.delete(copyId);
            this.deps.ports.cancel(copyId);
        }
    }

    /** The user copied a code, so a failure is no longer worth showing. */
    copiedByHand(): void {
        // A failure that waits for a newer copy to be dropped is answered too.
        this.open = this.open.filter((copy) => copy.ok !== false);
        if (this.last?.outcome !== 'failed') return;
        this.last = null;
        this.deps.onChange();
    }

    dispose(): void {
        this.disposed = true;
        for (const timer of this.timers) this.deps.clearTimeout(timer);
        this.timers.clear();
    }

    private loaded(on: boolean): void {
        if (this.disposed) return;
        this.current = on ? 'on' : 'off';
        this.deps.onChange();
    }

    private turnOff(): void {
        this.current = 'off';
        this.last = null;
        // A copy that is still running belongs to the choice before this one.
        this.open = [];
        this.deps.onChange();
    }

    private async save(on: boolean, choice: number): Promise<void> {
        let saved = true;
        try {
            await this.deps.ports.save(on);
        } catch {
            saved = false;
        }
        if (choice !== this.choice || this.disposed) return;
        if (!saved) {
            this.deps.onSaveFailed(on);
        } else if (on) {
            this.current = 'on';
            this.deps.onChange();
        }
    }

    private copyInTime(event: OtpEventRecord, expiresAt: number): Promise<boolean> {
        const copyId = this.deps.newId();
        this.unanswered.set(copyId, event);
        const copy = this.deps.ports.copy(event.code, { copyId, expiresAt });
        const answered = () => void this.unanswered.delete(copyId);
        copy.then(answered, answered);
        return new Promise<boolean>((resolve) => {
            const timer = this.deps.setTimeout(() => done(false), COPY_TIMEOUT_MS);
            const done = (ok: boolean) => {
                if (this.timers.delete(timer)) this.deps.clearTimeout(timer);
                resolve(ok);
            };
            this.timers.add(timer);
            copy.then(done, () => done(false));
        });
    }
}
