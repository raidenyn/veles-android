import { describe, expect, it, vi } from 'vitest';
import { OtpHistory } from '../../src/delivery/history';
import { PullClient } from '../../src/delivery/pull';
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
const OTHER_PHONE_BYTE = 0xee;

class Harness {
    now = 0;
    readonly timers = new Map<number, { fn: () => void; ms: number }>();
    private next = 1;
    readonly send = vi.fn(async () => undefined);
    readonly close = vi.fn();
    readonly onChange = vi.fn();
    readonly onFailed = vi.fn();
    readonly onAnswered = vi.fn();
    readonly onCopyable = vi.fn();
    readonly history = new OtpHistory({
        monotonic: () => this.now,
        wall: () => 10_000_000 + this.now,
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

const pushed = (n: number, lifetime = 60) => Uint8Array.from(eventBytes(n, lifetime));

/** Opens a full session and answers its opening pull with no event. */
async function idle(harness: Harness): Promise<ApplicationHandler> {
    const handler = await harness.open();
    await handler.handle(RecordType.PULL_EVENTS, pullEvents(), replies());
    return handler;
}

const codes = (harness: Harness) => harness.history.entries().map((event) => event.code);

describe('a pushed event', () => {
    it('stores, then acknowledges', async () => {
        const h = new Harness();
        const handler = await idle(h);
        const stored: string[][] = [];
        const reply = vi.fn<Reply>(async () => {
            stored.push(codes(h));
        });

        await handler.handle(RecordType.PUSH_EVENT, pushed(1), reply);

        expect(stored).toEqual([['1']]);
        expect(reply.mock.calls.map(([type, body]) => [type, Array.from(body)])).toEqual([
            [RecordType.EVENT_ACK, [...fromHex(PHONE), ...fromHex(EVENT_ID(1))]],
        ]);
    });

    it('counts its lifetime from arrival', async () => {
        const h = new Harness();
        const handler = await idle(h);
        h.now = 100_000;

        await handler.handle(RecordType.PUSH_EVENT, pushed(1), replies());

        h.now = 159_999;
        expect(codes(h)).toEqual(['1']);
        h.now = 160_000;
        expect(codes(h)).toEqual([]);
    });

    it('keeps the first expiry of a repeated event and acknowledges it again', async () => {
        const h = new Harness();
        const handler = await idle(h);
        const reply = replies();
        await handler.handle(RecordType.PUSH_EVENT, pushed(1, 60), reply);
        h.now = 10_000;

        await handler.handle(RecordType.PUSH_EVENT, pushed(1, 55), reply);

        expect(codes(h)).toEqual(['1']);
        expect(reply).toHaveBeenCalledTimes(2);
        h.now = 60_000;
        expect(codes(h)).toEqual([]);
    });

    it('acknowledges an expired event and stores nothing', async () => {
        const h = new Harness();
        const handler = await idle(h);
        const reply = replies();

        await handler.handle(RecordType.PUSH_EVENT, pushed(1, 0), reply);

        expect(reply).toHaveBeenCalledTimes(1);
        expect(codes(h)).toEqual([]);
        expect(h.client.state('h1')).toEqual({ kind: 'empty' });
    });

    const otherPhone = () => Uint8Array.from([OTHER_PHONE_BYTE, ...eventBytes(1).slice(1)]);

    it.each([
        ['a lifetime above the bound', () => pushed(1, 601)],
        ['a trailing byte', () => Uint8Array.from([...eventBytes(1), 0])],
        ['the id of another phone', otherPhone],
    ])('ends the session on %s', async (_name, body) => {
        const h = new Harness();
        const handler = await idle(h);
        const reply = replies();

        await expect(handler.handle(RecordType.PUSH_EVENT, body(), reply)).rejects.toBeInstanceOf(
            SessionReject,
        );

        expect(reply).not.toHaveBeenCalled();
        expect(codes(h)).toEqual([]);
        expect(h.onFailed).toHaveBeenCalledTimes(1);
    });

    it('leaves an outstanding pull outstanding', async () => {
        const h = new Harness();
        const handler = await h.open();

        await handler.handle(RecordType.PUSH_EVENT, pushed(1), replies());
        expect(h.client.state('h1')).toEqual({ kind: 'pulling' });
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());

        expect(h.client.state('h1')).toEqual({ kind: 'received', count: 1 });
        expect(codes(h)).toEqual(['1']);
    });

    it('restores nothing for a phone removed since the session opened', async () => {
        const h = new Harness();
        const handler = await idle(h);
        h.history.removePhone(PHONE);
        const reply = replies();

        await handler.handle(RecordType.PUSH_EVENT, pushed(1), reply);

        expect(codes(h)).toEqual([]);
        expect(reply).not.toHaveBeenCalled();
        expect(h.onFailed).not.toHaveBeenCalled();
    });

    it.each([
        ['an empty', pullEvents(), RecordType.PULL_EVENTS],
        ['a blocked', BLOCKED, RecordType.PHONE_POLICY_STATE],
    ])('is the state after %s answer', async (_name, answer, type) => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(type, answer, replies());
        h.onChange.mockClear();

        await handler.handle(RecordType.PUSH_EVENT, pushed(1), replies());

        expect(h.client.state('h1')).toEqual({ kind: 'pushed' });
        expect(h.onChange).toHaveBeenCalled();
    });
});

const offered = (harness: Harness) =>
    harness.onCopyable.mock.calls.map(([event]) => (event as { eventId: string }).eventId);

const push = (handler: ApplicationHandler, n: number, lifetime = 60, reply = replies()) =>
    handler.handle(RecordType.PUSH_EVENT, pushed(n, lifetime), reply);

describe('the code a push offers for copying', () => {
    it('is a new one, before the acknowledgement', async () => {
        const h = new Harness();
        const handler = await idle(h);
        const order: string[] = [];
        h.onCopyable.mockImplementation(() => order.push('offer'));
        const reply = vi.fn<Reply>(async () => {
            order.push('ack');
        });

        await push(handler, 1, 60, reply);

        expect(order).toEqual(['offer', 'ack']);
        expect(offered(h)).toEqual([EVENT_ID(1)]);
    });

    it('is offered once even when the acknowledgement fails', async () => {
        const h = new Harness();
        const handler = await idle(h);
        const reply = vi.fn<Reply>(async () => {
            throw new Error('transport');
        });

        await expect(push(handler, 1, 60, reply)).rejects.toThrow('transport');

        expect(offered(h)).toEqual([EVENT_ID(1)]);
    });

    it('is nothing for an expired, a repeated or a pulled event', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1)), replies());
        h.onCopyable.mockClear();

        await push(handler, 1);
        await push(handler, 2, 0);
        await push(handler, 3);
        await push(handler, 3);

        expect(offered(h)).toEqual([EVENT_ID(3)]);
    });

    it('is nothing for a repeat or a pulled event that the history dropped', async () => {
        const h = new Harness();
        const handler = await h.open();
        await handler.handle(RecordType.PULL_EVENTS, pullEvents(eventBytes(1, 20)), replies());
        await push(handler, 2, 30);
        for (const n of [3, 4, 5, 6, 7]) await push(handler, n, 600);
        h.onCopyable.mockClear();

        await push(handler, 1, 20);
        await push(handler, 2, 30);

        expect(offered(h)).toEqual([]);
    });

    it('is nothing after the phone was removed', async () => {
        const h = new Harness();
        const handler = await idle(h);
        h.history.removePhone(PHONE);

        await push(handler, 1);

        expect(offered(h)).toEqual([]);
    });
});
