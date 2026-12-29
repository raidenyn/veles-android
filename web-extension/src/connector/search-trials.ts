// The page tries the devices of a search itself, one at a time (design D4). This owns the order;
// the app gives it ports.

import type { ConnectOutcome } from './phone-connects';
import type { SearchDevice } from './search-devices';

export type TrialState = 'trying' | 'next' | 'failed';

export interface TrialPorts {
    /** The phones that a device may be tried for now, the searched one first. */
    wanted(): readonly string[];
    /** The devices of the search, newest first. */
    devices(): readonly SearchDevice[];
    /** The addresses that belong to other phones. */
    taken(peerId: string): Promise<ReadonlySet<string>>;
    connect(peerId: string, deviceHandle: string): Promise<ConnectOutcome>;
    onChange(): void;
}

interface Choice {
    handle: string;
    peerId: string;
    stillWanted: () => boolean;
    run: () => Promise<ConnectOutcome | null>;
    done: () => void;
}

/** The run that holds the host: an automatic try, or a choice of the user. */
interface Active {
    handle: string;
    peerId: string;
    chosen: boolean;
    search: number;
}

/** For each phone, the devices that carry a mark. */
type Marks = Map<string, Set<string>>;

function mark(marks: Marks, peerId: string, handle: string): void {
    marks.set(peerId, (marks.get(peerId) ?? new Set()).add(handle));
}

export class SearchTrials {
    /** Devices tried, chosen or passed over in this search, for each phone. */
    private readonly used: Marks = new Map();
    private readonly failed: Marks = new Map();
    /** A connection limit, Bluetooth or the bridge ended the tries of this search. */
    private halted = false;
    /** Increased by each reset: a run of an earlier search marks nothing. */
    private search = 0;
    private active: Active | null = null;
    private reading = false;
    private waiting: Choice | null = null;
    private idleWaiters: (() => void)[] = [];

    constructor(private readonly ports: TrialPorts) {}

    /** The phone of the running try, else null. */
    get peerId(): string | null {
        return this.active?.chosen === false ? this.active.peerId : null;
    }

    /** True while a choice waits or runs. */
    get choosing(): boolean {
        return this.waiting !== null || this.active?.chosen === true;
    }

    /** What the list of the search for this phone says about each device. */
    states(peerId: string): ReadonlyMap<string, TrialState> {
        const states = new Map<string, TrialState>();
        for (const handle of this.failed.get(peerId) ?? []) states.set(handle, 'failed');
        if (this.waiting?.peerId === peerId) states.set(this.waiting.handle, 'next');
        if (this.active?.peerId === peerId) states.set(this.active.handle, 'trying');
        return states;
    }

    poke(): void {
        if (this.busy() || this.halted) return;
        const peerId = this.ports.wanted().find((each) => this.nextDevice(each) !== undefined);
        if (peerId === undefined) return;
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
        peerId: string,
        stillWanted: () => boolean,
        run: () => Promise<ConnectOutcome | null>,
    ): Promise<void> {
        if (this.isTrying(handle, peerId)) return Promise.resolve();
        this.waiting?.done();
        return new Promise((done) => {
            this.waiting = { handle, peerId, stillWanted, run, done };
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

    private isTrying(handle: string, peerId: string): boolean {
        const { active } = this;
        if (active?.search !== this.search) return false;
        return active.handle === handle && active.peerId === peerId;
    }

    private nextDevice(peerId: string): SearchDevice | undefined {
        const used = this.used.get(peerId);
        return this.ports.devices().find((device) => used?.has(device.handle) !== true);
    }

    /** The newest device unused for this phone and of no other one; those are passed over. */
    private freeDevice(peerId: string, taken: ReadonlySet<string>): SearchDevice | undefined {
        for (;;) {
            const device = this.nextDevice(peerId);
            if (device === undefined) return undefined;
            if (device.platformHint === undefined || !taken.has(device.platformHint)) return device;
            mark(this.used, peerId, device.handle);
        }
    }

    private async tryNext(peerId: string): Promise<void> {
        const taken = await this.ports.taken(peerId).catch(() => null);
        this.reading = false;
        if (this.waiting !== null) return this.runChoice();
        // Another poke would read the same unreadable addresses again.
        if (taken === null) return this.settle();
        const wanted = this.ports.wanted().includes(peerId);
        const device = wanted ? this.freeDevice(peerId, taken) : undefined;
        if (device === undefined) {
            // Another phone may still have a device to try.
            this.poke();
            this.settle();
            return;
        }
        const active = { handle: device.handle, peerId, chosen: false, search: this.search };
        this.active = active;
        this.ports.onChange();
        const outcome = await this.ports
            .connect(peerId, device.handle)
            .catch((): ConnectOutcome => ({ kind: 'stale' }));
        this.finish(active, outcome);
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
        const { handle, peerId } = choice;
        const active = { handle, peerId, chosen: true, search: this.search };
        this.active = active;
        this.ports.onChange();
        const outcome = await choice.run().catch(() => null);
        choice.done();
        this.finish(active, outcome);
    }

    private finish(ended: Active, outcome: ConnectOutcome | null): void {
        this.active = null;
        if (ended.search === this.search) this.note(ended, outcome);
        if (this.waiting !== null) {
            void this.runChoice();
            return;
        }
        this.ports.onChange();
        this.poke();
        this.settle();
    }

    private note({ handle, peerId }: Active, outcome: ConnectOutcome | null): void {
        if (outcome === null) return;
        mark(this.used, peerId, handle);
        if (outcome.kind !== 'failed') return;
        if (outcome.scope === 'address' || outcome.scope === 'phone')
            mark(this.failed, peerId, handle);
        else this.halted = true;
    }

    private settle(): void {
        if (this.busy()) return;
        const waiters = this.idleWaiters;
        this.idleWaiters = [];
        for (const wake of waiters) wake();
    }
}
