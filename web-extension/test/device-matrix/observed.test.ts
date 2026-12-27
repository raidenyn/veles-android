import { describe, expect, it } from 'vitest';

import { forbidden, nextMessage, openSession, pairedPeer, quietLeft } from './observed.ts';
import type { LogEntry } from './tap.ts';

const entry = (at: number, dir: LogEntry['dir'], data: object, port = 1): LogEntry => ({
    at,
    port,
    dir,
    by: dir === 'action' ? 'driver' : 'page',
    data,
});

const log = [
    entry(1000, 'out', { type: 'connect' }),
    entry(2000, 'in', { type: 'ready' }, 2),
    entry(3000, 'action', { action: 'ended' }),
    entry(4000, 'out', { type: 'connect' }, 2),
];

describe('nextMessage', () => {
    it('finds a message of the port or a later one, not one before the place', () => {
        expect(nextMessage(log, 0, { dir: 'out', type: 'connect', port: 1 })).toBe(0);
        expect(nextMessage(log, 1, { dir: 'out', type: 'connect', port: 1 })).toBe(3);
        expect(nextMessage(log, 0, { dir: 'in', type: 'ready', port: 3 })).toBe(-1);
    });
});

describe('forbidden', () => {
    it('finds a posted type after the place and ignores one before it', () => {
        expect(forbidden(log, 1, ['connect'])).toBe(log[3]);
        expect(forbidden(log.slice(0, 3), 1, ['connect'])).toBeNull();
    });
});

describe('quietLeft', () => {
    it('counts from the last ready', () => {
        expect(quietLeft(log, 14_000, { seconds: 30, since: 'ready' })).toBe(18_000);
        expect(quietLeft(log, 42_000, { seconds: 30, since: 'ready' })).toBe(0);
    });

    it('counts from a mark', () => {
        expect(quietLeft(log, 4000, { seconds: 10, since: 'ended' })).toBe(9000);
    });

    it('refuses a moment that is not in the log', () => {
        expect(() => quietLeft(log, 0, { seconds: 1, since: 'gone' })).toThrow('"gone"');
    });
});

describe('openSession', () => {
    it('reads no session on a handle that has none yet', async () => {
        const refused = new Error('debug probe: session  is not an open full session');
        await expect(openSession(Promise.reject(refused))).resolves.toBe('');
    });

    it('passes a session on and fails on any other error', async () => {
        await expect(openSession(Promise.resolve('1.2'))).resolves.toBe('1.2');
        await expect(openSession(Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    });
});

describe('pairedPeer', () => {
    const peer = (installationId: string, state: string) => ({ installationId, state });

    it('does not count a pairing that is still pending', () => {
        expect(pairedPeer([], [peer('p', 'pending')])).toBeUndefined();
    });

    it('takes the new active phone, also one that had a pending record', () => {
        const before = [peer('b', 'active'), peer('p', 'pending')];
        const after = [peer('b', 'active'), peer('p', 'active_activation_pending')];
        expect(pairedPeer(before, after)).toBe('p');
    });
});
