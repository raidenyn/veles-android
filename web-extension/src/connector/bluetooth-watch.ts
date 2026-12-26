// The repeated check for a radio that came back (design D2): one timer and at most one check.

export const BLUETOOTH_CHECK_DELAYS_MS = [5_000, 10_000, 20_000, 30_000] as const; // the last one repeats

export interface BluetoothWatchPorts {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
    /** True ends the watch: the radio is back, or the page shows something that time does not change. */
    check(): Promise<boolean>;
}

export class BluetoothWatch {
    private running = false;
    /** Increased by each stop, so that a late check does nothing. */
    private generation = 0;
    private step = 0;
    private timer: unknown = null;
    private inFlight: Promise<void> | null = null;

    constructor(private readonly ports: BluetoothWatchPorts) {}

    get active(): boolean {
        return this.running;
    }

    /** No effect while active. */
    start(): void {
        if (this.running) return;
        this.running = true;
        this.step = 0;
        if (this.inFlight === null) this.arm();
        else void this.inFlight.then(() => this.rearm());
    }

    /** True when it was active. */
    stop(): boolean {
        const wasRunning = this.running;
        this.running = false;
        this.generation += 1;
        if (this.timer !== null) this.ports.clearTimeout(this.timer);
        this.timer = null;
        return wasRunning;
    }

    /** Settles when no check is in flight, also after [stop]. */
    idle(): Promise<void> {
        return this.inFlight ?? Promise.resolve();
    }

    private rearm(): void {
        if (this.running && this.timer === null && this.inFlight === null) this.arm();
    }

    private arm(): void {
        const ms =
            BLUETOOTH_CHECK_DELAYS_MS[Math.min(this.step, BLUETOOTH_CHECK_DELAYS_MS.length - 1)];
        this.step += 1;
        this.timer = this.ports.setTimeout(() => {
            this.timer = null;
            this.inFlight = this.run(this.generation);
        }, ms);
    }

    private async run(generation: number): Promise<void> {
        let back = false;
        try {
            back = await this.ports.check();
        } catch {
            back = false;
        }
        this.inFlight = null;
        if (generation !== this.generation) return;
        if (back) this.running = false;
        else this.arm();
    }
}
