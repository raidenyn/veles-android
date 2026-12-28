// The times of an ending from the log, the phones' traces and the offsets of their clocks. The
// page, the tap and the host observer are on the computer's clock.

import type { HostExit } from './computer.ts';
import type { TraceEvent } from './phone.ts';
import type { LogEntry } from './tap.ts';
import type { Clock } from './waits.ts';

export interface Offset {
    offset: number;
    roundTrip: number;
}

export interface EndingTimes {
    from: 'ending' | 'host exit';
    hostExitMs: number | null;
    linkEndMs: Record<string, number | null>;
    uncertaintyMs: number;
}

const TAIL_MS = 10_000;

export async function clockOffset(read: () => Promise<number>, clock: Clock): Promise<Offset> {
    let best: Offset | null = null;
    for (let n = 0; n < 5; n += 1) {
        const before = clock.now();
        const remote = await read();
        const after = clock.now();
        if (best === null || after - before < best.roundTrip) {
            const offset = Math.round(remote - (before + after) / 2);
            best = { offset, roundTrip: after - before };
        }
    }
    return best as Offset;
}

function isEnding(entry: LogEntry): boolean {
    if (entry.by === 'driver') return false;
    if (entry.dir === 'control') return true;
    if (entry.dir === 'end') return entry.port === 1;
    return entry.dir === 'out' && (entry.data as { type?: unknown }).type === 'shutdown';
}

/** The first end of a link after `reference`, both in the tool's time; 1 s early is allowed. */
function linkEnd(events: TraceEvent[], offset: number, reference: number): number | null {
    const after = events
        .filter((event) => event.kind === 'disconnected')
        .map((event) => event.epoch_ms - offset - reference)
        .filter((ms) => ms > -1000)
        .sort((a, b) => a - b);
    return after[0] ?? null;
}

export function endingTimes(input: {
    log: LogEntry[];
    exits: HostExit[];
    traces: Record<string, TraceEvent[]>;
    offsets: Record<string, Offset>;
}): EndingTimes {
    const { log, exits, traces, offsets } = input;
    const ending = log.find(isEnding)?.at ?? null;
    const times = exits.flatMap((host) => (host.exit === null ? [] : [host.exit]));
    const firstExit = times.length > 0 ? Math.min(...times) : null;
    const reference = ending ?? firstExit;
    const computer = offsets.computer ?? { offset: 0, roundTrip: 0 };
    const linkEndMs = Object.fromEntries(
        Object.entries(traces).map(([phone, events]) => [
            phone,
            reference === null
                ? null
                : linkEnd(events, offsets[phone]?.offset ?? 0, reference - computer.offset),
        ]),
    );
    const phoneTrips = Object.keys(traces).map((phone) => offsets[phone]?.roundTrip ?? 0);
    return {
        from: ending === null ? 'host exit' : 'ending',
        hostExitMs: ending === null || firstExit === null ? null : firstExit - ending,
        linkEndMs,
        uncertaintyMs: Math.round((Math.max(0, ...phoneTrips) + computer.roundTrip) / 2),
    };
}

/** What makes a run with times not clean. */
export function missing(times: EndingTimes, exits: HostExit[]): string[] {
    const links = Object.entries(times.linkEndMs)
        .filter(([, ms]) => ms === null)
        .map(([phone]) => `no link end of ${phone}`);
    const hosts = exits.filter((host) => host.exit === null);
    return [...links, ...hosts.map((host) => `no exit of host ${host.pid}`)];
}

/** The milliseconds left of the tail after the clean-up, which comes after the ending. */
export function tailLeft(now: number, cleanUp: number): number {
    return Math.max(0, cleanUp + TAIL_MS - now);
}
