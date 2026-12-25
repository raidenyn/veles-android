import { describe, expect, it } from 'vitest';

import { RecordType } from '../../src/session/wire';
import { HANDLE_CONNECTION, HANDLE_CONNECTION_2, disconnectedEvent } from '../connector/fixtures';
import {
    ackDisconnect,
    ackSend,
    answerHandshake,
    answerPull,
    emitRecord,
    flush,
    manualConnect,
    nextSend,
    type AppFixture,
    type AppFixtureOptions,
    type PhoneSide,
} from '../connector/session-harness';
import {
    HINT,
    eventBytes,
    events,
    expectNoRecovery,
    phoneFailureCodes,
    lose,
    open,
    phones,
    postedSince,
    reconnect,
    started,
    takeAck,
} from './connector-fixture';

interface Link {
    fixture: AppFixture;
    side: PhoneSide;
    handle: string;
}

/** A connected phone whose opening pull is unanswered. */
async function connected(options: AppFixtureOptions = {}): Promise<Link> {
    const fixture = await started({ hint: HINT, ...options });
    const side = await open(fixture, { hint: HINT });
    return { fixture, side, handle: HANDLE_CONNECTION };
}

/** A connected phone whose opening pull was answered with no event. */
async function idle(options: AppFixtureOptions = {}): Promise<Link> {
    const link = await connected(options);
    await answerPull(link.fixture, link.side);
    return link;
}

async function send(link: Link, type: number, sequence: bigint, body?: Uint8Array) {
    await emitRecord(
        link.fixture.currentPort(),
        link.handle,
        await link.side.applicationFrame(type, sequence, body),
    );
    await flush();
}

async function closed(link: Link): Promise<void> {
    await ackDisconnect(link.fixture.currentPort(), link.handle);
    await flush();
}

const event = (link: Link, n: number) => Uint8Array.from(eventBytes(link.fixture.peerId, n));

/** The phone's push at [sequence] after a record that was lost: Chrome ends the session. */
async function gap(link: Link, sequence = 3n): Promise<void> {
    await send(link, RecordType.PUSH_EVENT, sequence, event(link, 9));
    await closed(link);
}

/** A gap before the opening pull is answered. */
async function gapWhileOpening(link: Link): Promise<void> {
    await ackSend(link.fixture.currentPort(), await nextSend(link.fixture.currentPort()));
    await gap(link);
}

let links = 2;

/** A connection handle no link of this run has used: the host never reuses one. */
const nextHandle = () => `c${String((links += 1)).padStart(15, '0')}`;

/** The automatic reconnect, on a new connection. */
async function again(link: Link): Promise<Link> {
    const handle = nextHandle();
    return { fixture: link.fixture, side: await reconnect(link.fixture, handle, 5_000), handle };
}

/** Breaks [times] sessions in a row before their pull is answered, reconnecting each. */
async function breakRepeatedly(first: Link, times: number): Promise<Link> {
    let link = first;
    for (let n = 0; n < times; n += 1) {
        await gapWhileOpening(link);
        link = await again(link);
    }
    return link;
}

const answer = (link: Link, ...numbers: number[]) =>
    answerPull(link.fixture, link.side, {
        connectionHandle: link.handle,
        body: events(link.fixture.peerId, ...numbers),
    });

const posted = (link: Link) => link.fixture.currentPort().posted.length;

async function disconnectByUser(link: Link): Promise<void> {
    const action = link.fixture.app.handleAction({
        type: 'disconnect',
        connectionHandle: link.handle,
    });
    await closed(link);
    await action;
}

async function connectByHand(fixture: AppFixture): Promise<Link> {
    const handle = nextHandle();
    const connection = await manualConnect(fixture, {
        peerId: fixture.peerId,
        connectionHandle: handle,
        hint: HINT,
    });
    const side = await answerHandshake(fixture, {
        phone: fixture.phone,
        connectionHandle: handle,
    });
    await connection.action;
    await flush();
    return { fixture, side, handle };
}

