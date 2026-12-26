// The page tries the devices of a search itself, one at a time (design D4). This owns the order;
// the app gives it ports.

import type { ConnectOutcome } from './phone-connects';
import type { SearchDevice } from './search-devices';

export type TrialState = 'trying' | 'next' | 'failed';

export interface TrialPorts {
    /** The phone that may be tried now, else null. */
    wanted(): string | null;
    /** The devices of the search, newest first. */
    devices(): readonly SearchDevice[];
    /** The addresses that belong to other phones. */
    taken(peerId: string): Promise<ReadonlySet<string>>;
    connect(peerId: string, deviceHandle: string): Promise<ConnectOutcome>;
    onChange(): void;
}

interface Choice {
    handle: string;
    stillWanted: () => boolean;
    run: () => Promise<ConnectOutcome | null>;
    done: () => void;
}

export class SearchTrials {
    /** Devices tried, chosen or passed over in this search. */
    private readonly used = new Set<string>();
    private readonly failed = new Set<string>();
    /** A connection limit, Bluetooth or the bridge ended the tries of this search. */
    private halted = false;
    /** Increased by each reset: a run of an earlier search marks nothing. */
    private search = 0;
    private active: { handle: string; peerId: string | null; search: number } | null = null;
    private reading = false;
    private waiting: Choice | null = null;
    private idleWaiters: (() => void)[] = [];

    constructor(private readonly ports: TrialPorts) {}

    /** The phone of the running try, else null. */
    get peerId(): string | null {
        return this.active?.peerId ?? null;
    }

    /** True while a choice waits or runs. */
    get choosing(): boolean {
        return this.waiting !== null || (this.active !== null && this.active.peerId === null);
    }

    states(): ReadonlyMap<string, TrialState> {
        const states = new Map<string, TrialState>();
        for (const handle of this.failed) states.set(handle, 'failed');
        if (this.waiting !== null) states.set(this.waiting.handle, 'next');
        if (this.active !== null) states.set(this.active.handle, 'trying');
        return states;
    }

    poke(): void {
        if (this.busy() || this.halted) return;
        const peerId = this.ports.wanted();
        if (peerId === null || this.nextDevice() === undefined) return;
        this.reading = true;
        void this.tryNext(peerId);
    }

    /** A new search: every device may be tried again. A running try goes on. */
    reset(): void {
        this.search += 1;
        this.used.clear();
        this.failed.clear();
        this.halted = false;
    }

    /** Runs `run` after the running try, unless a newer choice came or it is no longer wanted. */
    choose(
        handle: string,
        stillWanted: () => boolean,
        run: () => Promise<ConnectOutcome | null>,
    ): Promise<void> {
        const active = this.active;
        if (active?.handle === handle && active.search === this.search) return Promise.resolve();
        this.waiting?.done();
        return new Promise((done) => {
            this.waiting = { handle, stillWanted, run, done };
            if (this.active === null && !this.reading) void this.runChoice();
            else this.ports.onChange();
        });
    }

    /** Forgets a choice that waits; one that runs goes on. */
    cancelChoice(): void {
        if (this.waiting === null) return;
        this.waiting.done();
        this.waiting = null;
        this.ports.onChange();
        this.settle();
    }

    /** Settles when neither a try nor a choice runs. */
    idle(): Promise<void> {
        if (!this.busy()) return Promise.resolve();
        return new Promise((resolve) => this.idleWaiters.push(resolve));
    }

    private busy(): boolean {
        return this.active !== null || this.reading || this.waiting !== null;
    }

    private nextDevice(): SearchDevice | undefined {
        return this.ports.devices().find((device) => !this.used.has(device.handle));
    }

    /** The newest unused device that belongs to no other phone; those are passed over. */
    private freeDevice(taken: ReadonlySet<string>): SearchDevice | undefined {
        for (let device = this.nextDevice(); device !== undefined; device = this.nextDevice()) {
            if (device.platformHint === undefined || !taken.has(device.platformHint)) return device;
            this.used.add(device.handle);
        }
        return undefined;
    }

    private async tryNext(peerId: string): Promise<void> {
        const taken = await this.ports.taken(peerId).catch(() => null);
        this.reading = false;
        if (this.waiting !== null) return this.runChoice();
        const wanted = taken !== null && this.ports.wanted() === peerId;
        const device = wanted ? this.freeDevice(taken) : undefined;
        if (device === undefined) return this.settle();
        const search = this.search;
        this.active = { handle: device.handle, peerId, search };
        this.ports.onChange();
        const outcome = await this.ports
            .connect(peerId, device.handle)
            .catch((): ConnectOutcome => ({ kind: 'stale' }));
        this.finish(device.handle, search, outcome);
    }

    private async runChoice(): Promise<void> {
        const choice = this.waiting;
        if (choice === null) return;
        this.waiting = null;
        if (!choice.stillWanted()) {
            choice.done();
            this.settle();
            this.poke();
            return;
        }
        const search = this.search;
        this.active = { handle: choice.handle, peerId: null, search };
        this.ports.onChange();
        const outcome = await choice.run().catch(() => null);
        choice.done();
        this.finish(choice.handle, search, outcome);
    }

    private finish(handle: string, search: number, outcome: ConnectOutcome | null): void {
        this.active = null;
        if (search === this.search) this.note(handle, outcome);
        if (this.waiting !== null) {
            void this.runChoice();
            return;
        }
        this.ports.onChange();
        this.poke();
        this.settle();
    }

    private note(handle: string, outcome: ConnectOutcome | null): void {
        if (outcome === null) return;
        this.used.add(handle);
        if (outcome.kind !== 'failed') return;
        if (outcome.scope === 'address' || outcome.scope === 'phone') this.failed.add(handle);
        else this.halted = true;
    }

    private settle(): void {
        if (this.busy()) return;
        const waiters = this.idleWaiters;
        this.idleWaiters = [];
        for (const wake of waiters) wake();
    }
}
