import { describe, expect, it } from 'vitest';

import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import { decodeFrame } from '../../src/session/frames';
import { concat, hmacSha256 } from '../../src/session/schedule';
import { RecordType } from '../../src/session/wire';
import { TestPhone } from '../session/client-harness';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_SCAN,
    connectedEvent,
    deviceFoundEvent,
    disconnectedEvent,
    scanStartedEvent,
    scanStoppedEvent,
    wireErrorEvent,
} from './fixtures';
import {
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

const HINT_A = 'winrt:phone-a';
const HINT_B = 'winrt:phone-b';
const NEW_HINT = 'winrt:phone-a-new';
const ET = new Uint8Array(32).fill(0xab);
const STAGE_PREPARE = 0;
const STAGE_COMPLETE = 2;

interface Posted {
    type: string;
    request_id: string;
    platform_hint?: string;
    device_handle?: string;
}

async function tick(fixture: AppFixture, ms = 0): Promise<void> {
    fixture.clock.advance(ms);
    await flush();
}

async function settle(fixture: AppFixture): Promise<void> {
    await tick(fixture);
    await tick(fixture, RELEASE_DELAY_MS);
}

function posted(fixture: AppFixture, type: string): Posted[] {
    return (fixture.currentPort().posted as Posted[]).filter((message) => message.type === type);
}

/** The latest post of this type, which must exist. */
function last(fixture: AppFixture, type: string): Posted {
    const found = posted(fixture, type).at(-1);
    if (found === undefined) throw new Error(`no ${type} was posted`);
    return found;
}

async function started(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await createAppFixture({ hint: HINT_A, ...options });
    await startApp(fixture);
    return fixture;
}

/** A page whose remembered phones connect by themselves. */
async function automatic(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await started({ automatic: true, ...options });
    await settle(fixture);
    return fixture;
}

function facts(fixture: AppFixture, peerId = fixture.peerId) {
    const found = fixture.app.phoneFacts().find((each) => each.peerId === peerId);
    if (found === undefined) throw new Error('no facts for this phone');
    return found;
}

function userFailure(fixture: AppFixture) {
    return (
        fixture.app as unknown as {
            userFailure: { peerId: string; chosen: boolean } | null;
        }
    ).userFailure;
}

function searchTarget(fixture: AppFixture): unknown {
    return (fixture.app as unknown as { searchTarget: unknown }).searchTarget;
}

async function savedHint(fixture: AppFixture, peerId = fixture.peerId): Promise<unknown> {
    return (await fixture.trust.peers()).find((peer) => peer.installationId === peerId)
        ?.platformHint;
}

async function refuse(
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

async function connectPhone(fixture: AppFixture, peerId = fixture.peerId): Promise<void> {
    void fixture.app.handleAction({ type: 'connect_phone', peerId });
    await flush();
}

async function scanStarted(fixture: AppFixture): Promise<void> {
    const request = last(fixture, 'start_scan');
    await fixture
        .currentPort()
        .emit(scanStartedEvent({ request_id: request.request_id, scan_handle: HANDLE_SCAN }));
    await flush();
}

async function chooseDevice(fixture: AppFixture): Promise<Posted> {
    await fixture.currentPort().emit(deviceFoundEvent());
    void fixture.app.handleAction({ type: 'connect', deviceHandle: HANDLE_DEVICE });
    await flush();
    return last(fixture, 'connect');
}

function connected(request: Posted, handle: string, hint?: string): Record<string, unknown> {
    return connectedEvent({
        request_id: request.request_id,
        connection_handle: handle,
        ...(hint === undefined ? {} : { platform_hint: hint }),
    });
}

/** The posts so far were read from `posted`: the handshake helpers start after them. */
function skipPosted(fixture: AppFixture): void {
    const port = fixture.currentPort() as unknown as { delivered: number; posted: unknown[] };
    port.delivered = port.posted.length;
}

/** A successful connect closes the search; its post can come before the first pull. */
function skipStopScan(fixture: AppFixture): void {
    const port = fixture.currentPort() as unknown as { delivered: number; posted: Posted[] };
    while (port.posted[port.delivered]?.type === 'stop_scan') port.delivered += 1;
}

async function accept(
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
async function impostor(fixture: AppFixture, request: Posted): Promise<void> {
    skipPosted(fixture);
    await fixture.currentPort().emit(connected(request, HANDLE_CONNECTION));
    const hello = await nextSend(fixture.currentPort());
    await ackSend(fixture.currentPort(), hello);
    const side = new PhoneSide(await TestPhone.create());
    await emitRecord(
        fixture.currentPort(),
        HANDLE_CONNECTION,
        await side.acceptClientHello(decodeFrame(hello.bytes).payload),
    );
    await flush();
    await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
    await flush();
}

describe('connect from a phone row', () => {
    it('connects at the saved address and lifts the failure', async () => {
        const fixture = await started();
        await connectPhone(fixture);
        const request = last(fixture, 'connect');
        expect(request.platform_hint).toBe(HINT_A);
        await accept(fixture, request);

        expect(posted(fixture, 'connect')).toHaveLength(1);
        expect(facts(fixture)).toMatchObject({
            connectionHandle: HANDLE_CONNECTION,
            failure: null,
        });
        expect(searchTarget(fixture)).toBeNull();
    });

    it('drops a stale address and searches, then stores the new one', async () => {
        const fixture = await started();
        await connectPhone(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');

        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
        expect(facts(fixture).searching).toBe(true);
        await scanStarted(fixture);
        expect(await savedHint(fixture)).toBeUndefined();
        const chosen = await chooseDevice(fixture);
        expect(chosen.device_handle).toBe(HANDLE_DEVICE);
        await accept(fixture, chosen, fixture.phone, HANDLE_CONNECTION, NEW_HINT);
        await flush();

        expect(await savedHint(fixture)).toBe(NEW_HINT);
        expect(searchTarget(fixture)).toBeNull();
        expect(posted(fixture, 'stop_scan')).toHaveLength(1);
    });

    it.each([
        ['resource_in_use', 'connect_failed'],
        ['authentication', 'internal'],
    ])('keeps the address after %s', async (stage, code) => {
        const fixture = await started();
        await connectPhone(fixture);
        const request = last(fixture, 'connect');
        if (stage === 'authentication') await impostor(fixture, request);
        else await refuse(fixture, request, stage, code);

        expect(await savedHint(fixture)).toBe(HINT_A);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
        expect(userFailure(fixture)).toMatchObject({ peerId: fixture.peerId, chosen: false });
    });

    it('says on the row that there is no room, without a search', async () => {
        const fixture = await started();
        await connectPhone(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'connections', 'cap_exceeded');

        expect(facts(fixture).failure).toMatchObject({ scope: 'capacity' });
        expect(searchTarget(fixture)).toBeNull();
        expect(fixture.view.last.error).toBeNull();
    });

    it('searches at once without a saved address', async () => {
        const fixture = await started({ hint: undefined });
        await connectPhone(fixture);

        expect(posted(fixture, 'connect')).toEqual([]);
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('names the phone for a wrong device and keeps searching', async () => {
        const fixture = await started({ hint: undefined });
        await connectPhone(fixture);
        await scanStarted(fixture);
        await impostor(fixture, await chooseDevice(fixture));

        expect(userFailure(fixture)).toMatchObject({ peerId: fixture.peerId, chosen: true });
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
        expect(posted(fixture, 'stop_scan')).toEqual([]);
        expect(await savedHint(fixture)).toBeUndefined();
    });

    it('clears the failure with a later successful connect', async () => {
        const fixture = await started();
        await connectPhone(fixture);
        await impostor(fixture, last(fixture, 'connect'));
        await connectPhone(fixture);
        await accept(fixture, last(fixture, 'connect'), fixture.phone, HANDLE_CONNECTION_2);

        expect(userFailure(fixture)).toBeNull();
    });

    it('joins the automatic connect in flight and searches after it fails', async () => {
        const fixture = await automatic();
        await connectPhone(fixture);
        expect(posted(fixture, 'connect')).toHaveLength(1);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');

        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('stops the automatic cycle and tries once', async () => {
        const fixture = await automatic();
        await refuse(fixture, last(fixture, 'connect'), 'resource_in_use');
        await connectPhone(fixture);
        expect(posted(fixture, 'connect')).toHaveLength(2);
        await refuse(fixture, last(fixture, 'connect'), 'resource_in_use');
        await tick(fixture, 60_000);

        expect(posted(fixture, 'connect')).toHaveLength(2);
    });

    it('is refused while a pairing runs', async () => {
        const fixture = await started();
        (fixture.app as unknown as { pairingLink: unknown }).pairingLink = {};
        (fixture.app as unknown as { pairingEnded: boolean }).pairingEnded = false;

        await connectPhone(fixture);

        expect(posted(fixture, 'connect')).toEqual([]);
        expect(posted(fixture, 'start_scan')).toEqual([]);
    });

    it('turns to another phone without a second scan', async () => {
        const fixture = await started({ hint: undefined, extraPhones: 1 });
        const other = fixture.extra[0];
        await connectPhone(fixture);
        await scanStarted(fixture);
        await connectPhone(fixture, other.peerId);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: other.peerId });
        expect(posted(fixture, 'start_scan')).toHaveLength(1);

        await accept(fixture, await chooseDevice(fixture), other.phone);

        expect(facts(fixture, other.peerId).connectionHandle).toBe(HANDLE_CONNECTION);
    });
});

describe('search that the page starts', () => {
    async function threeFailures(fixture: AppFixture, stages: string[]): Promise<void> {
        const delays = [0, 2_000, 4_000];
        for (const [n, stage] of stages.entries()) {
            await tick(fixture, delays[n]);
            await refuse(fixture, last(fixture, 'connect'), stage);
        }
    }

    it('drops the address after three address failures', async () => {
        const fixture = await automatic();
        await threeFailures(fixture, ['unreachable', 'gatt_connect', 'setup_timeout']);
        expect(await savedHint(fixture)).toBe(HINT_A);
        await scanStarted(fixture);

        expect(await savedHint(fixture)).toBeUndefined();
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
        expect((fixture.app as unknown as { searchByUser: boolean }).searchByUser).toBe(false);
    });

    it('does not search when the connection limit is full', async () => {
        const fixture = await automatic();
        const delays = [0, 2_000, 4_000];
        for (const delay of delays) {
            await tick(fixture, delay);
            await refuse(fixture, last(fixture, 'connect'), 'connections', 'cap_exceeded');
        }
        await tick(fixture, 60_000);

        expect(facts(fixture).failure).toMatchObject({ scope: 'capacity' });
        expect(posted(fixture, 'start_scan')).toEqual([]);
        expect(await savedHint(fixture)).toBe(HINT_A);
    });

    it('keeps the address after mixed failures', async () => {
        const fixture = await automatic();
        await threeFailures(fixture, ['unreachable', 'resource_in_use', 'unreachable']);

        expect(await savedHint(fixture)).toBe(HINT_A);
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    // The Windows host fails a connect with the radio off like a lost phone: only the scan knows.
    it('keeps the address when the search finds Bluetooth off', async () => {
        const fixture = await automatic({ extraPhones: 1, extraHints: [HINT_B] });
        for (const request of posted(fixture, 'connect')) {
            await refuse(fixture, request, 'unreachable');
        }
        for (const delay of [2_000, 4_000]) {
            const before = posted(fixture, 'connect').length;
            await tick(fixture, delay);
            for (const request of posted(fixture, 'connect').slice(before)) {
                await refuse(fixture, request, 'unreachable');
            }
        }
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');

        expect(await savedHint(fixture)).toBe(HINT_A);
        expect(await savedHint(fixture, fixture.extra[0].peerId)).toBe(HINT_B);
    });

    it('keeps the address of a clicked phone with Bluetooth off', async () => {
        const fixture = await started();
        await connectPhone(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'device_lookup');
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');

        expect(await savedHint(fixture)).toBe(HINT_A);
    });

    it('neither drops the address nor searches with Bluetooth off', async () => {
        const fixture = await automatic();
        await threeFailures(fixture, ['radio_off', 'radio_off', 'radio_off']);

        expect(await savedHint(fixture)).toBe(HINT_A);
        expect(posted(fixture, 'start_scan')).toEqual([]);
        expect(searchTarget(fixture)).toBeNull();
    });

    it('leaves a running search and marks the second phone', async () => {
        const fixture = await automatic({ extraPhones: 1, extraHints: [HINT_B] });
        const other = fixture.extra[0];
        await connectPhone(fixture);
        for (const request of posted(fixture, 'connect')) {
            await refuse(fixture, request, 'unreachable');
        }
        await tick(fixture, 2_000);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        await tick(fixture, 4_000);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');

        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
        expect(facts(fixture, other.peerId).chooseConnect).toBe(true);
    });

    it('does not take over a search without a target', async () => {
        const fixture = await automatic();
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        await scanStarted(fixture);
        await threeFailures(fixture, ['unreachable', 'unreachable', 'unreachable']);

        expect(searchTarget(fixture)).toBeNull();
        expect(facts(fixture).chooseConnect).toBe(true);
    });

    it('searches for the first phone without an address when the bridge is ready', async () => {
        const fixture = await automatic({ hint: undefined, extraPhones: 1 });
        const [first, second] = fixture.app.phoneFacts();

        expect(posted(fixture, 'start_scan')).toHaveLength(1);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: first.peerId });
        expect(second.chooseConnect).toBe(true);
    });

    it('searches for no pending phone', async () => {
        const fixture = await automatic({ hint: undefined, state: 'pending' });

        expect(posted(fixture, 'start_scan')).toEqual([]);
    });

    it('searches for a lost phone without an address', async () => {
        const fixture = await started({ hint: undefined });
        void fixture.app.handleAction({ type: 'connect', deviceHandle: HANDLE_DEVICE });
        await flush();
        await accept(fixture, last(fixture, 'connect'));

        await fixture
            .currentPort()
            .emit(
                disconnectedEvent({ request_id: undefined, connection_handle: HANDLE_CONNECTION }),
            );
        await flush();

        expect(facts(fixture).reconnecting).toBe(false);
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    });
});

describe('unfinished phone and closing', () => {
    async function chosenUnfinished(): Promise<{ fixture: AppFixture; request: Posted }> {
        const fixture = await started({ state: 'pending', hint: undefined, activation: true });
        await connectPhone(fixture);
        await scanStarted(fixture);
        return { fixture, request: await chooseDevice(fixture) };
    }

    it('finishes the pairing without a code when the phone knows this computer', async () => {
        const { fixture, request } = await chosenUnfinished();
        const port = fixture.currentPort();
        skipPosted(fixture);
        await port.emit(connected(request, HANDLE_CONNECTION));
        const side = await answerHandshake(fixture, { phone: fixture.phone, et: ET });
        const recovery = side.keys.recovery;
        if (recovery === null) throw new Error('no recovery keys');
        const mac = (stage: number) =>
            hmacSha256(recovery.kRecPhone, concat(ET, Uint8Array.of(stage)));
        for (const [type, sequence, stage] of [
            [RecordType.ENROLLMENT_PREPARE, 1n, STAGE_PREPARE],
            [RecordType.ACTIVATION_COMPLETE, 2n, STAGE_COMPLETE],
        ] as const) {
            await emitRecord(
                port,
                HANDLE_CONNECTION,
                await side.applicationFrame(type, sequence, await mac(stage)),
            );
            skipStopScan(fixture);
            await ackSend(port, await nextSend(port));
            await flush();
        }

        const record = (await fixture.trust.peers())[0];
        expect(record.state).toBe('active_activation_pending');
        expect(userFailure(fixture)).toBeNull();
    });

    it('names the phone when it refuses, and keeps the record', async () => {
        const { fixture, request } = await chosenUnfinished();
        await impostor(fixture, request);

        expect(userFailure(fixture)).toMatchObject({ peerId: fixture.peerId });
        expect((await fixture.trust.peers()).map((peer) => peer.state)).toEqual(['pending']);
    });

    it('stops the scan when the search is closed', async () => {
        const fixture = await started({ hint: undefined });
        await connectPhone(fixture);
        await scanStarted(fixture);

        void fixture.app.handleAction({ type: 'close_search' });
        await flush();
        const stop = last(fixture, 'stop_scan');
        await fixture.currentPort().emit(scanStoppedEvent({ request_id: stop.request_id }));

        expect(searchTarget(fixture)).toBeNull();
    });

    it('drops the target when the scan is refused', async () => {
        const fixture = await started({ hint: undefined });
        await connectPhone(fixture);
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');

        expect(searchTarget(fixture)).toBeNull();
        expect(fixture.view.last.error).toMatchObject({ code: 'scan_failed' });
    });
});
