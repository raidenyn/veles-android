import { WALL_STEP_TOLERANCE_MS, type HistorySnapshot, type StoredEntry } from './history-store';
import { MAX_EVENTS } from './event-bounds';
import type { OtpEventRecord } from './records';

/** A timer looks again at least this often: a sleeping computer may delay a long one. */
const MAX_TIMER_STEP_MS = 30_000;

export interface HistoryDeps {
    /** Milliseconds; may stand still while the computer sleeps. */
    monotonic(): number;
    /** Milliseconds; may be set by the user. */
    wall(): number;
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    onChange(): void;
}

/** The moment of one pull request, taken before the request leaves. */
export interface PullAnchor {
    readonly phoneId: string;
    readonly monotonic: number;
    readonly wall: number;
    readonly phoneGeneration: number;
    readonly generation: number;
}

interface Entry {
    event: OtpEventRecord;
    monotonicExpiry: number;
    wallExpiry: number;
}

export interface EventDeadline {
    /** Wall clock, milliseconds. */
    expiresAt: number;
    /** What is left, counted on both clocks of the history. */
    remainingMillis: number;
}

export interface LiveEvent {
    event: OtpEventRecord;
    remainingMillis: number;
}

/** What the history was when a restore was asked for: later clears and removals count. */
export interface RestoreMark {
    readonly generation: number;
    readonly phoneGenerations: ReadonlyMap<string, number>;
}

export function eventKey(event: OtpEventRecord): string {
    return `${event.phoneInstallationId}:${event.eventId}`;
}

/**
 * At most five events of all phones, in page memory only. A lifetime counts from the pull request
 * on both clocks and an event is expired as soon as either says so, so it can only expire earlier
 * than the phone said.
 */
export class OtpHistory {
    private readonly stored = new Map<string, Entry>();
    private readonly phoneGenerations = new Map<string, number>();
    private generation = 0;
    private highestWall = Number.NEGATIVE_INFINITY;
    private timer: unknown;

    constructor(private readonly deps: HistoryDeps) {}

    begin(phoneId: string): PullAnchor {
        return {
            phoneId,
            monotonic: this.deps.monotonic(),
            wall: this.readWall(),
            phoneGeneration: this.phoneGenerations.get(phoneId) ?? 0,
            generation: this.generation,
        };
    }

    /**
     * The anchor of a pushed event: it counts from now, and is as stale as [opened], the anchor of
     * its session's start.
     */
    arrived(opened: PullAnchor): PullAnchor {
        return { ...opened, monotonic: this.deps.monotonic(), wall: this.readWall() };
    }

    /** False when the anchor is stale: the history was cleared since the request. */
    merge(anchor: PullAnchor, events: readonly OtpEventRecord[]): boolean {
        if (
            anchor.generation !== this.generation ||
            anchor.phoneGeneration !== (this.phoneGenerations.get(anchor.phoneId) ?? 0)
        ) {
            return false;
        }
        // Read before adding: a step back empties the old entries, and counts the new ones from
        // the lower reading.
        const wall = Math.min(anchor.wall, this.readWall());
        for (const event of events) {
            const key = eventKey(event);
            const known = this.stored.get(key);
            const lifetime = event.remainingLifetime * 1_000;
            if (known === undefined && lifetime === 0) continue;
            this.stored.set(key, {
                event,
                monotonicExpiry: Math.min(
                    anchor.monotonic + lifetime,
                    known?.monotonicExpiry ?? Number.POSITIVE_INFINITY,
                ),
                wallExpiry: Math.min(
                    wall + lifetime,
                    known?.wallExpiry ?? Number.POSITIVE_INFINITY,
                ),
            });
        }
        this.settle();
        return true;
    }

    /** True while the event is held, also before the next purge of an expired one. */
    has(event: OtpEventRecord): boolean {
        return this.stored.has(eventKey(event));
    }

    /**
     * What is left of the event on the shorter of its two clocks, and the wall time at which that
     * ends, for a context that can read only the wall clock; null when it is not held or its time
     * is over.
     */
    deadline(event: OtpEventRecord): EventDeadline | null {
        const entry = this.stored.get(eventKey(event));
        if (entry === undefined) return null;
        const wall = this.deps.wall();
        const left = Math.min(
            entry.monotonicExpiry - this.deps.monotonic(),
            entry.wallExpiry - wall,
        );
        return left > 0 ? { expiresAt: wall + left, remainingMillis: left } : null;
    }

    /** True while the lifetime that counts from [anchor] is not over on either clock. */
    isLive(anchor: PullAnchor, event: OtpEventRecord): boolean {
        const lifetime = event.remainingLifetime * 1_000;
        return (
            this.deps.monotonic() < anchor.monotonic + lifetime &&
            this.deps.wall() < anchor.wall + lifetime
        );
    }

    mark(): RestoreMark {
        return {
            generation: this.generation,
            phoneGenerations: new Map(this.phoneGenerations),
        };
    }