describe('a broken record sequence', () => {
    it('waits for the released link before it reconnects', async () => {
        const link = await idle();
        await gap(link);
        const before = posted(link);

        link.fixture.clock.advance(4_999);
        await flush();
        expect(postedSince(link.fixture, before)).toEqual([]);

        link.fixture.clock.advance(1);
        await flush();
        expect(postedSince(link.fixture, before)).toEqual(['connect']);
    });

    it('reconnects after a lost push, and the pull brings the event', async () => {
        const link = await idle();

        await gap(link);
        expect(phoneFailureCodes(link.fixture)).toEqual([]);
        await answer(await again(link), 1);

        expect(phones(link.fixture)).toEqual([link.fixture.peerId]);
    });

    // The phone repeats a push only when it missed the acknowledgement, and its end of the
    // session does not drop the link, so Chrome is the side that has to end it.
    it('acknowledges a repeated push, then reconnects', async () => {
        const link = await idle();
        await send(link, RecordType.PUSH_EVENT, 2n, event(link, 1));
        await takeAck(link.fixture, link.side, 2n);

        await send(link, RecordType.PUSH_EVENT, 3n, event(link, 1));
        await takeAck(link.fixture, link.side, 3n);
        await closed(link);

        expect(phoneFailureCodes(link.fixture)).toEqual([]);
        await answer(await again(link), 1);
        expect(phones(link.fixture)).toEqual([link.fixture.peerId]);
    });

    it('keeps the session when a push repeats an event the pull brought', async () => {
        const link = await connected();
        await answer(link, 1);
        await takeAck(link.fixture, link.side, 2n);
        const before = posted(link);

        await send(link, RecordType.PUSH_EVENT, 2n, event(link, 1));
        await takeAck(link.fixture, link.side, 3n);

        expect(postedSince(link.fixture, before)).toEqual(['send']);
    });

    // A phone whose session is live sends a heartbeat every 60 s. Silence until the idle limit
    // means that it ended its side, which does not drop the link.
    it('reconnects when the phone falls silent', async () => {
        const link = await idle();
        await send(link, RecordType.PUSH_EVENT, 2n, event(link, 1));
        await takeAck(link.fixture, link.side, 2n);

        link.fixture.clock.advance(180_000);
        await flush();
        await closed(link);

        expect(phoneFailureCodes(link.fixture)).toEqual([]);
        await again(link);
    });

    it('reconnects when a refresh is unanswered after an acknowledgement', async () => {
        const link = await idle();
        await send(link, RecordType.PUSH_EVENT, 2n, event(link, 1));
        await takeAck(link.fixture, link.side, 2n);
        const refresh = link.fixture.app.pullRecent(link.handle);
        const rejected = expect(refresh).rejects.toThrow('pull: interrupted');
        await ackSend(link.fixture.currentPort(), await nextSend(link.fixture.currentPort()));

        link.fixture.clock.advance(10_000);
        await flush();
        await closed(link);

        await rejected;
        expect(phoneFailureCodes(link.fixture)).toEqual([]);
        await again(link);
    });

    it('does not reconnect when the opening pull is unanswered', async () => {
        const link = await connected();
        await ackSend(link.fixture.currentPort(), await nextSend(link.fixture.currentPort()));
        const before = posted(link);

        link.fixture.clock.advance(10_000);
        await flush();
        await closed(link);

        expect(phoneFailureCodes(link.fixture)).toEqual(['pull_failed']);
        await expectNoRecovery(link.fixture, before);
    });

    it('reconnects when a refresh finds the gap', async () => {
        const link = await idle();
        const refresh = link.fixture.app.pullRecent(link.handle);
        const rejected = expect(refresh).rejects.toThrow('pull: interrupted');
        await ackSend(link.fixture.currentPort(), await nextSend(link.fixture.currentPort()));

        await send(link, RecordType.PULL_EVENTS, 3n, Uint8Array.of(0));
        await closed(link);

        await rejected;
        expect(phoneFailureCodes(link.fixture)).toEqual([]);
        await again(link);
    });

    it('reconnects after a gap during the opening pull', async () => {
        const link = await connected();

        await gapWhileOpening(link);

        expect(phoneFailureCodes(link.fixture)).toEqual([]);
        await again(link);
    });

    it('reconnects after a repeated record', async () => {
        const link = await idle();
        const frame = await link.side.applicationFrame(RecordType.PUSH_EVENT, 2n, event(link, 1));
        const port = link.fixture.currentPort();
        await emitRecord(port, link.handle, frame);
        await takeAck(link.fixture, link.side, 2n);

        await emitRecord(port, link.handle, frame);
        await flush();
        await closed(link);

        expect(phones(link.fixture)).toHaveLength(1);
        await again(link);
    });

    it('reconnects after reordered records and stores nothing of them', async () => {
        const link = await idle();

        await send(link, RecordType.PUSH_EVENT, 3n, event(link, 2));
        await send(link, RecordType.PUSH_EVENT, 2n, event(link, 1));
        await closed(link);

        expect(phones(link.fixture)).toEqual([]);
        await again(link);
    });

    it('stops after three reconnects without an answered pull', async () => {
        const link = await breakRepeatedly(await connected(), 3);
        const before = posted(link);

        await gapWhileOpening(link);

        await expectNoRecovery(link.fixture, before);
    });

    it('counts anew after an answered pull', async () => {
        const link = await breakRepeatedly(await connected(), 2);
        await answer(link);

        await gap(link);

        await breakRepeatedly(await again(link), 2);
    });

    it('counts anew after a connect by hand', async () => {
        const link = await breakRepeatedly(await connected(), 3);
        await gapWhileOpening(link);

        const manual = await connectByHand(link.fixture);
        await gapWhileOpening(manual);

        await again(manual);
    });

    it('does not reconnect a link the user disconnects while it closes', async () => {
        const link = await idle();
        await send(link, RecordType.PUSH_EVENT, 3n, event(link, 9));
        const port = link.fixture.currentPort();
        const closing = await port.nextPosted();
        const before = posted(link);

        const action = link.fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: link.handle,
        });
        await flush();
        await port.emit(
            disconnectedEvent({
                request_id: (closing as { request_id?: string }).request_id,
                connection_handle: link.handle,
            }),
        );
        await flush();

        await expectNoRecovery(link.fixture, before);
        void action;
    });

    it.each(['a broken sequence', 'a lost link'])(
        'recovers from %s after a disconnect and a connect by hand',
        async (how) => {
            const first = await idle();
            await disconnectByUser(first);
            const link = await connectByHand(first.fixture);
            await answer(link);

            if (how === 'a lost link') await lose(link.fixture, link.handle);
            else await gap(link);

            await again(link);
        },
    );

    it('keeps the suppression when a connect by hand fails', async () => {
        const link = await idle();
        await disconnectByUser(link);
        const fixture = link.fixture;
        const handle = nextHandle();
        const manual = await manualConnect(fixture, {
            peerId: fixture.peerId,
            connectionHandle: handle,
            hint: HINT,
        });
        await ackSend(fixture.currentPort(), await nextSend(fixture.currentPort()));
        const before = posted(link);
        await emitRecord(fixture.currentPort(), handle, Uint8Array.of(0xff));
        await ackDisconnect(fixture.currentPort(), handle);
        await flush();
        await manual.action;

        await expectNoRecovery(fixture, before);
    });

    it('does not reconnect when the removal response shows the gap', async () => {
        const link = await idle();
        const removal = link.fixture.app.removePeer(link.fixture.peerId);
        await ackSend(link.fixture.currentPort(), await nextSend(link.fixture.currentPort()));
        const before = posted(link);

        await send(link, RecordType.REMOVAL_RESPONSE, 3n);
        await closed(link);

        await expect(removal).resolves.toBe('kept-no-response');
        await expectNoRecovery(link.fixture, before);
    });

    it('does not reconnect after a removal timeout', async () => {
        const link = await idle();
        const removal = link.fixture.app.removePeer(link.fixture.peerId);
        await ackSend(link.fixture.currentPort(), await nextSend(link.fixture.currentPort()));
        const before = posted(link);

        link.fixture.clock.advance(10_000);
        await flush();
        await closed(link);

        await expect(removal).resolves.toBe('kept-no-response');
        await expectNoRecovery(link.fixture, before);
    });

    it('neither reconnects nor scans for a phone revoked while the link closes', async () => {
        const link = await idle();
        await send(link, RecordType.PUSH_EVENT, 3n, event(link, 9));
        const port = link.fixture.currentPort();
        const closing = await port.nextPosted();
        expect(closing.type).toBe('disconnect');
        await link.fixture.app.revokePeer(link.fixture.peerId);
        const before = posted(link);

        await port.emit(
            disconnectedEvent({
                request_id: (closing as { request_id?: string }).request_id,
                connection_handle: link.handle,
            }),
        );
        await flush();

        await expectNoRecovery(link.fixture, before);
    });

    it.each([
        ['a malformed push', (link: Link) => send(link, RecordType.PUSH_EVENT, 2n)],
        [
            'an application error',
            (link: Link) => send(link, RecordType.APP_ERROR, 2n, Uint8Array.of(1, 0, 0)),
        ],
        ['an identity reset', (link: Link) => link.fixture.app.resetTrust()],
        ['a store failure', async (link: Link) => link.fixture.app.failClosed()],
    ])('leaves %s without recovery', async (_name, end) => {
        const link = await idle();
        const before = posted(link);

        const ended = end(link);
        await flush();
        await closed(link);
        await ended;

        await expectNoRecovery(link.fixture, before);
    });

    it('leaves the other phone alone', async () => {
        const link = await idle({ extraPhones: 1 });
        const other = link.fixture.extra[0].peerId;
        const b = await open(link.fixture, { second: true });
        await answerPull(link.fixture, b, {
            connectionHandle: HANDLE_CONNECTION_2,
            body: events(other, 2),
        });
        await takeAck(link.fixture, b, 2n);
        const before = posted(link);

        await gap(link);

        expect(phones(link.fixture)).toEqual([other]);
        expect(
            link.fixture.app.sessions?.authenticatedSessions().map((each) => each.handle),
        ).toEqual([HANDLE_CONNECTION_2]);
        expect(postedSince(link.fixture, before)).not.toContain('start_scan');
    });
});
