// One connect in flight for each phone, for automatic and user connects alike. The native connect
// cannot be cancelled, so ending a run only stops further attempts and drops a late result.

import { synthesizeInternal } from './errors';
import type { FailureScope } from './failure-scope';
import type { FailureLike } from './view-model';

export type ConnectOutcome =
    | { kind: 'connected' }
    | {
          kind: 'failed';
          scope: Exclude<FailureScope, 'occupied'>;
          failure: FailureLike;
          /** The phone rejected the session in the handshake. */
          refused?: true;
      }
    | { kind: 'stale' };

export type ConnectAttempt = () => Promise<
    ConnectOutcome | { kind: 'occupied'; failure: FailureLike }
>;

export interface ConnectTimers {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}

/** The host still opens or releases a link to the phone. */
const OCCUPIED_WAIT_MS = 1_000;
const OCCUPIED_WAITS = 5;
const STALE = { kind: 'stale' } as const;

interface Run {
    result: Promise<ConnectOutcome>;
    end(): void;
}

export class PhoneConnects {
    private readonly runs = new Map<string, Run>();

    constructor(private readonly timers: ConnectTimers) {}

    /** Joins the connect in flight for this phone. */
    run(peerId: string, attempt: ConnectAttempt): Promise<ConnectOutcome> {
        const current = this.runs.get(peerId);
        if (current !== undefined) return current.result;

        let ended = false;
        let wake: (() => void) | undefined;
        let stop!: (outcome: ConnectOutcome) => void;
        const stopped = new Promise<ConnectOutcome>((resolve) => (stop = resolve));
        const pause = (): Promise<void> =>
            new Promise<void>((resolve) => {
                const timer = this.timers.setTimeout(resolve, OCCUPIED_WAIT_MS);
                wake = () => {
                    this.timers.clearTimeout(timer);
                    resolve();
                };
            });
        const attempts = this.attempts(attempt, pause, () => ended);
        const run: Run = {
            result: Promise.race([attempts, stopped]),
            end: () => {
                ended = true;
                wake?.();
                stop(STALE);
            },
        };
        this.runs.set(peerId, run);
        void run.result.then(() => {
            if (this.runs.get(peerId) === run) this.runs.delete(peerId);
        });
        return run.result;
    }

    inFlight(peerId: string): boolean {
        return this.runs.has(peerId);
    }

    /** The phone is removed: its run ends as `stale`, and a new pairing does not join it. */
    end(peerId: string): void {
        const run = this.runs.get(peerId);
        this.runs.delete(peerId);
        run?.end();
    }

    /** Port loss or page end: every run ends as `stale` and is forgotten at once. */
    stop(): void {
        const runs = [...this.runs.values()];
        this.runs.clear();
        for (const run of runs) run.end();
    }

    private async attempts(
        attempt: ConnectAttempt,
        pause: () => Promise<void>,
        ended: () => boolean,
    ): Promise<ConnectOutcome> {
        try {
            for (let waits = 0; ; waits += 1) {
                const outcome = await attempt();
                if (outcome.kind !== 'occupied') return outcome;
                if (waits === OCCUPIED_WAITS) {
                    return { kind: 'failed', scope: 'phone', failure: outcome.failure };
                }
                await pause();
                if (ended()) return STALE;
            }
        } catch {
            return { kind: 'failed', scope: 'bridge', failure: synthesizeInternal('connect') };
        }
    }
}
