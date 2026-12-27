/** Two phones on one page share no connector state. */
import { describe, expect, it } from 'vitest';

import { PULL_RESPONSE_TIMEOUT_MS } from '../../src/delivery/pull';
import { RecordType } from '../../src/session/wire';
import {
    HINT,
    eventBytes,
    history,
    idle,
    lose,
    open,
    phones,
    push,
    reconnect,
    started,
} from '../delivery/connector-fixture';

import { HANDLE_CONNECTION, HANDLE_CONNECTION_2, HANDLE_DEVICE } from './fixtures';
import {
    foundEarlier,
    ackSend,
    answerPull,
    emitRecord,
    flush,
    nextSend,
    postedSends,
    type AppFixture,
    type AppFixtureOptions,
    type PhoneSide,
} from './session-harness';

const HANDLE_NEW = 'c'.repeat(HANDLE_CONNECTION.length);

const event = (phoneId: string, n: number) => Uint8Array.from(eventBytes(phoneId, n));

interface Pair {
    fixture: AppFixture;
    a: PhoneSide;
    b: PhoneSide;
    other: string;
}

/** Two phones, connected, their opening pulls answered with no event. */
async function pair(options: AppFixtureOptions = {}, hint?: string): Promise<Pair> {
    const { fixture, side: a } = await idle({ ...options, extraPhones: 1 }, hint);
    const b = await open(fixture, { second: true });
    await answerPull(fixture, b, { connectionHandle: HANDLE_CONNECTION_2 });
    return { fixture, a, b, other: fixture.extra[0].peerId };
}

/** Acknowledges the last send on [handle], which is an `event_ack`, and returns its body. */
async function ack(
    fixture: AppFixture,
    side: PhoneSide,
    handle: string,
    sequence = 2n,
): Promise<number[]> {
    const send = postedSends(fixture.currentPort(), handle).at(-1);
    if (send === undefined) throw new Error('nothing was sent on this link');
    const opened = await side.openClientRecord(send.bytes, sequence);
    expect(opened.type).toBe(RecordType.EVENT_ACK);
    await ackSend(fixture.currentPort(), send);
    await flush();
    return [...opened.body];
}

/** The end of an event id: fifteen zeros and the number. */
const eventId = (n: number) => [...new Array<number>(15).fill(0), n].join();

function row(fixture: AppFixture, peerId: string) {
    const found = fixture.view.last.phones.find((each) => each.peerId === peerId);
    if (found === undefined) throw new Error('no row for this phone');
    return found;
}

