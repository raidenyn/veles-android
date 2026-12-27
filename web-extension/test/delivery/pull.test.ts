import { describe, expect, it, vi } from 'vitest';
import { OtpHistory } from '../../src/delivery/history';
import { PULL_RESPONSE_TIMEOUT_MS, PullClient } from '../../src/delivery/pull';
import type { ApplicationHandler } from '../../src/session/engine';
import { SessionReject } from '../../src/session/reject';
import { RecordType, SessionClass } from '../../src/session/wire';

const PHONE = '000102030405060708090a0b0c0d0e0f';

function fromHex(text: string): number[] {
    return (text.match(/../g) ?? []).map((byte) => parseInt(byte, 16));
}

function eventBytes(n: number, lifetime = 60): number[] {
    return [
        ...fromHex(PHONE),
        ...new Array<number>(15).fill(0),
        n,
        ...new Array<number>(8).fill(0),
        0,
        0,
        (lifetime >> 8) & 0xff,
        lifetime & 0xff,
        0,
        1,
        0x30 + n,
        0,
        0,
        ...new Array<number>(8).fill(0),
        0,
        0x54,
        0x48,
        0x42,
    ];
}

const pullEvents = (...events: number[][]) => Uint8Array.from([events.length, ...events.flat()]);
const policy = (value: number, flags: number) => Uint8Array.of(value, flags);
const BLOCKED = policy(0, 0x08);
const EVENT_ID = (n: number) => `${'00'.repeat(15)}0${n}`;

class Harness {
    monotonic = 0;
    wall = 10_000_000;
    readonly timers = new Map<number, { fn: () => void; ms: number }>();
    private next = 1;
    readonly send = vi.fn(async () => undefined);
    readonly close = vi.fn();
    readonly onChange = vi.fn();
    readonly onFailed = vi.fn();
    readonly onAnswered = vi.fn();
    readonly onCopyable = vi.fn();
    readonly history = new OtpHistory({
        monotonic: () => this.monotonic,
        wall: () => this.wall,
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        onChange: () => undefined,
    });
    readonly client = new PullClient({
        history: this.history,
        send: this.send,
        close: this.close,
        onChange: this.onChange,
        onFailed: this.onFailed,
        onAnswered: this.onAnswered,
        onCopyable: this.onCopyable,
        setTimeout: (fn, ms) => {
            const id = this.next++;
            this.timers.set(id, { fn, ms });
            return id;
        },
        clearTimeout: (handle) => {
            this.timers.delete(handle as number);
        },
    });

    fire(): void {
        for (const [id, timer] of [...this.timers]) {
            this.timers.delete(id);
            timer.fn();
        }
    }

    session(handle = 'h1', sessionClass: SessionClass = SessionClass.FULL) {
        const shared = this.client.handlerFor(handle, PHONE);
        const handler = shared.forSession?.({
            sessionIdPrefix: new Uint8Array(8),
            sessionClass,
            peerId: PHONE,
            et: null,
            peerState: 1,
            recovery: null,
        });
        if (handler === undefined) throw new Error('no session handler');
        return handler;
    }

    /** Opens a full session, so one pull is outstanding. */
    async open(handle = 'h1'): Promise<ApplicationHandler> {
        const handler = this.session(handle);
        await handler.unprompted?.();
        return handler;
    }
}

type Reply = (type: number, body: Uint8Array) => Promise<void>;

const replies = () => vi.fn<Reply>(async () => undefined);

/** A pull that joins the outstanding one, with its outcome captured. */
function watch(harness: Harness, handle = 'h1') {
    const outcome = harness.client.pull(handle);
    outcome.catch(() => undefined);
    return outcome;
}

