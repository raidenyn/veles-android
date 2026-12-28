import { describe, expect, it } from 'vitest';

import type { LogEntry } from './tap.ts';
import { clockOffset, endingTimes, missing, tailLeft } from './times.ts';

const entry = (at: number, dir: LogEntry['dir'], by: LogEntry['by'], port = 1): LogEntry => ({
    at,
    port,
    dir,
    by,
    data: dir === 'out' ? { type: 'shutdown' } : {},
});

const offsets = {
    computer: { offset: 100, roundTrip: 10 },
    'phone a': { offset: 500, roundTrip: 30 },
    'phone b': { offset: -500, roundTrip: 20 },
};
const exits = [{ pid: 7, seen: 900, exit: 1150, code: 0 }];
const gone = (epoch_ms: number) => [{ peer: 'p', kind: 'disconnected', epoch_ms }];

describe('endingTimes', () => {
    it('counts from the first ending that the driver did not write', () => {
        const log = [
            entry(500, 'end', 'driver'),
            entry(1000, 'out', 'page'),
            entry(1100, 'end', 'chrome'),
        ];
        // Computer 1000 is local 900; phone a runs 500 ahead, phone b 500 behind.
        const times = endingTimes({
            log,
            exits,
            traces: { 'phone a': [...gone(100), ...gone(1700)], 'phone b': gone(460) },
            offsets,
        });
        expect(times).toEqual({
            from: 'ending',
            hostExitMs: 150,
            linkEndMs: { 'phone a': 300, 'phone b': 60 },
            uncertaintyMs: 20,
        });
    });

    it('counts from the exit of the host when the log has no ending', () => {
        const times = endingTimes({
            log: [entry(10, 'end', 'chrome', 2)],
            exits,
            traces: { 'phone a': gone(100_000), 'phone b': [] },
            offsets,
        });
        expect(times.from).toBe('host exit');
        expect(times.hostExitMs).toBeNull();
        expect(times.linkEndMs).toEqual({ 'phone a': 98_450, 'phone b': null });
    });

    it('names what is missing', () => {
        const left = [...exits, { pid: 8, seen: 1, exit: null, code: null }];
        const times = endingTimes({ log: [], exits: left, traces: { 'phone a': [] }, offsets });
        expect(missing(times, left)).toEqual(['no link end of phone a', 'no exit of host 8']);
    });
});

describe('clockOffset', () => {
    it('takes the offset of the shortest of five reads', async () => {
        const moments = [0, 100, 200, 210, 300, 400, 500, 600, 700, 800];
        const remote = [1000, 1205, 9, 9, 9];
        let at = 0;
        const clock = { now: () => moments[at++], sleep: async () => undefined };
        let read = 0;
        const result = await clockOffset(async () => remote[read++], clock);
        expect(result).toEqual({ offset: 1000, roundTrip: 10 });
        expect(read).toBe(5);
    });
});

describe('tailLeft', () => {
    it('counts 10 s from the clean-up', () => {
        expect(tailLeft(4000, 1000)).toBe(7000);
        expect(tailLeft(20_000, 1000)).toBe(0);
    });
});
