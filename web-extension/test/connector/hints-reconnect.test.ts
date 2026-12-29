import { describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

import { hintsFromPeers, repositoryHintSource, type PeerHint } from '../../src/connector/hints';
import {
    RECONNECT_DELAYS_MS,
    RECONNECT_MAX_ATTEMPTS,
    RELEASE_DELAY_MS,
    ReconnectPolicy,
    type ReconnectAttempt,
    type ReconnectAttemptHandler,
    type ReconnectSuppressionReason,
} from '../../src/connector/reconnect';
import { IndexedDbIdentityStore } from '../../src/trust/identity';
import type { TrustSnapshot } from '../../src/trust/model';
import { ChromeTrustRepository } from '../../src/trust/repository';

class FakeClock {
    now = 0;
    private nextId = 1;
    private readonly tasks = new Map<number, { due: number; run: () => void }>();

    readonly setTimeout = (fn: () => void, ms: number): number => {
        const id = this.nextId;
        this.nextId += 1;
        this.tasks.set(id, { due: this.now + ms, run: fn });
        return id;
    };

    readonly clearTimeout = (handle: unknown): void => {
        if (typeof handle === 'number') this.tasks.delete(handle);
    };

    advance(ms: number): void {
        this.now += ms;
        for (const [id, task] of [...this.tasks]) {
            if (task.due <= this.now) {
                this.tasks.delete(id);
                task.run();
            }
        }
    }

    get pendingTimers(): number {
        return this.tasks.size;
    }
}

async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

const peer = (peerId: string, hint: string, label = 'Phone'): PeerHint => ({
    peerId,
    label,
    hint,
});

describe('trust-scoped hints', () => {
    it('ignores empty, control-character, oversized and malformed hints', () => {
        const peers = [
            peer('', 'winrt:no-peer'),
            peer('p1', ''),
            peer('p2', 'line\nbreak'),
            peer('p3', 'x'.repeat(257)),
            { peerId: 'p4', label: 'Phone' } as unknown as PeerHint,
        ];
        expect(hintsFromPeers(peers)).toEqual([]);
    });

    it('accepts a valid UTF-8 hint at the byte ceiling and trims only for display', () => {
        const hint = 'é'.repeat(128);
        const valid = hintsFromPeers([peer('p1', hint, '  Pixel  ')]);
        expect(valid).toEqual([{ peerId: 'p1', label: 'Pixel', hint }]);
    });

    it('calls only peers() and keeps the active family with an address', async () => {
        const record = (installationId: string, state: string, platformHint?: string) => ({
            installationId,
            label: installationId,
            state,
            platformHint,
        });
        const peers = vi.fn(async () => [
            record('p1', 'active', 'winrt:one'),
            record('p2', 'active_activation_pending', 'winrt:two'),
            record('p3', 'pending', 'winrt:three'),
            record('p4', 'active'),
        ]);
        const authenticated = vi.fn(async () => {
            throw new Error('must not authenticate');
        });
        const write = vi.fn();
        const source = repositoryHintSource({ peers, authenticated, write } as never);

        expect(await source.activePeers()).toEqual([
            { peerId: 'p1', label: 'p1', hint: 'winrt:one' },
            { peerId: 'p2', label: 'p2', hint: 'winrt:two' },
        ]);
        expect(peers).toHaveBeenCalledTimes(1);
        expect(authenticated).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
    });

    it('reads the real repository without authentication or connector hint mutation', async () => {
        const keys = new IndexedDbIdentityStore(new IDBFactory());
        let stored: TrustSnapshot | undefined;
        const writes: TrustSnapshot[] = [];
        const local = {
            restrict: vi.fn(async () => undefined),
            read: async () => structuredClone(stored),
            write: async (snapshot: TrustSnapshot) => {
                writes.push(structuredClone(snapshot));
                stored = structuredClone(snapshot);
            },
            clear: async () => {
                stored = undefined;
            },
        };
        let chain = Promise.resolve();
        const lock = async <T>(operation: () => Promise<T>): Promise<T> => {
            const result = chain.then(operation);
            chain = result.then(
                () => undefined,
                () => undefined,
            );
            return result;
        };
        const verifier = vi.fn(
            async (_peer: unknown, _stage: string, proof: Uint8Array) => proof[0] === 1,
        );
        const repository = new ChromeTrustRepository(
            keys,
            local,
            lock,
            verifier,
            () => 0,
            () => 1000,
            { id: crypto.randomUUID(), isAlive: async () => true },
        );

        const peerKey = await new IndexedDbIdentityStore(
            new IDBFactory(),
            crypto.randomUUID(),
        ).create();
        const peer = {
            installationId: peerKey.installationId,
            publicKey: peerKey.publicKey,
            label: 'Pixel',
            deviceType: 0,
            enrollmentTranscript: 'ab'.repeat(32),
        };
        await repository.addPending(peer);
        await repository.confirm(peer.installationId, 'complete', new Uint8Array([1]));
        await repository.confirm(peer.installationId, 'phone_active', new Uint8Array([1]));
        await repository.authenticated(peer.installationId, 'winrt:opaque', new Uint8Array([1]));
        verifier.mockClear();
        writes.length = 0;

        const source = repositoryHintSource(repository);
        expect(await source.activePeers()).toEqual([
            { peerId: peer.installationId, label: 'Pixel', hint: 'winrt:opaque' },
        ]);
        expect(verifier).not.toHaveBeenCalled();
        expect(local.restrict).toHaveBeenCalled();
        // The real read path performs repository maintenance writes; the
        // security property is that no authentication, new peer, proof or
        // connector hint mutation occurred.
        expect(writes.length).toBeGreaterThan(0);
        for (const snapshot of writes) {
            expect(snapshot.peers).toHaveLength(1);
            expect(snapshot.peers[0]?.installationId).toBe(peer.installationId);
            expect(snapshot.peers[0]?.platformHint).toBe('winrt:opaque');
            expect(snapshot.peers[0]?.state).toBe('active');
        }
    });
});

function makePolicy(clock: FakeClock, onAttempt: ReconnectAttemptHandler): ReconnectPolicy {
    return new ReconnectPolicy({
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        onAttempt,
    });
}

describe('bounded reconnect policy', () => {
    it('uses exactly three attempts with 1 s, 2 s and 4 s delays', async () => {
        const clock = new FakeClock();
        const attempts: ReconnectAttempt[] = [];
        const policy = makePolicy(clock, (attempt) => {
            attempts.push(attempt);
            return false;
        });

        expect(policy.schedule('host', { kind: 'search', reason: 'none' })).toBe(true);
        expect(RECONNECT_DELAYS_MS).toEqual([1_000, 2_000, 4_000]);

        clock.advance(999);
        await flush();
        expect(attempts).toHaveLength(0);
        clock.advance(1);
        await flush();
        expect(attempts.map((attempt) => attempt.attempt)).toEqual([1]);

        clock.advance(1_999);
        await flush();
        expect(attempts).toHaveLength(1);
        clock.advance(1);
        await flush();
        expect(attempts.map((attempt) => attempt.attempt)).toEqual([1, 2]);

        clock.advance(3_999);
        await flush();
        expect(attempts).toHaveLength(2);
        clock.advance(1);
        await flush();
        expect(attempts.map((attempt) => attempt.attempt)).toEqual([1, 2, 3]);
        expect(policy.attemptsFor('host')).toBe(RECONNECT_MAX_ATTEMPTS);
        expect(policy.isScheduled('host')).toBe(false);

        clock.advance(60_000);
        await flush();
        expect(attempts).toHaveLength(3);
    });

    it('resets a key to a fresh allowance after a successful attempt', async () => {
        const clock = new FakeClock();
        const attempts: ReconnectAttempt[] = [];
        const policy = makePolicy(clock, (attempt) => {
            attempts.push(attempt);
            return attempt.attempt === 2;
        });

        policy.schedule('host', { kind: 'search', reason: 'none' });
        clock.advance(1_000);
        await flush();
        clock.advance(2_000);
        await flush();
        expect(attempts.map((attempt) => attempt.attempt)).toEqual([1, 2]);
        expect(policy.attemptsFor('host')).toBe(0);
        expect(policy.isScheduled('host')).toBe(false);

        expect(policy.schedule('host', { kind: 'hint', peerId: 'p1', hint: 'h' })).toBe(true);
        clock.advance(1_000);
        await flush();
        expect(attempts.map((attempt) => attempt.attempt)).toEqual([1, 2, 1]);
    });

    it('isolates attempts and success per peer', async () => {
        const clock = new FakeClock();
        const attempts: ReconnectAttempt[] = [];
        const policy = makePolicy(clock, (attempt) => {
            attempts.push(attempt);
            return attempt.key === 'peer-a' && attempt.attempt === 1;
        });

        policy.schedule('peer-a', { kind: 'search', reason: 'none' });
        policy.schedule('peer-b', { kind: 'search', reason: 'none' });
        clock.advance(1_000);
        await flush();
        expect(policy.attemptsFor('peer-a')).toBe(0);
        expect(policy.attemptsFor('peer-b')).toBe(1);

        clock.advance(2_000);
        await flush();
        expect(attempts.filter((attempt) => attempt.key === 'peer-a')).toHaveLength(1);
        expect(attempts.filter((attempt) => attempt.key === 'peer-b')).toHaveLength(2);
    });

    it.each<ReconnectSuppressionReason>([
        'intentional_close',
        'shutdown',
        'incompatible_api',
        'missing_host',
    ])('suppresses pending and future recovery after %s', async (reason) => {
        const clock = new FakeClock();
        const attempts: ReconnectAttempt[] = [];
        const policy = makePolicy(clock, (attempt) => {
            attempts.push(attempt);
            return false;
        });

        policy.schedule('host', { kind: 'search', reason: 'none' });
        policy.schedule('peer', { kind: 'search', reason: 'none' });
        policy.suppress(reason);
        expect(policy.suppressed).toBe(true);
        expect(policy.suppressionReason).toBe(reason);
        expect(policy.schedule('later', { kind: 'search', reason: 'none' })).toBe(false);

        clock.advance(60_000);
        await flush();
        expect(attempts).toEqual([]);
        expect(clock.pendingTimers).toBe(0);
    });

    it('cancels only the user-disconnected peer and leaves other peers recoverable', async () => {
        const clock = new FakeClock();
        const attempts: ReconnectAttempt[] = [];
        const policy = makePolicy(clock, (attempt) => {
            attempts.push(attempt);
            return false;
        });

        policy.schedule('peer-a', { kind: 'search', reason: 'none' });
        policy.schedule('peer-b', { kind: 'search', reason: 'none' });
        policy.cancel('peer-a', 'user_disconnect');
        expect(policy.isSuppressed('peer-a')).toBe(true);
        expect(policy.isSuppressed('peer-b')).toBe(false);

        clock.advance(1_000);
        await flush();
        expect(attempts.filter((attempt) => attempt.key === 'peer-a')).toEqual([]);
        expect(attempts.filter((attempt) => attempt.key === 'peer-b')).toHaveLength(1);

        clock.advance(2_000);
        await flush();
        expect(attempts.filter((attempt) => attempt.key === 'peer-b')).toHaveLength(2);
    });

    it('BLE success with failed auth consumes attempts until the bound', async () => {
        const clock = new FakeClock();
        const attempts: number[] = [];
        // Each attempt reaches the transport level (a BLE connect would have
        // succeeded), but authentication fails, so it is not a success and the
        // three-attempt allowance is exhausted.
        const policy = makePolicy(clock, (attempt) => {
            attempts.push(attempt.attempt);
            return false;
        });

        policy.schedule('peer:p1', { kind: 'hint', peerId: 'p1', hint: 'winrt:one' });
        clock.advance(1_000);
        await flush();
        expect(attempts).toEqual([1]);
        clock.advance(2_000);
        await flush();
        expect(attempts).toEqual([1, 2]);
        clock.advance(4_000);
        await flush();
        expect(attempts).toEqual([1, 2, 3]);
        expect(policy.isExhausted('peer:p1')).toBe(true);
        expect(clock.pendingTimers).toBe(0);

        clock.advance(60_000);
        await flush();
        expect(attempts).toEqual([1, 2, 3]);
    });

    it('does nothing when a late timer or late async result arrives after intentional close', async () => {
        const clock = new FakeClock();
        const attempts: ReconnectAttempt[] = [];
        let resolveAttempt: ((value: boolean) => void) | undefined;
        const policy = makePolicy(clock, (attempt) => {
            attempts.push(attempt);
            return new Promise<boolean>((resolve) => {
                resolveAttempt = resolve;
            });
        });

        policy.schedule('host', { kind: 'search', reason: 'none' });
        clock.advance(1_000);
        await flush();
        expect(attempts).toHaveLength(1);

        policy.dispose();
        resolveAttempt?.(false);
        await flush();
        expect(clock.pendingTimers).toBe(0);

        // A captured stale callback cannot arm another attempt either.
        clock.advance(60_000);
        await flush();
        expect(attempts).toHaveLength(1);
    });
});

describe('reconnect cycle that waits for proof', () => {
    const TARGET = { kind: 'search', reason: 'none' } as const;

    async function fire(clock: FakeClock, ms: number): Promise<void> {
        clock.advance(ms);
        await flush();
        await flush();
    }

    function setup(outcomes: (boolean | 'unproven' | 'renewed')[] = []) {
        const clock = new FakeClock();
        const attempts: number[] = [];
        const exhausted: [string, unknown][] = [];
        const policy = new ReconnectPolicy({
            setTimeout: clock.setTimeout,
            clearTimeout: clock.clearTimeout,
            onAttempt: (attempt) => {
                attempts.push(attempt.attempt);
                return outcomes.shift() ?? false;
            },
            onExhausted: (key, target) => exhausted.push([key, target]),
        });
        return { clock, policy, attempts, exhausted };
    }

    it('takes its own first delay and keeps the later ones', async () => {
        const r = setup();

        r.policy.schedule('peer:a', TARGET, { firstDelayMs: 0 });
        await fire(r.clock, 0);
        expect(r.attempts).toEqual([1]);
        await fire(r.clock, 1_999);
        expect(r.attempts).toEqual([1]);
        await fire(r.clock, 1);
        await fire(r.clock, 4_000);

        expect(r.attempts).toEqual([1, 2, 3]);
    });

    it('keeps the count through unproven attempts and exhausts at the third loss', async () => {
        const r = setup(['unproven', 'unproven', 'unproven']);
        r.policy.schedule('host', TARGET);
        await fire(r.clock, 1_000);
        expect(r.clock.pendingTimers).toBe(0);

        expect(r.policy.schedule('host', TARGET)).toBe(true);
        await fire(r.clock, 1_999);
        expect(r.attempts).toEqual([1]);
        await fire(r.clock, 1);
        expect(r.attempts).toEqual([1, 2]);
        r.policy.schedule('host', TARGET);
        await fire(r.clock, 4_000);
        expect(r.exhausted).toEqual([]);

        expect(r.policy.schedule('host', TARGET)).toBe(false);
        expect(r.policy.isExhausted('host')).toBe(true);
        expect(r.exhausted).toEqual([['host', TARGET]]);
        expect(r.policy.schedule('host', TARGET)).toBe(false);
        expect(r.exhausted).toHaveLength(1);
    });

    it('starts the three attempts anew after a renewed one, the first after 5 s', async () => {
        const r = setup([false, false, 'renewed']);
        r.policy.schedule('peer:a', TARGET);
        for (const ms of [1_000, 2_000, 4_000]) await fire(r.clock, ms);
        expect(r.exhausted).toEqual([]);
        expect(r.policy.isScheduled('peer:a')).toBe(true);

        await fire(r.clock, RELEASE_DELAY_MS - 1);
        expect(r.attempts).toEqual([1, 2, 3]);
        await fire(r.clock, 1);
        for (const ms of [2_000, 4_000]) await fire(r.clock, ms);

        expect(r.attempts).toEqual([1, 2, 3, 1, 2, 3]);
        expect(r.exhausted).toEqual([['peer:a', TARGET]]);
    });

    it('ends a renewed cycle on cancel', async () => {
        const r = setup(['renewed']);
        r.policy.schedule('peer:a', TARGET);
        await fire(r.clock, 1_000);
        r.policy.cancel('peer:a');
        await fire(r.clock, 60_000);

        expect(r.attempts).toEqual([1]);
        expect(r.clock.pendingTimers).toBe(0);
    });

    it('treats a loss during an attempt as a failure of it', async () => {
        const clock = new FakeClock();
        let resolve!: (value: 'unproven') => void;
        const policy = makePolicy(clock, () => new Promise((done) => (resolve = done)));
        policy.schedule('host', TARGET);
        await fire(clock, 1_000);

        expect(policy.schedule('host', TARGET)).toBe(false);
        resolve('unproven');
        await flush();
        await flush();

        expect(clock.pendingTimers).toBe(1);
        expect(policy.isScheduled('host')).toBe(true);
    });

    it('starts a fresh cycle after a success that follows an unproven attempt', async () => {
        const r = setup(['unproven']);
        r.policy.schedule('host', TARGET);
        await fire(r.clock, 1_000);

        r.policy.noteSuccess('host');
        r.policy.schedule('host', TARGET);
        await fire(r.clock, 1_000);

        expect(r.attempts).toEqual([1, 1]);
    });

    it('reports an exhausted key once, with its target', async () => {
        const r = setup();
        r.policy.schedule('peer:a', TARGET);
        await fire(r.clock, 1_000);
        await fire(r.clock, 2_000);
        expect(r.exhausted).toEqual([]);
        await fire(r.clock, 4_000);
        await fire(r.clock, 60_000);

        expect(r.exhausted).toEqual([['peer:a', TARGET]]);
    });

    it.each([
        ['cancel', (policy: ReconnectPolicy) => policy.cancel('peer:a')],
        ['discard', (policy: ReconnectPolicy) => policy.discard('peer:a')],
        ['suppress', (policy: ReconnectPolicy) => policy.suppress('shutdown')],
        ['dispose', (policy: ReconnectPolicy) => policy.dispose()],
    ])('reports nothing after %s', async (_name, stop) => {
        const r = setup();
        r.policy.schedule('peer:a', TARGET);
        await fire(r.clock, 1_000);
        await fire(r.clock, 2_000);

        stop(r.policy);
        await fire(r.clock, 60_000);

        expect(r.exhausted).toEqual([]);
    });

    it('states one key without counting a waiting one as running', async () => {
        const r = setup(['unproven']);
        const none = { attempts: 0, scheduled: false, inFlight: false, exhausted: false };
        expect(r.policy.statusFor('host')).toEqual(none);
        r.policy.schedule('host', TARGET);
        await fire(r.clock, 1_000);
        r.policy.schedule('peer:a', TARGET);

        expect(r.policy.statusFor('host')).toEqual({ ...none, attempts: 1 });
        expect(r.policy.statusFor('peer:a')).toEqual({ ...none, scheduled: true });
        r.policy.discard('peer:a');
        expect(r.policy.scheduled).toBe(false);
        expect(r.policy.inFlight).toBe(false);
    });
});
