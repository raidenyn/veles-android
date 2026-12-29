// What the search tests share: a page with remembered phones and the answers of its host.

import { expect } from 'vitest';

import type { HistoryPorts } from '../../src/delivery/history-mirror';
import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import { decodeFrame } from '../../src/session/frames';
import { TestPhone } from '../session/client-harness';
import {
    HANDLE_CONNECTION,
    HANDLE_DEVICE,
    HANDLE_SCAN,
    connectedEvent,
    deviceFoundEvent,
    scanStartedEvent,
    wireErrorEvent,
} from './fixtures';
import {
    foundEarlier,
    PhoneSide,
    ackDisconnect,
    ackSend,
    answerHandshake,
    answerPull,
    createAppFixture,
    emitRecord,
    flush,
    nextSend,
    startApp,
    type AppFixture,
    type AppFixtureOptions,
} from './session-harness';

export const HINT_A = 'winrt:phone-a';
export const HINT_B = 'winrt:phone-b';
export const NEW_HINT = 'winrt:phone-a-new';

export interface Posted {
    type: string;
    request_id: string;
    platform_hint?: string;
    device_handle?: string;
}

export async function tick(fixture: AppFixture, ms = 0): Promise<void> {
    fixture.clock.advance(ms);
    await flush();
}

export async function settle(fixture: AppFixture): Promise<void> {
    await tick(fixture);
    await tick(fixture, RELEASE_DELAY_MS);
}

export function posted(fixture: AppFixture, type: string): Posted[] {
    return (fixture.currentPort().posted as Posted[]).filter((message) => message.type === type);
}

/** The latest post of this type, which must exist. */
export function last(fixture: AppFixture, type: string): Posted {
    const found = posted(fixture, type).at(-1);
    if (found === undefined) throw new Error(`no ${type} was posted`);
    return found;
}

/** An empty stored history: the page reads its phones for it at the start, as in the extension. */
export function noCodes(): HistoryPorts {
    const done = (): Promise<void> => Promise.resolve();
    return {
        area: { get: () => Promise.resolve({}), set: done, remove: done },
        lock: (operation) => operation(),
        notify: () => undefined,
    };
}

export async function started(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await createAppFixture({ hint: HINT_A, ...options });
    await startApp(fixture);
    return fixture;
}

/** A page whose remembered phones connect by themselves. */
export async function automatic(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await started({ automatic: true, ...options });
    await settle(fixture);
    return fixture;
}

export function facts(fixture: AppFixture, peerId = fixture.peerId) {
    const found = fixture.app.phoneFacts().find((each) => each.peerId === peerId);
    if (found === undefined) throw new Error('no facts for this phone');
    return found;
}

export function userFailure(fixture: AppFixture) {
    return (
        fixture.app as unknown as {
            userFailure: { peerId: string; chosen: boolean } | null;
        }
    ).userFailure;
}

export function searchTarget(fixture: AppFixture): unknown {
    return (fixture.app as unknown as { searchTarget: unknown }).searchTarget;
}

export async function savedHint(fixture: AppFixture, peerId = fixture.peerId): Promise<unknown> {
    return (await fixture.trust.peers()).find((peer) => peer.installationId === peerId)
        ?.platformHint;
}

export async function refuse(
    fixture: AppFixture,
    request: Posted,
    stage: string,
    code = 'connect_failed',
): Promise<void> {
    await fixture.currentPort().emit(
        wireErrorEvent({
            request_id: request.request_id,
            code,
            recoverability: 'retryable',
            stage,
        }),
    );
    await flush();
}

/** Two remembered phones that do not answer: the first is searched for, the second waits. */
export async function bothExhausted(): Promise<AppFixture> {
    const fixture = await automatic({ extraPhones: 1, extraHints: [HINT_B] });
    for (const delay of [0, 2_000, 4_000]) {
        await tick(fixture, delay);
        for (const request of posted(fixture, 'connect').slice(-2)) {
            await refuse(fixture, request, 'unreachable');
        }
    }
    expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    return fixture;
}

export async function connectPhone(fixture: AppFixture, peerId = fixture.peerId): Promise<void> {
    void fixture.app.handleAction({ type: 'connect_phone', peerId });
    await flush();
}

export async function scanStarted(fixture: AppFixture, handle = HANDLE_SCAN): Promise<void> {
    const request = last(fixture, 'start_scan');
    await fixture
        .currentPort()
        .emit(scanStartedEvent({ request_id: request.request_id, scan_handle: handle }));
    await flush();
}

export async function chooseDevice(fixture: AppFixture): Promise<Posted> {
    await fixture.currentPort().emit(deviceFoundEvent());
    foundEarlier(fixture, HANDLE_DEVICE);
    void fixture.app.handleAction({ type: 'connect', deviceHandle: HANDLE_DEVICE });
    await flush();
    return last(fixture, 'connect');
}

export function connected(request: Posted, handle: string, hint?: string): Record<string, unknown> {
    return connectedEvent({
        request_id: request.request_id,
        connection_handle: handle,
        ...(hint === undefined ? {} : { platform_hint: hint }),
    });
}

/** The posts so far were read from `posted`: the handshake helpers start after them. */
export function skipPosted(fixture: AppFixture): void {
    const port = fixture.currentPort() as unknown as { delivered: number; posted: unknown[] };
    port.delivered = port.posted.length;
}

/** A successful connect ends a search and may start the next: those posts precede the pull. */
export function skipStopScan(fixture: AppFixture): void {
    const port = fixture.currentPort() as unknown as { delivered: number; posted: Posted[] };
    while (['stop_scan', 'start_scan'].includes(port.posted[port.delivered]?.type ?? '')) {
        port.delivered += 1;
    }
}

export async function accept(
    fixture: AppFixture,
    request: Posted,
    phone = fixture.phone,
    handle = HANDLE_CONNECTION,
    hint = request.platform_hint,
): Promise<void> {
    skipPosted(fixture);
    await fixture.currentPort().emit(connected(request, handle, hint));
    const side = await answerHandshake(fixture, { phone, connectionHandle: handle });
    skipStopScan(fixture);
    await answerPull(fixture, side, { connectionHandle: handle });
}

/** The phone proves another identity: authentication fails and the link is closed. */
export async function impostor(
    fixture: AppFixture,
    request: Posted,
    hint?: string,
    handle = HANDLE_CONNECTION,
): Promise<void> {
    skipPosted(fixture);
    await fixture.currentPort().emit(connected(request, handle, hint));
    const hello = await nextSend(fixture.currentPort());
    await ackSend(fixture.currentPort(), hello);
    const side = new PhoneSide(await TestPhone.create());
    await emitRecord(
        fixture.currentPort(),
        handle,
        await side.acceptClientHello(decodeFrame(hello.bytes).payload),
    );
    await flush();
    await ackDisconnect(fixture.currentPort(), handle);
    await flush();
}
