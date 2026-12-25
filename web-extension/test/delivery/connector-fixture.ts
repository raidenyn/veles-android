/** The phone and page steps that the connector's delivery tests share. */
import { expect } from 'vitest';

import type { OtpHistory } from '../../src/delivery/history';
import { RecordType } from '../../src/session/wire';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_DEVICE_2,
    connectedEvent,
    disconnectedEvent,
} from '../connector/fixtures';
import {
    ackSend,
    answerHandshake,
    answerPull,
    createAppFixture,
    emitRecord,
    flush,
    manualConnect,
    nextSend,
    startApp,
    type AppFixture,
    type AppFixtureOptions,
    type PhoneSide,
} from '../connector/session-harness';

export const CODE = '424242';
export const MERCHANT = 'Zebra Shop';
export const LIFETIME_SECONDS = 600;

export function hexBytes(text: string): number[] {
    return (text.match(/../g) ?? []).map((byte) => parseInt(byte, 16));
}

export function ascii(text: string): number[] {
    return [...new TextEncoder().encode(text)];
}

export function eventBytes(phoneId: string, n: number, merchant = MERCHANT, code = CODE): number[] {
    return [
        ...hexBytes(phoneId),
        ...new Array<number>(15).fill(0),
        n,
        ...new Array<number>(8).fill(0),
        0,
        0,
        (LIFETIME_SECONDS >> 8) & 0xff,
        LIFETIME_SECONDS & 0xff,
        0,
        code.length,
        ...ascii(code),
        0,
        merchant.length,
        ...ascii(merchant),
        ...new Array<number>(8).fill(0),
        0,
        ...ascii('THB'),
    ];
}

/** A `pull_events` body with the events numbered [numbers]; a string renames the merchant. */
export function events(phoneId: string, ...numbers: (number | string)[]): Uint8Array {
    const merchant = numbers.find((each) => typeof each === 'string') ?? MERCHANT;
    const ids = numbers.filter((each) => typeof each === 'number');
    return Uint8Array.from([ids.length, ...ids.flatMap((n) => eventBytes(phoneId, n, merchant))]);
}

export function history(fixture: AppFixture): OtpHistory {
    return (fixture.app as unknown as { history: OtpHistory }).history;
}

export function phones(fixture: AppFixture): string[] {
    return history(fixture)
        .entries()
        .map((event) => event.phoneInstallationId);
}

export function phoneFailureCodes(fixture: AppFixture): string[] {
    return fixture.app.phoneFacts().flatMap((phone) => phone.failure?.failure.code ?? []);
}

export function postedSince(fixture: AppFixture, from: number): string[] {
    return fixture
        .currentPort()
        .posted.slice(from)
        .map((message) => (message as { type: string }).type);
}

export async function started(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await createAppFixture(options);
    await startApp(fixture);
    return fixture;
}

/** Connects one phone and leaves its opening pull unanswered. */
export async function open(
    fixture: AppFixture,
    options: { second?: boolean; hint?: string } = {},
): Promise<PhoneSide> {
    const second = options.second === true;
    const phone = second ? fixture.extra[0].phone : fixture.phone;
    const connection = await manualConnect(fixture, {
        peerId: second ? fixture.extra[0].peerId : fixture.peerId,
        deviceHandle: second ? HANDLE_DEVICE_2 : HANDLE_DEVICE,
        connectionHandle: second ? HANDLE_CONNECTION_2 : HANDLE_CONNECTION,
        ...(options.hint === undefined ? {} : { hint: options.hint }),
    });
    const side = await answerHandshake(fixture, {
        phone,
        connectionHandle: connection.connectionHandle,
    });
    await connection.action;
    await flush();
    return side;
}

/** One phone, connected, its opening pull answered with no event. */
export async function idle(options: AppFixtureOptions = {}, hint?: string) {
    const fixture = await started(options);
    const side = await open(fixture, hint === undefined ? {} : { hint });
    await answerPull(fixture, side);
    return { fixture, side };
}

/** The phone's next record after its pull answer: a `push_event` with [body]. */
export async function push(
    fixture: AppFixture,
    side: PhoneSide,
    body: Uint8Array,
    handle = HANDLE_CONNECTION,
    sequence = 2n,
): Promise<void> {
    await emitRecord(
        fixture.currentPort(),
        handle,
        await side.applicationFrame(RecordType.PUSH_EVENT, sequence, body),
    );
    await flush();
}

/** Takes and acknowledges the client's next `event_ack`. */
export async function takeAck(
    fixture: AppFixture,
    side: PhoneSide,
    sequence: bigint,
): Promise<void> {
    const send = await nextSend(fixture.currentPort());
    const opened = await side.openClientRecord(send.bytes, sequence);
    expect(opened.type).toBe(RecordType.EVENT_ACK);
    await ackSend(fixture.currentPort(), send);
    await flush();
}

export async function lose(fixture: AppFixture, handle = HANDLE_CONNECTION): Promise<void> {
    await fixture
        .currentPort()
        .emit(disconnectedEvent({ request_id: undefined, connection_handle: handle }));
    await flush();
}

/** Answers the automatic reconnect of the first phone, on the connection [handle]. */
export async function reconnect(
    fixture: AppFixture,
    handle = HANDLE_CONNECTION_2,
    delayMs = 1_000,
): Promise<PhoneSide> {
    fixture.clock.advance(delayMs);
    await flush();
    const posted = await fixture.currentPort().nextPosted();
    expect(posted.type).toBe('connect');
    await fixture.currentPort().emit(
        connectedEvent({
            request_id: posted.request_id as string,
            connection_handle: handle,
            platform_hint: HINT,
        }),
    );
    const side = await answerHandshake(fixture, {
        phone: fixture.phone,
        connectionHandle: handle,
    });
    await flush();
    return side;
}

export const HINT = 'winrt:phone-a';

/** No reconnect, neither now nor after the reconnect policy's longest delay. */
export async function expectNoRecovery(fixture: AppFixture, from: number): Promise<void> {
    fixture.clock.advance(60_000);
    await flush();
    expect(postedSince(fixture, from)).not.toContain('connect');
    expect(postedSince(fixture, from)).not.toContain('start_scan');
}