describe('two phones on one page', () => {
    it('takes a code of each phone at the same time', async () => {
        const { fixture, a, b, other } = await pair();

        await push(fixture, a, event(fixture.peerId, 1));
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        const toA = await ack(fixture, a, HANDLE_CONNECTION);
        const toB = await ack(fixture, b, HANDLE_CONNECTION_2);

        expect(phones(fixture).sort()).toEqual([fixture.peerId, other].sort());
        expect(fixture.view.last.codeCards.map((card) => card.phone).sort()).toEqual([
            'Pixel test phone',
            'Second phone 1',
        ]);
        expect(toA.join()).toContain(eventId(1));
        expect(toA.join()).not.toContain(eventId(2));
        expect(toB.join()).toContain(eventId(2));
        expect(toB.join()).not.toContain(eventId(1));
    });

    it('keeps equal event numbers and codes of both phones apart', async () => {
        const { fixture, a, b, other } = await pair();

        await push(fixture, a, event(fixture.peerId, 1));
        await push(fixture, b, event(other, 1), HANDLE_CONNECTION_2);

        expect(history(fixture).entries()).toHaveLength(2);
        expect(phones(fixture).sort()).toEqual([fixture.peerId, other].sort());
    });

    it('tells two phones with one name apart by their fingerprints', async () => {
        const { fixture, a, b, other } = await pair({ extraLabels: ['Pixel test phone'] });

        await push(fixture, a, event(fixture.peerId, 1));
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);

        const prints = [fixture.peerId, other].map((peerId) => {
            expect(row(fixture, peerId).showFingerprint).toBe(true);
            return row(fixture, peerId).fingerprint;
        });
        expect(prints[0]).not.toBe(prints[1]);
        const cards = fixture.view.last.codeCards;
        const printOf = (peerId: string) =>
            cards.find((card) => card.key.startsWith(peerId))?.fingerprint;
        expect([printOf(fixture.peerId), printOf(other)]).toEqual(prints);
    });

    it('ends only the session that got a record of the other phone', async () => {
        const { fixture, a } = await pair();

        await emitRecord(
            fixture.currentPort(),
            HANDLE_CONNECTION_2,
            await a.applicationFrame(RecordType.PUSH_EVENT, 2n, event(fixture.peerId, 1)),
        );
        await flush();
        const ended = (fixture.currentPort().posted as { type: string }[]).filter(
            (message) => message.type === 'disconnect',
        );
        expect(ended).toMatchObject([{ connection_handle: HANDLE_CONNECTION_2 }]);
        await push(fixture, a, event(fixture.peerId, 1));
        await ack(fixture, a, HANDLE_CONNECTION);

        expect(phones(fixture)).toEqual([fixture.peerId]);
    });

    it('works with one phone while the other never answers its opening pull', async () => {
        const fixture = await started({ extraPhones: 1 });
        const other = fixture.extra[0].peerId;
        await open(fixture);
        await ackSend(fixture.currentPort(), await nextSend(fixture.currentPort()));
        const b = await open(fixture, { second: true });
        await answerPull(fixture, b, { connectionHandle: HANDLE_CONNECTION_2 });
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await ack(fixture, b, HANDLE_CONNECTION_2);
        const before = { a: row(fixture, fixture.peerId), b: row(fixture, other) };

        fixture.clock.advance(PULL_RESPONSE_TIMEOUT_MS);
        await flush();

        expect(phones(fixture)).toEqual([other]);
        expect(row(fixture, fixture.peerId)).not.toEqual(before.a);
        expect(row(fixture, other)).toEqual(before.b);
    });

    it('takes nothing from the old link of a phone that reconnected', async () => {
        const { fixture, a, b, other } = await pair({ hint: HINT }, HINT);
        await lose(fixture);
        const again = await reconnect(fixture, HANDLE_NEW);
        await answerPull(fixture, again, { connectionHandle: HANDLE_NEW });
        const posts = fixture.currentPort().posted.length;

        await push(fixture, a, event(fixture.peerId, 1));

        expect(phones(fixture)).toEqual([]);
        expect(fixture.currentPort().posted).toHaveLength(posts);
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await ack(fixture, b, HANDLE_CONNECTION_2);
        expect(phones(fixture)).toEqual([other]);
    });

    it('removes the codes of a removed phone only', async () => {
        const { fixture, a, b, other } = await pair();
        await push(fixture, a, event(fixture.peerId, 1));
        await ack(fixture, a, HANDLE_CONNECTION);
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await ack(fixture, b, HANDLE_CONNECTION_2);

        void fixture.app.revokePeer(fixture.peerId);
        await flush();
        expect(phones(fixture)).toEqual([other]);
        await push(fixture, b, event(other, 3), HANDLE_CONNECTION_2, 3n);
        await ack(fixture, b, HANDLE_CONNECTION_2, 3n);

        expect(phones(fixture)).toEqual([other, other]);
    });

    it('sends to one phone while the queue of the other is full', async () => {
        const { fixture, b, other } = await pair();
        const results: string[] = [];
        for (let n = 0; n < 17; n += 1) {
            void fixture.controller
                .send(HANDLE_CONNECTION, Uint8Array.of(n))
                .then((result) => results.push(result.ok ? 'ok' : result.error.code));
        }
        await flush();
        expect(results).toContain('cap_exceeded');

        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await ack(fixture, b, HANDLE_CONNECTION_2);

        expect(phones(fixture)).toEqual([other]);
    });

    it('takes a code while the connect of the other phone times out', async () => {
        const fixture = await started({ extraPhones: 1 });
        const other = fixture.extra[0].peerId;
        const b = await open(fixture, { second: true });
        await answerPull(fixture, b, { connectionHandle: HANDLE_CONNECTION_2 });
        foundEarlier(fixture, HANDLE_DEVICE);
        void fixture.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
            peerId: fixture.peerId,
        });
        await flush();

        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await ack(fixture, b, HANDLE_CONNECTION_2);
        fixture.clock.advance(30_000);
        await flush();

        expect(phones(fixture)).toEqual([other]);
        expect(row(fixture, fixture.peerId).note).toContain('Could not connect');
        expect(row(fixture, other).note).toBeNull();
        expect(fixture.view.last.error).toBeNull();
    });

    it('takes a code of one phone while the connect of the other is answered late', async () => {
        const fixture = await started({ extraPhones: 1, ownTimeout: true });
        const other = fixture.extra[0].peerId;
        const b = await open(fixture, { second: true });
        await answerPull(fixture, b, { connectionHandle: HANDLE_CONNECTION_2 });
        foundEarlier(fixture, HANDLE_DEVICE);
        void fixture.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
            peerId: fixture.peerId,
        });
        await flush();

        fixture.clock.advance(30_500);
        await flush();
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await ack(fixture, b, HANDLE_CONNECTION_2);

        expect(phones(fixture)).toEqual([other]);
        expect(row(fixture, fixture.peerId).note).toBeNull();
    });
});