    /**
     * Adds stored events without extending them. False after a clear since the mark. `phones` are
     * the ids whose events may show.
     */
    restore(
        stored: HistorySnapshot | null,
        mark: RestoreMark,
        phones: ReadonlySet<string>,
    ): boolean {
        if (mark.generation !== this.generation) return false;
        if (stored === null) return true;
        const wall = this.readWall();
        const from = Math.max(wall, stored.highestWall);
        this.highestWall = Math.max(this.highestWall, stored.highestWall);
        const allowed = stored.entries.filter(({ event }) => {
            const phone = event.phoneInstallationId;
            const unchanged =
                (mark.phoneGenerations.get(phone) ?? 0) === (this.phoneGenerations.get(phone) ?? 0);
            return unchanged && phones.has(phone);
        });
        for (const entry of allowed) this.restoreEntry(entry, from);
        if (allowed.length > 0) this.settle();
        return true;
    }

    /** The live entries in their stored form. */
    snapshot(): HistorySnapshot {
        this.purge();
        return {
            highestWall: Math.max(0, this.highestWall),
            entries: [...this.stored.values()].map(({ event, wallExpiry }) => ({
                event,
                wallExpiry,
            })),
        };
    }

    /** As `entries()`, with what is left of each lifetime on the shorter clock. */
    live(): readonly LiveEvent[] {
        const events = this.entries();
        const monotonic = this.deps.monotonic();
        const wall = this.deps.wall();
        return events.map((event) => {
            const entry = this.stored.get(eventKey(event)) as Entry;
            const left = Math.min(entry.monotonicExpiry - monotonic, entry.wallExpiry - wall);
            return { event, remainingMillis: left };
        });
    }

    private restoreEntry({ event, wallExpiry }: StoredEntry, from: number): void {
        const key = eventKey(event);
        const known = this.stored.get(key);
        this.stored.set(key, {
            event: known?.event ?? event,
            monotonicExpiry: Math.min(
                this.deps.monotonic() + wallExpiry - from,
                known?.monotonicExpiry ?? Number.POSITIVE_INFINITY,
            ),
            wallExpiry: Math.min(wallExpiry, known?.wallExpiry ?? Number.POSITIVE_INFINITY),
        });
    }

    /** Drops the expired and then the ones that expire first beyond the limit, and reports. */
    private settle(): void {
        this.removeExpired();
        const oldestFirst = [...this.stored].sort(
            ([a, x], [b, y]) => x.monotonicExpiry - y.monotonicExpiry || a.localeCompare(b),
        );
        for (const [key] of oldestFirst.slice(0, Math.max(0, oldestFirst.length - MAX_EVENTS))) {
            this.stored.delete(key);
        }
        this.arm();
        this.deps.onChange();
    }

    /** Live events, latest expiry first, ties by phone and event id. */
    entries(): readonly OtpEventRecord[] {
        this.purge();
        return [...this.stored]
            .sort(([a, x], [b, y]) => y.monotonicExpiry - x.monotonicExpiry || a.localeCompare(b))
            .map(([, entry]) => entry.event);
    }

    purge(): void {
        if (this.removeExpired()) {
            this.arm();
            this.deps.onChange();
        }
    }

    removePhone(phoneId: string): void {
        this.phoneGenerations.set(phoneId, (this.phoneGenerations.get(phoneId) ?? 0) + 1);
        let removed = false;
        for (const [key, entry] of this.stored) {
            if (entry.event.phoneInstallationId === phoneId) removed = this.stored.delete(key);
        }
        if (!removed) return;
        this.arm();
        this.deps.onChange();
    }

    clear(): void {
        this.generation += 1;
        const removed = this.stored.size > 0;
        this.stored.clear();
        this.arm();
        if (removed) this.deps.onChange();
    }

    /** Clear without a change notification, and cancel the timer. */
    dispose(): void {
        this.generation += 1;
        this.stored.clear();
        this.arm();
    }

    private readWall(): number {
        const wall = this.deps.wall();
        if (wall < this.highestWall - WALL_STEP_TOLERANCE_MS) {
            const removed = this.stored.size > 0;
            this.stored.clear();
            this.highestWall = wall;
            if (removed) {
                this.arm();
                this.deps.onChange();
            }
        }
        this.highestWall = Math.max(this.highestWall, wall);
        return wall;
    }

    private removeExpired(): boolean {
        const size = this.stored.size;
        const wall = this.readWall();
        const monotonic = this.deps.monotonic();
        for (const [key, entry] of this.stored) {
            if (monotonic >= entry.monotonicExpiry || wall >= entry.wallExpiry) {
                this.stored.delete(key);
            }
        }
        return this.stored.size < size;
    }

    private arm(): void {
        if (this.timer !== undefined) this.deps.clearTimeout(this.timer);
        this.timer = undefined;
        if (this.stored.size === 0) return;
        const monotonic = this.deps.monotonic();
        const wall = this.deps.wall();
        let wait = MAX_TIMER_STEP_MS;
        for (const entry of this.stored.values()) {
            wait = Math.min(wait, entry.monotonicExpiry - monotonic, entry.wallExpiry - wall);
        }
        this.timer = this.deps.setTimeout(
            () => {
                this.timer = undefined;
                this.purge();
                if (this.timer === undefined) this.arm();
            },
            Math.max(1, Math.ceil(wait)),
        );
    }
}