describe('PullClient', () => {
    it('full session pulls once at open', async () => {
        const h = new Harness();

        const sent = await h.session().unprompted?.();

        expect(sent).toEqual([{ type: RecordType.PULL_REQUEST, body: new Uint8Array(0) }]);
        expect(h.client.state('h1')).toEqual({ kind: 'pulling' });
        expect([...h.timers.values()].map((t) => t.ms)).toEqual([PULL_RESPONSE_TIMEOUT_MS]);
        expect(h.send).not.toHaveBeenCalled();
    });

    it.each([SessionClass.ACTIVATION_RECOVERY, SessionClass.FULL_PENDING_PEER])(
        '%s does not pull',
        async (sessionClass) => {
            const h = new Harness();

            const sent = await h.session('h1', sessionClass).unprompted?.();

            expect(sent ?? []).toEqual([]);
            expect(h.client.state('h1')).toBeUndefined();
            expect(h.timers.size).toBe(0);
        },
    );

    it('answer is merged then acknowledged', async () => {
        const h = new Harness();
        const handler = await h.open();
        const sizes: number[] = [];
        const reply = vi.fn<Reply>(async () => {
            sizes.push(h.history.entries().length);
        });

        await handler.handle(
            RecordType.PULL_EVENTS,
            pullEvents(eventBytes(1), eventBytes(2)),
            reply,
        );

        expect(sizes).toEqual([2, 2]);
        expect(reply.mock.calls.map(([type, body]) => [type, body.length])).toEqual([
            [RecordType.EVENT_ACK, 32],
            [RecordType.EVENT_ACK, 32],
        ]);
        expect(Array.from(reply.mock.calls[0][1])).toEqual([
            ...fromHex(PHONE),
            ...fromHex(EVENT_ID(1)),
        ]);
        expect(h.client.state('h1')).toEqual({ kind: 'received', count: 2 });
        expect(h.timers.size).toBe(0);
    });

    it('known and expired events are acknowledged', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());
        watch(h);
        const reply = replies();

        await handler.handle(
            RecordType.PULL_EVENTS,
            pullEvents(eventBytes(1), eventBytes(2, 0)),
            reply,
        );

        expect(reply).toHaveBeenCalledTimes(2);
    });

    it('only expired events', async () => {
        const h = new Harness();
        const handler = await h.open();

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1, 0)), replies());

        expect(h.client.state('h1')).toEqual({ kind: 'empty' });
    });

    it.each([
        ['events', RecordType.PULL_EVENTS, pullEvents()],
        ['a blocked report', RecordType.PHONE_POLICY_STATE, BLOCKED],
    ])('reports a pull answered with %s', async (_name, type, body) => {
        const h = new Harness();
        const handler = await h.open();
        expect(h.client.has('h1')).toBe(true);

        await handler.handle(type, body, replies());

        expect(h.onAnswered.mock.calls).toEqual([['h1']]);
    });

    it('a broken record sequence only interrupts the pull', async () => {
        const h = new Harness();
        await h.open();
        const pulled = watch(h);

        h.client.sessionClosed('h1', 'record_invalid');

        await expect(pulled).rejects.toThrow('pull: interrupted');
        expect(h.onFailed).not.toHaveBeenCalled();
        expect(h.client.has('h1')).toBe(false);
    });

    it('refresh joins the outstanding pull', async () => {
        const h = new Harness();
        await h.open();

        const first = watch(h);
        const second = watch(h);

        expect(second).toBe(first);
        expect(h.send).not.toHaveBeenCalled();
    });

    it('refresh after an answer', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(), replies());

        watch(h);

        expect(h.send).toHaveBeenCalledExactlyOnceWith(
            'h1',
            RecordType.PULL_REQUEST,
            new Uint8Array(0),
        );
        expect(h.client.state('h1')).toEqual({ kind: 'pulling' });
    });

    it('pull without a full session', async () => {
        const h = new Harness();

        await expect(h.client.pull('h1')).rejects.toThrow('pull: no full session');
        expect(h.send).not.toHaveBeenCalled();
    });

    it('refresh whose send fails', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(), replies());
        h.send.mockRejectedValueOnce(new Error('session gone'));

        await expect(h.client.pull('h1')).rejects.toThrow('pull: not sent');

        expect(h.client.state('h1')).toBeUndefined();
        expect(h.timers.size).toBe(0);
        expect(h.onFailed).not.toHaveBeenCalled();
    });

    it('an answer with events', async () => {
        const h = new Harness();
        const handler = await h.open();
        const outcome = watch(h);

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());

        await expect(outcome).resolves.toMatchObject({ kind: 'events', events: [{ code: '1' }] });
    });

    it('unrequested pull_events ends the session', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(), replies());
        const reply = replies();

        await expect(
            handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), reply),
        ).rejects.toThrow(SessionReject);

        expect(h.history.entries()).toEqual([]);
        expect(reply).not.toHaveBeenCalled();
        expect(h.onFailed).toHaveBeenCalledExactlyOnceWith('h1');
    });

    it.each([
        ['malformed pull_events', RecordType.PULL_EVENTS, Uint8Array.of(1)],
        ['malformed policy state', RecordType.PHONE_POLICY_STATE, policy(3, 0x08)],
        ['refusing and eligible', RecordType.PHONE_POLICY_STATE, policy(2, 0x0c)],
    ])('%s ends the session', async (_name, type, body) => {
        const h = new Harness();
        const handler = await h.open();
        const outcome = watch(h);
        const reply = replies();

        await expect(handler.handle(type, body, reply)).rejects.toThrow(SessionReject);

        await expect(outcome).rejects.toThrow('pull: failed');
        expect(h.history.entries()).toEqual([]);
        expect(reply).not.toHaveBeenCalled();
        expect(h.onFailed).toHaveBeenCalledExactlyOnceWith('h1');
        expect(h.timers.size).toBe(0);
    });

    it('a notice without the response flag settles nothing', async () => {
        const h = new Harness();
        const handler = await h.open();

        await handler.handle(RecordType.PHONE_POLICY_STATE, policy(0, 0x00), replies());

        expect(h.client.state('h1')).toEqual({ kind: 'pulling' });
        expect(h.timers.size).toBe(1);
    });

    it('a stale response changes nothing', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(), replies());

        await handler.handle(RecordType.PHONE_POLICY_STATE, BLOCKED, replies());

        expect(h.client.state('h1')).toEqual({ kind: 'empty' });
    });

    it('st-rec-policy-response-flag-settles-pull', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PHONE_POLICY_STATE, BLOCKED, replies());
        expect(h.client.state('h1')).toEqual({ kind: 'blocked', policy: 0 });
        const second = watch(h);

        await handler.handle(RecordType.PHONE_POLICY_STATE, policy(0, 0x00), replies());
        expect(h.client.state('h1')).toEqual({ kind: 'pulling' });
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());

        await expect(second).resolves.toMatchObject({ kind: 'events' });
        expect(h.client.state('h1')).toEqual({ kind: 'received', count: 1 });
    });

    it('st-neg-policy-notice-does-not-settle-pull', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PHONE_POLICY_STATE, policy(0, 0x00), replies());

        const second = watch(h);

        // The notice settled nothing, so the second pull is the first one and sends nothing.
        expect(h.client.state('h1')).toEqual({ kind: 'pulling' });
        expect(h.send).not.toHaveBeenCalled();
        expect(h.timers.size).toBe(1);
        h.client.dispose();
        await expect(second).rejects.toThrow('interrupted');
    });

    it('blocked keeps older events', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());
        const outcome = watch(h);

        await handler.handle(RecordType.PHONE_POLICY_STATE, BLOCKED, replies());

        await expect(outcome).resolves.toEqual({ kind: 'blocked', policy: 0 });
        expect(h.client.state('h1')).toEqual({ kind: 'blocked', policy: 0 });
        expect(h.history.entries()).toHaveLength(1);
        expect(h.timers.size).toBe(0);
    });

    it('no answer', async () => {
        const h = new Harness();
        await h.open();
        const outcome = watch(h);

        h.fire();

        await expect(outcome).rejects.toThrow('pull: failed');
        expect(h.onFailed).toHaveBeenCalledExactlyOnceWith('h1');
        expect(h.close).toHaveBeenCalledExactlyOnceWith('h1');
        expect(h.onFailed.mock.invocationCallOrder[0]).toBeLessThan(
            h.close.mock.invocationCallOrder[0],
        );
        h.client.sessionClosed('h1', 'closed');
        expect(h.onFailed).toHaveBeenCalledTimes(1);
    });

    it.each([
        'link_lost',
        'connection_closed',
        'port_closed',
        'closed',
        'revoked',
        'removal',
        'removal_timeout',
        'send_failed',
        'idle',
        'resource_exhausted',
    ])('%s interrupts', async (reason) => {
        const h = new Harness();
        await h.open();
        const outcome = watch(h);

        h.client.sessionClosed('h1', reason);

        await expect(outcome).rejects.toThrow('pull: interrupted');
        expect(h.onFailed).not.toHaveBeenCalled();
        expect(h.client.state('h1')).toBeUndefined();
        expect(h.timers.size).toBe(0);
    });

    it.each(['app_error', 'dependency'])('%s is a refusal', async (reason) => {
        const h = new Harness();
        await h.open();
        const outcome = watch(h);

        h.client.sessionClosed('h1', reason);

        await expect(outcome).rejects.toThrow('pull: failed');
        expect(h.onFailed).toHaveBeenCalledExactlyOnceWith('h1');
    });

    it('failure is reported once', async () => {
        const h = new Harness();
        const handler = await h.open();
        await expect(
            handler.handle(RecordType.PULL_EVENTS, Uint8Array.of(1), replies()),
        ).rejects.toThrow(SessionReject);

        h.client.sessionClosed('h1', 'authorization');

        expect(h.onFailed).toHaveBeenCalledTimes(1);
    });

    it('closed without a pull', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(), replies());

        h.client.sessionClosed('h1', 'app_error');

        expect(h.onFailed).not.toHaveBeenCalled();
        expect(h.client.state('h1')).toBeUndefined();
    });

    it('cleared during the answer', async () => {
        const h = new Harness();
        const handler = await h.open();
        const outcome = watch(h);
        h.history.removePhone(PHONE);
        const reply = replies();

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), reply);

        await expect(outcome).rejects.toThrow('pull: cleared');
        expect(h.history.entries()).toEqual([]);
        expect(reply).not.toHaveBeenCalled();
        expect(h.onFailed).not.toHaveBeenCalled();
        expect(h.client.state('h1')).toBeUndefined();
        expect(h.timers.size).toBe(0);
    });

    it('settled', async () => {
        const h = new Harness();
        await expect(h.client.settled('h1')).resolves.toBeUndefined();
        const handler = await h.open();
        let done = false;
        const waiting = h.client.settled('h1').then(() => {
            done = true;
        });
        await Promise.resolve();
        expect(done).toBe(false);

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(), replies());
        await waiting;

        expect(done).toBe(true);
    });

    it('settled after a timeout and an interruption', async () => {
        const h = new Harness();
        await h.open('h1');
        await h.open('h2');
        const first = h.client.settled('h1');
        const second = h.client.settled('h2');

        h.client.sessionClosed('h2', 'link_lost');
        h.fire();

        await expect(first).resolves.toBeUndefined();
        await expect(second).resolves.toBeUndefined();
    });

    it('two sessions', async () => {
        const h = new Harness();
        const bad = await h.open('h1');
        await h.open('h2');

        await expect(
            bad.handle(RecordType.PULL_EVENTS, Uint8Array.of(1), replies()),
        ).rejects.toThrow(SessionReject);

        expect(h.client.state('h2')).toEqual({ kind: 'pulling' });
        expect(h.timers.size).toBe(1);
    });

    it('rejections carry no content', async () => {
        const h = new Harness();
        const handler = await h.open();
        const outcome = watch(h);

        await expect(
            handler.handle(
                RecordType.PULL_EVENTS,
                pullEvents(eventBytes(1), eventBytes(1)),
                replies(),
            ),
        ).rejects.toThrow('session rejected');

        await expect(outcome).rejects.toThrow(/^pull: (failed|interrupted|cleared|not sent)$/);
    });

    it('dispose rejects the outstanding pull and cancels its timer', async () => {
        const h = new Harness();
        await h.open();
        const outcome = watch(h);

        h.client.dispose();

        await expect(outcome).rejects.toThrow('pull: interrupted');
        expect(h.timers.size).toBe(0);
        expect(h.onFailed).not.toHaveBeenCalled();
    });
});

