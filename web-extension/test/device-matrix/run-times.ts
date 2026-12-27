// The end of a run of a case with `times` (design D4), and the record of the locked case.

import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Case } from './case.ts';
import type { HostExit } from './computer.ts';
import { lockedRecord, type Sample } from './locked.ts';
import type { Attached } from './setup-run.ts';
import type { LogEntry } from './tap.ts';
import { clockOffset, endingTimes, missing, tailLeft, type Offset } from './times.ts';
import { waitFor, type Clock } from './waits.ts';

export async function offsets(attached: Attached, clock: Clock): Promise<Record<string, Offset>> {
    return {
        'phone a': await clockOffset(() => attached.phones.a.clock(), clock),
        'phone b': await clockOffset(() => attached.phones.b.clock(), clock),
        computer: await clockOffset(() => attached.devices.computer.clock(), clock),
    };
}

export interface Timing {
    before: Record<string, Offset>;
}

export async function startTiming(attached: Attached, clock: Clock): Promise<Timing> {
    const before = await offsets(attached, clock);
    const run = `case-${randomUUID().slice(0, 8)}`;
    await attached.phones.a.traceStart(run);
    await attached.phones.b.traceStart(run);
    return { before };
}

async function allExited(attached: Attached, clock: Clock): Promise<void> {
    const computer = attached.devices.computer;
    await waitFor(() => (computer.hostExits().every((host) => host.exit !== null) ? true : null), {
        what: 'the exit of every host',
        clock,
    }).catch(() => undefined); // `missing` names the host.
}

const hostText = (exits: HostExit[]): string =>
    exits.map((h) => `seen at=${h.seen} pid=${h.pid} exit=${h.exit} code=${h.code}`).join('\n');

interface Ending {
    /** `null` in a rehearsal, which keeps no times. */
    output: string | null;
    attached: Attached;
    clock: Clock;
    log: LogEntry[];
    timing: Timing;
    cleanedAt: number;
}

/** Waits for the hosts and the tail, then writes the times. Returns what makes the run not clean. */
export async function endTiming(ending: Ending): Promise<string[]> {
    const { output, attached, clock, log, timing, cleanedAt } = ending;
    await allExited(attached, clock);
    await clock.sleep(tailLeft(clock.now(), cleanedAt));
    const exits = await attached.devices.computer.endObserver();
    const traces = {
        'phone a': await attached.phones.a.traceKinds(),
        'phone b': await attached.phones.b.traceKinds(),
    };
    const after = await offsets(attached, clock);
    const times = endingTimes({ log, exits, traces, offsets: timing.before });
    const kinds = Object.fromEntries(
        Object.entries(traces).map(([name, events]) => [name, events.map((event) => event.kind)]),
    );
    const files: Record<string, string> = {
        'times.json': JSON.stringify(times, null, 4),
        'clock.json': JSON.stringify({ before: timing.before, after }, null, 4),
        'trace-kinds.json': JSON.stringify(kinds, null, 4),
        'host.txt': hostText(exits),
    };
    if (output !== null) await writeTimes(output, files);
    const none = exits.length === 0 ? ['the observer saw no host'] : [];
    return [...none, ...missing(times, exits)];
}

async function writeTimes(output: string, files: Record<string, string>): Promise<void> {
    for (const [name, text] of Object.entries(files)) {
        await writeFile(join(output, name), `${text}\n`);
    }
}

const samplesOf = (log: LogEntry[]): Sample[] =>
    log.flatMap((entry) => {
        const data = entry.data as { sample?: Sample } | null;
        return data?.sample ? [data.sample] : [];
    });

export const hasSamples = (test: Case): boolean => test.steps.some((step) => step.do === 'sample');

export async function storeLocked(output: string, log: LogEntry[]): Promise<string[]> {
    try {
        const record = lockedRecord(samplesOf(log));
        await writeFile(join(output, 'locked.json'), `${JSON.stringify(record, null, 4)}\n`);
        return [];
    } catch (error) {
        return [(error as Error).message];
    }
}
