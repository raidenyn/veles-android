import { describe, expect, it } from 'vitest';

import type { ApplicationHandler } from '../../src/session/engine';
import { RecordType } from '../../src/session/wire';
import { HANDLE_CONNECTION, HANDLE_CONNECTION_2 } from '../connector/fixtures';
import {
    ackDisconnect,
    answerPull,
    deferred,
    emitRecord,
    flush,
    nextSend,
    type AppFixture,
    type AppFixtureOptions,
    type PhoneSide,
} from '../connector/session-harness';
import {
    CODE,
    HINT,
    eventBytes,
    events,
    expectNoRecovery,
    failureCode,
    lose,
    open,
    phones,
    postedSince,
    reconnect,
    started,
    takeAck,
} from './connector-fixture';

/** One phone, connected, its opening pull answered with no event. */
async function idle(options: AppFixtureOptions = {}, hint?: string) {
    const fixture = await started(options);
    const side = await open(fixture, hint === undefined ? {} : { hint });
    await answerPull(fixture, side);
    return { fixture, side };
}

/** The phone's next record after its pull answer: a `push_event` with [body]. */
async function push(
    fixture: AppFixture,
    side: PhoneSide,
    body: Uint8Array,
    handle = HANDLE_CONNECTION,
): Promise<void> {
    await emitRecord(
        fixture.currentPort(),
        handle,
        await side.applicationFrame(RecordType.PUSH_EVENT, 2n, body),
    );
    await flush();
}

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

        expect(fixture.view.last.recentCodes.map((row) => row.text)).toEqual([
            expect.stringContaining(CODE),
        ]);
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

        expect(failureCode(fixture)).toBe('pull_failed');
        expect(phones(fixture)).toEqual([other]);
    });

    it('a malformed push does not reconnect', async () => {
        const { fixture, side } = await idle({ hint: HINT }, HINT);
        const before = fixture.currentPort().posted.length;

        await push(fixture, side, Uint8Array.of(1));
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);

        expect(failureCode(fixture)).toBe('pull_failed');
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
