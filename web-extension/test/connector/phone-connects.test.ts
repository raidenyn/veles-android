import { describe, expect, it, vi } from 'vitest';

import { synthesizeInternal } from '../../src/connector/errors';
import {
    PhoneConnects,
    type ConnectAttempt,
    type ConnectOutcome,
} from '../../src/connector/phone-connects';

const busy = synthesizeInternal('already_connected');
const occupied = { kind: 'occupied', failure: busy } as const;
const connected = { kind: 'connected' } as const;

async function turns(): Promise<void> {
    for (let n = 0; n < 10; n += 1) await Promise.resolve();
}

function setup() {
    const armed: { fn: () => void; ms: number; live: boolean }[] = [];
    const connects = new PhoneConnects({
        setTimeout: (fn: () => void, ms: number) => armed.push({ fn, ms, live: true }) - 1,
        clearTimeout: (handle: unknown) => {
            armed[handle as number].live = false;
        },
    });
    const elapse = async () => {
        await turns();
        const next = armed.find((each) => each.live);
        if (!next) return false;
        next.live = false;
        next.fn();
        await turns();
        return true;
    };
    return { connects, armed, elapse };
}

function sequence(...outcomes: Awaited<ReturnType<ConnectAttempt>>[]) {
    return vi.fn(async () => outcomes.shift() ?? occupied);
}

function held() {
    let resolve!: (outcome: ConnectOutcome) => void;
    const attempt = vi.fn(() => new Promise<ConnectOutcome>((done) => (resolve = done)));
    return { attempt, resolve: (outcome: ConnectOutcome) => resolve(outcome) };
}

describe('PhoneConnects', () => {
    it('joins a second request for the same phone', async () => {
        const r = setup();
        const link = held();
        const first = r.connects.run('a', link.attempt);
        const second = r.connects.run('a', link.attempt);
        expect(r.connects.inFlight('a')).toBe(true);
        link.resolve(connected);

        expect(await first).toEqual(connected);
        expect(await second).toEqual(connected);
        expect(link.attempt).toHaveBeenCalledTimes(1);
        expect(r.connects.inFlight('a')).toBe(false);
    });

    it('runs two phones side by side', async () => {
        const r = setup();
        const a = held();
        const b = held();
        const first = r.connects.run('a', a.attempt);
        const second = r.connects.run('b', b.attempt);
        b.resolve(connected);

        expect(await second).toEqual(connected);
        expect(r.connects.inFlight('a')).toBe(true);
        a.resolve(connected);
        await first;
    });

    it('waits one second for a held link and tries again', async () => {
        const r = setup();
        const attempt = sequence(occupied, occupied, occupied, occupied, connected);
        const result = r.connects.run('a', attempt);

        while (await r.elapse());

        expect(await result).toEqual(connected);
        expect(r.armed.map((each) => each.ms)).toEqual([1_000, 1_000, 1_000, 1_000]);
        expect(attempt).toHaveBeenCalledTimes(5);
    });

    it('gives up after five waits', async () => {
        const r = setup();
        const attempt = sequence();
        const result = r.connects.run('a', attempt);

        while (await r.elapse());

        expect(await result).toEqual({ kind: 'failed', scope: 'phone', failure: busy });
        expect(r.armed).toHaveLength(5);
        expect(attempt).toHaveBeenCalledTimes(6);
    });

    it('ends a run that waits, with no later attempt', async () => {
        const r = setup();
        const attempt = sequence();
        const result = r.connects.run('a', attempt);
        await turns();

        r.connects.stop();

        expect(await result).toEqual({ kind: 'stale' });
        expect(await r.elapse()).toBe(false);
        expect(attempt).toHaveBeenCalledTimes(1);
    });

    it('ends the run of one phone and leaves the others', async () => {
        const r = setup();
        const first = r.connects.run('a', held().attempt);
        void r.connects.run('b', held().attempt);

        r.connects.end('a');

        expect(await first).toEqual({ kind: 'stale' });
        expect(r.connects.inFlight('a')).toBe(false);
        expect(r.connects.inFlight('b')).toBe(true);
    });

    it('ends a held attempt and starts afresh afterwards', async () => {
        const r = setup();
        const old = held();
        const first = r.connects.run('a', old.attempt);
        r.connects.stop();
        expect(r.connects.inFlight('a')).toBe(false);
        const next = held();
        const second = r.connects.run('a', next.attempt);

        expect(await first).toEqual({ kind: 'stale' });
        old.resolve(connected);
        await turns();
        expect(r.connects.inFlight('a')).toBe(true);
        next.resolve(connected);
        expect(await second).toEqual(connected);
        expect(next.attempt).toHaveBeenCalledTimes(1);
    });

    it('reports an attempt that throws as a bridge failure', async () => {
        const r = setup();

        expect(await r.connects.run('a', () => Promise.reject(new Error('boom')))).toEqual({
            kind: 'failed',
            scope: 'bridge',
            failure: synthesizeInternal('connect'),
        });
    });
});
