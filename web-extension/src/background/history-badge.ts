// The service worker's side of the stored codes: it removes what expired, sets the clean-up alarm
// and shows how many codes are live, for as long as a connector page owns the badge.

import {
    HISTORY_KEY,
    readLive,
    type HistoryLock,
    type SessionArea,
} from '../delivery/history-store';

export const BADGE_OWNER_KEY = 'veles.history.badge-owner';
export const EXPIRY_ALARM = 'veles.history.expiry';
/** Chrome's smallest alarm delay. */
const MIN_ALARM_MS = 30_000;
/** A page that froze with the lock must not stop the clean-up. */
const LOCK_WAIT_MS = 2_000;
const TITLE = 'Veles OTP';

export interface HistoryBadgeApi {
    area: SessionArea;
    lock: HistoryLock;
    wall(): number;
    /** Sets the badge text and the title in one task, for every tab. */
    setBadge(text: string, title: string): Promise<void>;
    /** Null clears the alarm. */
    setAlarm(when: number | null): Promise<void>;
}

export interface StealableLocks {
    request(name: string, options: LockOptions, callback: () => Promise<unknown>): Promise<unknown>;
}

export interface LockTimers {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}

/** Waits 2 s for the lock and then takes it: the storage call of the holder was already issued. */
export function stealingLock(locks: StealableLocks, timers: LockTimers): HistoryLock {
    return async <T>(operation: () => Promise<T>): Promise<T> => {
        let result!: T;
        let granted = false;
        const abort = new AbortController();
        const timer = timers.setTimeout(() => abort.abort(), LOCK_WAIT_MS);
        const run = async (): Promise<void> => {
            granted = true;
            timers.clearTimeout(timer);
            result = await operation();
        };
        try {
            await locks.request(HISTORY_KEY, { signal: abort.signal }, run);
        } catch (error) {
            if (granted || !abort.signal.aborted) throw error;
            await locks.request(HISTORY_KEY, { steal: true }, run);
        }
        return result;
    };
}

function title(count: number): string {
    if (count === 0) return TITLE;
    return `${TITLE}: ${count} recent code${count === 1 ? '' : 's'}`;
}

/** One pass of a queued operation: `again` when a page ended while it ran. */
type Pass<T> = { again: true } | { again: false; value: T };

export class HistoryBadge {
    private queue: Promise<unknown> = Promise.resolve();
    /** Advances when a page ends, before the first await: an operation that sees it moved restarts. */
    private epoch = 0;
    private readonly ending = new Set<Promise<void>>();

    constructor(private readonly api: HistoryBadgeApi) {}

    /** A page reports that the store changed. False when `admit` refuses its token. */
    changed(tabId: number, admit: () => Promise<boolean>): Promise<boolean> {
        return this.queued(() => this.changedPass(tabId, admit));
    }

    /** The clean-up alarm, and a change of the stored codes. */
    expired(): Promise<void> {
        return this.queued(() => this.expiredPass());
    }

    ended(tabId: number): Promise<void> {
        this.epoch += 1;
        const done = this.forget(tabId, true);
        this.ending.add(done);
        const remove = (): void => {
            this.ending.delete(done);
        };
        void done.then(remove, remove);
        return done;
    }

    private queued<T>(pass: () => Promise<Pass<T>>): Promise<T> {
        const run = async (): Promise<T> => {
            for (;;) {
                const result = await pass();
                if (!result.again) return result.value;
            }
        };
        const next = this.queue.then(run, run);
        this.queue = next.catch(() => undefined);
        return next;
    }

    private async changedPass(
        tabId: number,
        admit: () => Promise<boolean>,
    ): Promise<Pass<boolean>> {
        const epoch = this.epoch;
        if (!(await admit())) {
            await this.forget(tabId, false);
            return { again: false, value: false };
        }
        await this.api.area.set({ [BADGE_OWNER_KEY]: tabId });
        const count = await this.sweep();
        if (epoch !== this.epoch) return { again: true };
        await this.show(count);
        return { again: false, value: true };
    }

    private async expiredPass(): Promise<Pass<void>> {
        const epoch = this.epoch;
        const count = await this.sweep();
        await Promise.allSettled([...this.ending]);
        const owned = (await this.owner()) !== undefined;
        if (epoch !== this.epoch) return { again: true };
        if (owned) await this.show(count);
        return { again: false, value: undefined };
    }

    /** Removes what expired, sets the alarm for the next expiry and returns the live count. */
    private async sweep(): Promise<number> {
        const wall = this.api.wall();
        const { count, earliest } = await this.api.lock(() => readLive(this.api.area, wall));
        await this.api.setAlarm(earliest === null ? null : Math.max(earliest, wall + MIN_ALARM_MS));
        return count;
    }

    private async owner(): Promise<unknown> {
        return (await this.api.area.get(BADGE_OWNER_KEY))[BADGE_OWNER_KEY];
    }

    private async forget(tabId: number, clear: boolean): Promise<void> {
        if ((await this.owner()) !== tabId) return;
        if (clear) await this.show(0);
        await this.api.area.remove(BADGE_OWNER_KEY);
    }

    private show(count: number): Promise<void> {
        return this.api.setBadge(count === 0 ? '' : String(count), title(count));
    }
}
