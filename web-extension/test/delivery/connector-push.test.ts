import { describe, expect, it } from 'vitest';

import type { ApplicationHandler } from '../../src/session/engine';
import { RecordType } from '../../src/session/wire';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    wireErrorEvent,
} from '../connector/fixtures';
import {
    ackDisconnect,
    answerPull,
    deferred,
    flush,
    nextSend,
    type AppFixture,
    type PhoneSide,
} from '../connector/session-harness';
import {
    CODE,
    HINT,
    eventBytes,
    events,
    expectNoRecovery,
    idle,
    lose,
    open,
    phoneFailureCodes,
    phones,
    postedSince,
    push,
    reconnect,
    takeAck,
} from './connector-fixture';

const event = (phoneId: string, n: number) => Uint8Array.from(eventBytes(phoneId, n));

const rowTexts = (fixture: AppFixture) =>
    fixture.view.last.connections.map((connection) => connection.pullText);

describe('connector push', () => {
    it('a push appears without a click', async () => {
        const { fixture, side } = await idle();
        expect(rowTexts(fixture)).toEqual(['No recent codes on this phone.']);
        const before = fixture.currentPort().posted.length;

        await push(fixture, side, event(fixture.peerId, 1));
        await takeAck(fixture, side, 2n);

        expect(fixture.view.last.codeCards.map((card) => card.code)).toEqual([CODE]);
        expect(rowTexts(fixture)).toEqual(['Received a new code.']);
        expect(postedSince(fixture, before)).toEqual(['send']);
    });

    it('a malformed push ends only its own phone', async () => {
        const { fixture, side: a } = await idle({ extraPhones: 1 });
        const other = fixture.extra[0].peerId;
        const b = await open(fixture, { second: true });
        await answerPull(fixture, b, { connectionHandle: HANDLE_CONNECTION_2 });

        await push(fixture, a, Uint8Array.of(1));
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await flush();
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await takeAck(fixture, b, 2n);

        expect(phoneFailureCodes(fixture)).toEqual(['pull_failed']);
        expect(phones(fixture)).toEqual([other]);
    });

    it('a malformed push does not reconnect', async () => {
        const { fixture, side } = await idle({ hint: HINT }, HINT);
        const before = fixture.currentPort().posted.length;

        await push(fixture, side, Uint8Array.of(1));
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);

        expect(phoneFailureCodes(fixture)).toEqual(['pull_failed']);
        await expectNoRecovery(fixture, before);
    });

    it('a lost acknowledgement leaves one entry after the next pull', async () => {
        const { fixture, side } = await idle({ hint: HINT }, HINT);
        await push(fixture, side, event(fixture.peerId, 1));
        await nextSend(fixture.currentPort());
        await lose(fixture);

        const next = await reconnect(fixture);
        await answerPull(fixture, next, {
            connectionHandle: HANDLE_CONNECTION_2,
            body: events(fixture.peerId, 1),
        });

        expect(phones(fixture)).toEqual([fixture.peerId]);
    });

    it('a revoked phone gets nothing back from a push in progress', async () => {
        const step = deferred();
        const hold: ApplicationHandler = {
            handles: (type) => type === RecordType.PUSH_EVENT,
            handle: () => step.promise,
        };
        const { fixture, side } = await idle({ handler: hold, hint: HINT }, HINT);
        await push(fixture, side, event(fixture.peerId, 1));

        const revocation = fixture.app.revokePeer(fixture.peerId);
        await flush();
        const before = fixture.currentPort().posted.length;
        step.resolve();
        await revocation;
        await flush();

        expect(phones(fixture)).toEqual([]);
        await expectNoRecovery(fixture, before);
    });
});

describe('an acknowledgement that gets no answer', () => {
    /** Two phones, and the `event_ack` to the first one in flight. */
    async function inFlight() {
        const { fixture, side: a } = await idle({ extraPhones: 1, hint: HINT }, HINT);
        const b = await open(fixture, { second: true });
        await answerPull(fixture, b, { connectionHandle: HANDLE_CONNECTION_2 });
        await push(fixture, a, event(fixture.peerId, 1));
        const send = await nextSend(fixture.currentPort());
        return { fixture, b, send, before: fixture.currentPort().posted.length };
    }

    async function hostAnswers(
        fixture: AppFixture,
        requestId: string,
        code: string,
        stage: string,
    ): Promise<void> {
        await fixture
            .currentPort()
            .emit(
                wireErrorEvent({ request_id: requestId, code, recoverability: 'retryable', stage }),
            );
        await lose(fixture);
    }

    async function otherPhoneWorks(fixture: AppFixture, b: PhoneSide): Promise<void> {
        const other = fixture.extra[0].peerId;
        await push(fixture, b, event(other, 2), HANDLE_CONNECTION_2);
        await takeAck(fixture, b, 2n);
        expect(phones(fixture)).toContain(other);
        expect(fixture.view.last.error).toBeNull();
    }

    function firstRow(fixture: AppFixture) {
        return fixture.view.last.phones.find((each) => each.peerId === fixture.peerId);
    }

    it.each<[string, number, string, string]>([
        ['says that the link was lost', 0, 'send_failed', 'link_lost'],
        ['answers with a timeout after the page gave up', 30_000, 'timeout', 'timeout'],
    ])('reconnects when the host %s', async (_name, wait, code, stage) => {
        const { fixture, b, send, before } = await inFlight();
        fixture.clock.advance(wait);
        await flush();

        await hostAnswers(fixture, send.requestId, code, stage);

        expect(postedSince(fixture, before)).not.toContain('disconnect');
        expect(firstRow(fixture)?.state).toBe('reconnecting');
        fixture.clock.advance(1_000);
        await flush();
        expect((await fixture.currentPort().nextPosted()).type).toBe('connect');
        await otherPhoneWorks(fixture, b);
    });

    it('keeps the link without codes when nothing more comes', async () => {
        const { fixture, b, before } = await inFlight();

        fixture.clock.advance(30_000);
        await flush();

        expect(postedSince(fixture, before)).not.toContain('disconnect');
        expect(firstRow(fixture)?.stateText).toBe(
            'Connected without codes. Disconnect and connect again to get codes.',
        );
        expect(firstRow(fixture)?.disconnect.enabled).toBe(true);
        await otherPhoneWorks(fixture, b);
    });
});