const offered = (harness: Harness) =>
    harness.onCopyable.mock.calls.map(([event]) => (event as { eventId: string }).eventId);

async function answered(...events: number[][]) {
    const h = new Harness();
    const handler = await h.open();
    await handler.handle(RecordType.PULL_EVENTS, pullEvents(...events), replies());
    return h;
}

describe('the code a pull offers for copying', () => {
    it('is the event with the longest remaining lifetime', async () => {
        const h = await answered(eventBytes(1, 100), eventBytes(2, 400), eventBytes(3, 250));

        expect(offered(h)).toEqual([EVENT_ID(2)]);
    });

    it('is the later one of two equal lifetimes', async () => {
        const h = await answered(eventBytes(1, 300), eventBytes(2, 300));

        expect(offered(h)).toEqual([EVENT_ID(2)]);
    });

    it('is offered again by a second pull with the same answer', async () => {
        const h = await answered(eventBytes(1));
        const handler = h.session('h2');
        await handler.unprompted?.();

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());

        expect(offered(h)).toEqual([EVENT_ID(1), EVENT_ID(1)]);
    });

    it('is offered before the first acknowledgement', async () => {
        const h = new Harness();
        const handler = await h.open();
        const order: string[] = [];
        h.onCopyable.mockImplementation(() => order.push('offer'));
        const reply = vi.fn<Reply>(async () => {
            order.push('ack');
        });

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), reply);

        expect(order).toEqual(['offer', 'ack']);
    });

    it.each([
        ['empty', pullEvents()],
        ['without a live event', pullEvents(eventBytes(1, 0))],
    ])('is nothing when the answer is %s', async (_name, body) => {
        const h = new Harness();
        const handler = await h.open();

        await handler.handle(RecordType.PULL_EVENTS, body, replies());

        expect(offered(h)).toEqual([]);
    });

    it('is nothing when the phone blocks delivery or sends nonsense', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PHONE_POLICY_STATE, BLOCKED, replies());
        await expect(
            handler.handle(RecordType.PULL_EVENTS, Uint8Array.of(9), replies()),
        ).rejects.toThrow(SessionReject);

        expect(offered(h)).toEqual([]);
    });

    it('is nothing when the history was cleared since the request', async () => {
        const h = new Harness();
        const handler = await h.open();
        h.history.clear();

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());

        expect(offered(h)).toEqual([]);
    });

    it.each(['monotonic', 'wall'] as const)(
        'is nothing when the answer took longer than the lifetime on the %s clock',
        async (clock) => {
            const h = new Harness();
            const handler = await h.open();
            h[clock] += 6_000;

            await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1, 5)), replies());

            expect(offered(h)).toEqual([]);
        },
    );

    it('is offered although five later codes of another phone leave no room for it', async () => {
        const h = new Harness();
        const handler = await h.open();
        const other = 'ff'.repeat(16);
        h.history.merge(
            h.history.begin(other),
            [1, 2, 3, 4, 5].map((n) => ({
                phoneInstallationId: other,
                eventId: EVENT_ID(n),
                receiptEpochSeconds: 0n,
                remainingLifetime: 600,
                code: '1',
                merchant: '',
                amountMagnitude: 0n,
                amountScale: 0,
                currency: 'THB',
            })),
        );

        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());

        expect(h.history.entries().every((event) => event.phoneInstallationId === other)).toBe(
            true,
        );
        expect(offered(h)).toEqual([EVENT_ID(1)]);
    });
});
