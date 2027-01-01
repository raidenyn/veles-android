import { readFileSync } from 'node:fs';

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { initPairingCore } from '../../src/pairing/core';
import { PairingFrameType, encodePairingFrame } from '../../src/pairing/frames';
import { TrustError, bytes } from '../../src/trust/model';
import { PACKAGE_BYTES, PhonePeer } from '../pairing/enrollment-harness';
import { TestPhone, hexOf } from '../session/client-harness';
import {
    HANDLE_CONNECTION,
    HANDLE_SCAN,
    HANDLE_SCAN_2,
    connectedEvent,
    deviceFoundEvent,
    disconnectedEvent,
    scanStartedEvent,
    scanStoppedEvent,
    wireErrorEvent,
} from './fixtures';
import {
    foundEarlier,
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
import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import { impostor } from './search-harness';
import { events, open as connectPhone, takeAck } from '../delivery/connector-fixture';

const CODE = '000042';
const FIRST_PAIR_HANDLE = 'c0000000000000f1';
/** The transport handle of the enrollment; a second one on the same port needs its own. */
let pairHandle = FIRST_PAIR_HANDLE;
const PAIR_DEVICE = 'b0000000000000f1';
const DEVICE_LABEL = 'Pairing phone';

beforeAll(async () => {
    await initPairingCore(readFileSync(PACKAGE_BYTES));
});

beforeEach(() => {
    pairHandle = FIRST_PAIR_HANDLE;
});

interface Posted {
    type: string;
    request_id: string;
    device_handle?: string;
    scan_handle?: string;
    connection_handle?: string;
}

function port(fixture: AppFixture) {
    return fixture.currentPort();
}

function posted(fixture: AppFixture, type: string): Posted[] {
    return (port(fixture).posted as Posted[]).filter((message) => message.type === type);
}

function last(fixture: AppFixture, type: string): Posted {
    const found = posted(fixture, type).at(-1);
    if (found === undefined) throw new Error(`no ${type} was posted`);
    return found;
}

/** The posts so far were read from `posted`: the next awaited post comes after them. */
function skipPosted(fixture: AppFixture): void {
    const mock = port(fixture) as unknown as { delivered: number; posted: unknown[] };
    mock.delivered = mock.posted.length;
}

function skipStopScan(fixture: AppFixture): void {
    const mock = port(fixture) as unknown as { delivered: number; posted: Posted[] };
    while (mock.posted[mock.delivered]?.type === 'stop_scan') mock.delivered += 1;
}

async function tick(fixture: AppFixture, ms: number): Promise<void> {
    fixture.clock.advance(ms);
    await flush();
}

const view = (fixture: AppFixture) => fixture.app.pairingView;
const step = (fixture: AppFixture) => view(fixture).step;
const failure = (fixture: AppFixture) => (fixture.app as unknown as { failure: unknown }).failure;
const searchTarget = (fixture: AppFixture) =>
    (fixture.app as unknown as { searchTarget: unknown }).searchTarget;

async function started(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await createAppFixture({ activation: true, ...options });
    await startApp(fixture);
    return fixture;
}

async function open(fixture: AppFixture, scanHandle = HANDLE_SCAN): Promise<void> {
    void fixture.app.handleAction({ type: 'open_pairing' });
    await flush();
    const scan = posted(fixture, 'start_scan').at(-1);
    if (scan === undefined) throw new Error('no scan');
    await port(fixture).emit(
        scanStartedEvent({ request_id: scan.request_id, scan_handle: scanHandle }),
    );
    await port(fixture).emit(
        deviceFoundEvent({
            scan_handle: scanHandle,
            device_handle: PAIR_DEVICE,
            label: DEVICE_LABEL,
        }),
    );
    await flush();
}

async function choose(fixture: AppFixture): Promise<void> {
    foundEarlier(fixture, PAIR_DEVICE);
    await fixture.app.handleAction({ type: 'connect', deviceHandle: PAIR_DEVICE });
}

/** Opens the flow, chooses the device, types the code and answers the transport connect. */
async function submit(
    fixture: AppFixture,
    code = CODE,
    scanHandle = HANDLE_SCAN,
): Promise<{ done: Promise<void> }> {
    await open(fixture, scanHandle);
    await choose(fixture);
    skipPosted(fixture);
    const submitted = fixture.app.submitPairingCode(code);
    await flush();
    const connect = last(fixture, 'connect');
    skipPosted(fixture);
    await port(fixture).emit(
        connectedEvent({ request_id: connect.request_id, connection_handle: pairHandle }),
    );
    await flush();
    // Wrapped: an async function would otherwise wait for the whole enrollment.
    return { done: submitted };
}

/** The scripted phone of one enrollment, on the identity the page will later authenticate. */
async function newPhone(code = CODE, known?: TestPhone) {
    const device = known ?? (await TestPhone.create());
    const peer = await PhonePeer.create({
        code,
        identity: device.identity,
        installationId: device.installationId,
    });
    return { device, peer };
}

/** The enrollment up to the client's answer to the phone's point. */
async function exchangeToConfirm(fixture: AppFixture, peer: PhonePeer) {
    const native = port(fixture);
    const request = await nextSend(native);
    await ackSend(native, request);
    await emitRecord(native, pairHandle, peer.offerFor(request.bytes));
    const point = await nextSend(native);
    await ackSend(native, point);
    await emitRecord(
        native,
        pairHandle,
        encodePairingFrame(PairingFrameType.CA, peer.acceptPoint(point.bytes)),
    );
}

async function exchangeToIdentity(fixture: AppFixture, peer: PhonePeer) {
    const native = port(fixture);
    await exchangeToConfirm(fixture, peer);
    const confirm = await nextSend(native);
    await ackSend(native, confirm);
    await peer.acceptConfirmB(confirm.bytes);
    await emitRecord(native, pairHandle, await peer.identityFrame());
}

/** The whole enrollment, ended by the phone's disconnect. */
async function enroll(fixture: AppFixture, peer: PhonePeer): Promise<void> {
    const native = port(fixture);
    await exchangeToIdentity(fixture, peer);
    const identity = await nextSend(native);
    await ackSend(native, identity);
    await peer.acceptClientIdentity(identity.bytes);
    await emitRecord(native, pairHandle, await peer.prepareFrame());
    const commit = await nextSend(native);
    await ackSend(native, commit);
    await emitRecord(native, pairHandle, await peer.completeFrame());
    const ack = await nextSend(native);
    await ackSend(native, ack);
    await flush();
    skipPosted(fixture);
    await native.emit(disconnectedEvent({ request_id: undefined, connection_handle: pairHandle }));
    await flush();
}

async function record(fixture: AppFixture, device: TestPhone) {
    const peers = await fixture.trust.peers();
    return peers.find((peer) => peer.installationId === hexOf(device.installationId));
}

/** Answers the page's own connect after a pairing: handshake and first pull. */
async function accept(fixture: AppFixture, device: TestPhone, handle = HANDLE_CONNECTION) {
    const connect = last(fixture, 'connect');
    skipPosted(fixture);
    await port(fixture).emit(
        connectedEvent({ request_id: connect.request_id, connection_handle: handle }),
    );
    const stored = await record(fixture, device);
    if (stored === undefined) throw new Error('not paired');
    const side = await answerHandshake(fixture, {
        phone: device,
        connectionHandle: handle,
        et: bytes(stored.enrollmentTranscript, 32),
    });
    skipStopScan(fixture);
    await answerPull(fixture, side, { connectionHandle: handle });
}

async function refuse(fixture: AppFixture, code: string, stage = 'connect'): Promise<void> {
    const connect = last(fixture, 'connect');
    await port(fixture).emit(
        wireErrorEvent({
            request_id: connect.request_id,
            code,
            recoverability: 'retryable',
            stage,
        }),
    );
    await flush();
}

/** Answers what the end of a flow asked the host: a last send, the disconnect, the scan stop. */
/** `from`: answer only what was posted since, when an earlier call answered the rest. */
async function release(fixture: AppFixture, from = 0): Promise<void> {
    await flush();
    const since = (type: string): Posted[] =>
        (port(fixture).posted as Posted[]).slice(from).filter((message) => message.type === type);
    const mock = port(fixture) as unknown as { delivered: number; posted: Posted[] };
    while (mock.posted.slice(mock.delivered).some((message) => message.type === 'send')) {
        const next = await port(fixture).nextPosted();
        if (next.type !== 'send') continue;
        await ackSend(port(fixture), {
            requestId: next.request_id as string,
            handle: next.connection_handle as string,
            bytes: new Uint8Array(),
        });
        await flush();
    }
    for (const request of since('disconnect')) {
        await port(fixture).emit(
            disconnectedEvent({
                request_id: request.request_id,
                connection_handle: request.connection_handle,
            }),
        );
    }
    await flush();
    for (const request of since('stop_scan')) {
        await port(fixture).emit(
            scanStoppedEvent({
                request_id: request.request_id,
                scan_handle: request.scan_handle,
            }),
        );
    }
    await flush();
}

async function paired(fixture: AppFixture) {
    const { device, peer } = await newPhone();
    await submit(fixture);
    await enroll(fixture, peer);
    await tick(fixture, RELEASE_DELAY_MS);
    return device;
}

describe('pairing from the page', () => {
    it('opens with a scan, and a chosen device asks for the code without a connect', async () => {
        const fixture = await started();
        await open(fixture);
        expect(searchTarget(fixture)).toEqual({ kind: 'pair' });
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
        const before = port(fixture).posted.length;
        await choose(fixture);
        expect(view(fixture)).toEqual({ step: 'code', device: DEVICE_LABEL, invalid: false });
        expect(fixture.view.last.pairing).toEqual(view(fixture));
        expect(port(fixture).posted).toHaveLength(before);
    });

    it('posts nothing for an entry that is not a code', async () => {
        const fixture = await started();
        await open(fixture);
        await choose(fixture);
        const before = port(fixture).posted.length;
        await fixture.app.submitPairingCode('12345');
        expect(view(fixture)).toEqual({ step: 'code', device: DEVICE_LABEL, invalid: true });
        expect(fixture.view.last.pairing).toEqual(view(fixture));
        expect(port(fixture).posted).toHaveLength(before);
    });

    it('takes the code that the view reports, and none after the page is gone', async () => {
        const fixture = await started();
        await open(fixture);
        await choose(fixture);
        fixture.view.typeCode('12345');
        await flush();
        expect(view(fixture)).toEqual({ step: 'code', device: DEVICE_LABEL, invalid: true });
        const models = fixture.view.models.length;
        fixture.app.dispose();
        fixture.view.typeCode(CODE);
        await flush();
        expect(fixture.view.models).toHaveLength(models);
    });

    it('shows the new phone and connects to it on the same device', async () => {
        const fixture = await started();
        const device = await paired(fixture);
        const stored = await record(fixture, device);
        const facts = fixture.app
            .phoneFacts()
            .find((each) => each.peerId === hexOf(device.installationId));
        expect(facts).toBeDefined();
        expect(view(fixture)).toEqual({
            step: 'paired',
            label: stored?.label,
            fingerprint: facts?.fingerprint,
        });
        expect(stored?.fingerprint.toUpperCase()).toContain(
            facts?.fingerprint.replaceAll(' ', '').slice(0, 4),
        );
        expect(searchTarget(fixture)).toBeNull();
        expect(last(fixture, 'connect').device_handle).toBe(PAIR_DEVICE);

        await accept(fixture, device);
        expect(failure(fixture)).toBeNull();
        expect(step(fixture)).toBe('paired');
    });

    it('connects only after the released pairing link had time to go down', async () => {
        const fixture = await started();
        const { device, peer } = await newPhone();
        await submit(fixture);
        await enroll(fixture, peer);
        const row = () =>
            fixture.view.last.phones.find((each) => each.peerId === hexOf(device.installationId));
        const connects = (): number => posted(fixture, 'connect').length;
        const before = connects();
        expect(row()?.state).toBe('connecting');
        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(connects()).toBe(before);
        await tick(fixture, 1);
        expect(connects()).toBe(before + 1);
    });

    it('waits for the pairing link to be released', async () => {
        const fixture = await started();
        const device = await paired(fixture);
        const connects = (): number => posted(fixture, 'connect').length;
        const first = connects();
        await refuse(fixture, 'busy', 'already_connected');
        await tick(fixture, 1_000);
        expect(connects()).toBe(first + 1);
        await refuse(fixture, 'busy', 'already_connected');
        await tick(fixture, 1_000);
        expect(connects()).toBe(first + 2);
        await accept(fixture, device);
        expect(failure(fixture)).toBeNull();
    });

    it('stays paired when the first connect fails, and the phone says why', async () => {
        const fixture = await started();
        const device = await paired(fixture);
        await refuse(fixture, 'connect_failed');
        expect(step(fixture)).toBe('paired');
        const facts = fixture.app
            .phoneFacts()
            .find((each) => each.peerId === hexOf(device.installationId));
        expect(facts?.failure).not.toBeNull();
    });

    it('lifts the hold-back of a phone that is paired again', async () => {
        const fixture = await started();
        const { device, peer } = await newPhone();
        const heldBack = (fixture.app as unknown as { phoneStates: { heldBack: Set<string> } })
            .phoneStates.heldBack;
        heldBack.add(hexOf(device.installationId));
        await submit(fixture);
        await enroll(fixture, peer);
        expect(heldBack.has(hexOf(device.installationId))).toBe(false);
    });

    it('closes the flow from the result', async () => {
        const fixture = await started();
        await paired(fixture);
        await fixture.app.handleAction({ type: 'close_pairing' });
        expect(view(fixture)).toEqual({ step: 'closed' });
    });
});

describe('pairing that fails', () => {
    async function expectFailed(fixture: AppFixture): Promise<void> {
        await release(fixture);
        expect(view(fixture)).toEqual({ step: 'failed' });
        expect(fixture.view.last.pairing).toEqual({ step: 'failed' });
        expect(failure(fixture)).toBeNull();
        expect(await fixture.trust.peers()).toHaveLength(1);
        // The host never gives the same scan handle twice.
        await open(fixture, HANDLE_SCAN_2);
        expect(step(fixture)).toBe('choose');
    }

    it('on a wrong code', async () => {
        const fixture = await started();
        const { peer } = await newPhone('111111');
        await submit(fixture);
        await exchangeToConfirm(fixture, peer);
        await flush();
        await expectFailed(fixture);
    });

    it('on a timeout', async () => {
        const fixture = await started();
        await submit(fixture);
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await flush();
        // Past the enrollment limit of 30 s, and before the scan expires.
        await tick(fixture, 31_000);
        await expectFailed(fixture);
    });

    it('when the connect times out, leaving the other phone as it was', async () => {
        const fixture = await started({ hint: 'winrt:phone' });
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
        await accept(fixture, fixture.phone);
        await open(fixture);
        await choose(fixture);
        const submitted = fixture.app.submitPairingCode(CODE);
        await flush();
        await tick(fixture, 30_000);
        await submitted;
        await flush();

        expect(step(fixture)).toBe('failed');
        expect(fixture.view.last.error).toBeNull();
        const [row] = fixture.view.last.phones;
        expect(row.disconnect).toMatchObject({ visible: true, enabled: true });
    });

    it('on a lost link', async () => {
        const fixture = await started();
        await submit(fixture);
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await flush();
        await port(fixture).emit(
            disconnectedEvent({ request_id: undefined, connection_handle: pairHandle }),
        );
        await flush();
        await expectFailed(fixture);
    });

    it('when the connect is refused', async () => {
        const fixture = await started();
        await open(fixture);
        await choose(fixture);
        const submitted = fixture.app.submitPairingCode(CODE);
        await flush();
        await refuse(fixture, 'connect_failed');
        await submitted;
        expect(step(fixture)).toBe('failed');
        await expectFailed(fixture);
    });

    it('for a phone that is listed already', async () => {
        const fixture = await started();
        const { peer } = await newPhone(CODE, fixture.phone);
        await submit(fixture);
        await exchangeToIdentity(fixture, peer);
        await flush();
        await expectFailed(fixture);
    });
});

describe('a phone that the full trust store refuses', () => {
    it('leaves the session and the shown code of another phone', async () => {
        const fixture = await started();
        const side = await connectPhone(fixture);
        await answerPull(fixture, side, { body: events(fixture.peerId, 1) });
        await takeAck(fixture, side, 2n);
        const shown = fixture.view.last.codeCards;
        const stored = await fixture.trust.peers();
        // The repository's refusal for a full store (test/trust.test.ts).
        const refusal = vi
            .spyOn(fixture.trust.repository, 'addPending')
            .mockRejectedValue(new TrustError());
        const { peer } = await newPhone();
        const before = port(fixture).posted.length;
        await submit(fixture);
        await exchangeToIdentity(fixture, peer);
        await release(fixture, before);

        expect(refusal).toHaveBeenCalled();
        expect(step(fixture)).toBe('failed');
        expect(await fixture.trust.peers()).toEqual(stored);
        expect(fixture.view.last.codeCards.map((card) => card.key)).toEqual(
            shown.map((card) => card.key),
        );
        expect(shown).toHaveLength(1);
        const [connection, ...others] = fixture.view.last.connections;
        expect(connection).toMatchObject({ handle: HANDLE_CONNECTION });
        expect(others.every((each) => each.handle !== HANDLE_CONNECTION)).toBe(true);
    });
});

describe('pairing after a link that the page closed', () => {
    const HINT = 'winrt:pair-device';

    async function codeOnHintedDevice(fixture: AppFixture, scanHandle: string) {
        await open(fixture, scanHandle);
        await port(fixture).emit(
            deviceFoundEvent({
                scan_handle: scanHandle,
                device_handle: PAIR_DEVICE,
                label: DEVICE_LABEL,
                platform_hint: HINT,
            }),
        );
        await flush();
        await choose(fixture);
        skipPosted(fixture);
    }

    /** A wrong code: the page closes the link itself. */
    async function failedOnce(fixture: AppFixture): Promise<void> {
        const { peer } = await newPhone('111111');
        await codeOnHintedDevice(fixture, HANDLE_SCAN);
        const submitted = fixture.app.submitPairingCode(CODE);
        await flush();
        const connect = last(fixture, 'connect');
        skipPosted(fixture);
        await port(fixture).emit(
            connectedEvent({
                request_id: connect.request_id,
                connection_handle: pairHandle,
                platform_hint: HINT,
            }),
        );
        await flush();
        await exchangeToConfirm(fixture, peer);
        await flush();
        await release(fixture);
        await submitted;
        expect(step(fixture)).toBe('failed');
    }

    it('pairs only after the closed link to the device is down', async () => {
        const fixture = await started();
        await failedOnce(fixture);
        const connects = posted(fixture, 'connect').length;

        await codeOnHintedDevice(fixture, HANDLE_SCAN_2);
        const submitted = fixture.app.submitPairingCode(CODE);
        await flush();
        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(posted(fixture, 'connect')).toHaveLength(connects);
        await tick(fixture, 1);
        expect(posted(fixture, 'connect')).toHaveLength(connects + 1);
        await refuse(fixture, 'connect_failed');
        await submitted;
    });

    it('posts no connect when the pairing was closed during the wait', async () => {
        const fixture = await started();
        await failedOnce(fixture);
        const connects = posted(fixture, 'connect').length;

        await codeOnHintedDevice(fixture, HANDLE_SCAN_2);
        const submitted = fixture.app.submitPairingCode(CODE);
        await flush();
        void fixture.app.handleAction({ type: 'close_pairing' });
        await flush();
        await tick(fixture, RELEASE_DELAY_MS);
        await submitted;

        expect(posted(fixture, 'connect')).toHaveLength(connects);
    });
});

describe('pairing while the page tries a found device', () => {
    const HINT = 'winrt:pair-device';

    /** The search for a remembered phone tries the device; then the user pairs on it. */
    async function codeDuringTry() {
        const fixture = await started({ hint: 'winrt:old-address' });
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
        await refuse(fixture, 'connect_failed', 'unreachable');
        const scan = last(fixture, 'start_scan');
        await port(fixture).emit(
            scanStartedEvent({ request_id: scan.request_id, scan_handle: HANDLE_SCAN }),
        );
        await port(fixture).emit(
            deviceFoundEvent({
                device_handle: PAIR_DEVICE,
                label: DEVICE_LABEL,
                platform_hint: HINT,
            }),
        );
        await flush();
        const tried = last(fixture, 'connect');
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await choose(fixture);
        skipPosted(fixture);
        const submitted = fixture.app.submitPairingCode(CODE);
        await flush();
        return { fixture, tried, submitted, connects: posted(fixture, 'connect').length };
    }

    it('waits with the enrollment for a running try', async () => {
        const { fixture, tried, submitted, connects } = await codeDuringTry();
        expect(last(fixture, 'connect')).toBe(tried);

        await refuse(fixture, 'connect_failed', 'unreachable');

        expect(posted(fixture, 'connect')).toHaveLength(connects + 1);
        await refuse(fixture, 'connect_failed');
        await submitted;
    });

    it('waits for the link of a failed try on the same device', async () => {
        const { fixture, tried, submitted, connects } = await codeDuringTry();

        await impostor(fixture, tried, HINT);
        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(posted(fixture, 'connect')).toHaveLength(connects);
        await tick(fixture, 1);

        expect(posted(fixture, 'connect')).toHaveLength(connects + 1);
        await refuse(fixture, 'connect_failed');
        await submitted;
    });

    it('does not enroll when the pairing was closed meanwhile', async () => {
        const { fixture, submitted, connects } = await codeDuringTry();
        void fixture.app.handleAction({ type: 'close_pairing' });
        await flush();

        await refuse(fixture, 'connect_failed', 'unreachable');
        await submitted;

        expect(posted(fixture, 'connect')).toHaveLength(connects);
    });
});

describe('pairing that the user or the port ends', () => {
    async function expectClosed(fixture: AppFixture): Promise<void> {
        skipPosted(fixture);
        const closing = fixture.app.handleAction({ type: 'close_pairing' });
        await flush();
        for (const request of posted(fixture, 'disconnect')) {
            await port(fixture).emit(
                disconnectedEvent({
                    request_id: request.request_id,
                    connection_handle: request.connection_handle,
                }),
            );
        }
        await flush();
        const stop = last(fixture, 'stop_scan');
        expect(stop.scan_handle).toBe(HANDLE_SCAN);
        await port(fixture).emit(
            scanStoppedEvent({ request_id: stop.request_id, scan_handle: HANDLE_SCAN }),
        );
        await closing;
        expect(view(fixture)).toEqual({ step: 'closed' });
        expect(searchTarget(fixture)).toBeNull();
        expect(await fixture.trust.peers()).toHaveLength(1);
    }

    it('cancels at the choice', async () => {
        const fixture = await started();
        await open(fixture);
        await expectClosed(fixture);
    });

    it('cancels at the code', async () => {
        const fixture = await started();
        await open(fixture);
        await choose(fixture);
        await expectClosed(fixture);
    });

    it('cancels a running exchange and leaves no pending record', async () => {
        const fixture = await started();
        const { peer } = await newPhone();
        await submit(fixture);
        await exchangeToIdentity(fixture, peer);
        const identity = await nextSend(port(fixture));
        await ackSend(port(fixture), identity);
        await flush();
        expect(await fixture.trust.peers()).toHaveLength(2);
        await expectClosed(fixture);
    });

    it('fails on a lost port and keeps the pending record', async () => {
        const fixture = await started();
        const { peer } = await newPhone();
        await submit(fixture);
        await exchangeToIdentity(fixture, peer);
        const identity = await nextSend(port(fixture));
        await ackSend(port(fixture), identity);
        await flush();
        port(fixture).disconnect();
        await flush();
        expect(view(fixture)).toEqual({ step: 'failed' });
        expect(await fixture.trust.peers()).toHaveLength(2);
    });

    it('closes a flow that only chose when the port is lost', async () => {
        const fixture = await started();
        await open(fixture);
        port(fixture).disconnect();
        await flush();
        expect(view(fixture)).toEqual({ step: 'closed' });
    });

    it('takes over a search for a phone and reuses its scan', async () => {
        const fixture = await started();
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
        const scan = last(fixture, 'start_scan');
        await port(fixture).emit(
            scanStartedEvent({ request_id: scan.request_id, scan_handle: HANDLE_SCAN }),
        );
        await flush();
        await fixture.app.handleAction({ type: 'open_pairing' });
        expect(searchTarget(fixture)).toEqual({ kind: 'pair' });
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
        expect(step(fixture)).toBe('choose');
    });

    it('refuses Connect on a phone while it is open', async () => {
        const fixture = await started({ hint: 'winrt:phone-a' });
        await open(fixture);
        const before = port(fixture).posted.length;
        await fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        expect(port(fixture).posted).toHaveLength(before);
    });

    it('closes a flow whose scan expired without a report', async () => {
        const fixture = await started();
        await open(fixture);
        await tick(fixture, 10 * 60_000);
        await fixture.app.handleAction({ type: 'close_pairing' });
        expect(view(fixture)).toEqual({ step: 'closed' });
        expect(posted(fixture, 'stop_scan')).toHaveLength(0);
        expect(failure(fixture)).toBeNull();
    });

    it('closes the flow with its search', async () => {
        const fixture = await started();
        await open(fixture);
        void fixture.app.handleAction({ type: 'close_search' });
        await flush();
        expect(view(fixture)).toEqual({ step: 'closed' });
    });
});

describe('a pairing that stays in step with the page', () => {
    async function close(fixture: AppFixture): Promise<void> {
        void fixture.app.handleAction({ type: 'close_search' });
        await flush();
    }

    it('closes although the scan was refused', async () => {
        const fixture = await started();
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await port(fixture).emit(
            wireErrorEvent({
                request_id: last(fixture, 'start_scan').request_id,
                code: 'scan_failed',
                recoverability: 'retryable',
                stage: 'radio_off',
            }),
        );
        await flush();
        await close(fixture);
        expect(view(fixture)).toEqual({ step: 'closed' });
    });

    it('is not replaced by the search of a connect that fails meanwhile', async () => {
        const fixture = await started({ hint: 'winrt:phone-a' });
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
        const connect = last(fixture, 'connect');
        await open(fixture);
        await port(fixture).emit(
            wireErrorEvent({
                request_id: connect.request_id,
                code: 'connect_failed',
                recoverability: 'retryable',
                stage: 'gatt_connect',
            }),
        );
        await flush();
        expect(searchTarget(fixture)).toEqual({ kind: 'pair' });
        await close(fixture);
        expect(view(fixture)).toEqual({ step: 'closed' });
    });

    const states = (fixture: AppFixture) => fixture.view.last.phones.map((phone) => phone.state);

    it('lists the unfinished phone of a pairing whose link was lost', async () => {
        const fixture = await started();
        const { peer } = await newPhone();
        await submit(fixture);
        await exchangeToIdentity(fixture, peer);
        const identity = await nextSend(port(fixture));
        await ackSend(port(fixture), identity);
        await flush();
        await port(fixture).emit(
            disconnectedEvent({ request_id: undefined, connection_handle: pairHandle }),
        );
        await release(fixture);
        expect(step(fixture)).toBe('failed');
        expect(states(fixture)).toContain('unfinished');
    });

    it('lists no phone that a cancel removed again', async () => {
        const fixture = await started();
        const { peer } = await newPhone();
        await submit(fixture);
        await exchangeToIdentity(fixture, peer);
        const identity = await nextSend(port(fixture));
        await ackSend(port(fixture), identity);
        await flush();
        await (
            fixture.app as unknown as { directory: { refresh(): Promise<unknown> } }
        ).directory.refresh();
        expect(fixture.view.last.phones).toHaveLength(2);
        void fixture.app.handleAction({ type: 'close_pairing' });
        await release(fixture);
        expect(fixture.view.last.phones).toHaveLength(1);
    });

    it('lists a phone that a cancel came too late for', async () => {
        const fixture = await started();
        const { device, peer } = await newPhone();
        await submit(fixture);
        await exchangeToIdentity(fixture, peer);
        const identity = await nextSend(port(fixture));
        await ackSend(port(fixture), identity);
        await peer.acceptClientIdentity(identity.bytes);
        await emitRecord(port(fixture), pairHandle, await peer.prepareFrame());
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await emitRecord(port(fixture), pairHandle, await peer.completeFrame());
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await flush();
        expect(step(fixture)).toBe('running');
        void fixture.app.handleAction({ type: 'close_pairing' });
        await release(fixture);
        expect(fixture.view.last.phones.map((phone) => phone.peerId)).toContain(
            hexOf(device.installationId),
        );
    });
});

describe('the typed code', () => {
    const SECRET = '918273';

    it.each(['success', 'failure'])('stays out of every output after %s', async (result) => {
        const logged: unknown[] = [];
        const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
            vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args)),
        );
        try {
            const fixture = await started();
            const { peer } = await newPhone(result === 'success' ? SECRET : '111111');
            await submit(fixture, SECRET);
            if (result === 'success') await enroll(fixture, peer);
            else await exchangeToConfirm(fixture, peer);
            if (result === 'failure') await release(fixture);
            await flush();
            expect(step(fixture)).toBe(result === 'success' ? 'paired' : 'failed');
            const seen = JSON.stringify([
                fixture.view.models,
                logged,
                await fixture.trust.peers(),
                fixture.app.pairingState,
            ]);
            expect(seen).not.toContain(SECRET);
        } finally {
            for (const spy of spies) spy.mockRestore();
        }
    });
});

describe('pairing again after an attempt that did not finish', () => {
    /** An enrollment whose link drops after the identity exchange: a pending record stays. */
    async function loseAfterIdentity(fixture: AppFixture, peer: PhonePeer): Promise<void> {
        const from = port(fixture).posted.length;
        await exchangeToIdentity(fixture, peer);
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await flush();
        await port(fixture).emit(
            disconnectedEvent({ request_id: undefined, connection_handle: pairHandle }),
        );
        await release(fixture, from);
    }

    async function closeAndRemove(fixture: AppFixture, peerId: string): Promise<void> {
        const from = port(fixture).posted.length;
        void fixture.app.handleAction({ type: 'close_pairing' });
        await release(fixture, from);
        skipPosted(fixture);
        void fixture.app.handleAction({ type: 'remove_phone', peerId });
        await release(fixture, from);
    }

    it('can remove the phone of every attempt, not only of the first', async () => {
        const fixture = await started();
        const { device, peer } = await newPhone();
        const peerId = hexOf(device.installationId);
        await submit(fixture);
        await loseAfterIdentity(fixture, peer);
        await closeAndRemove(fixture, peerId);
        expect(await record(fixture, device)).toBeUndefined();

        const again = await newPhone(CODE, device);
        pairHandle = 'c0000000000000f2';
        await submit(fixture, CODE, HANDLE_SCAN_2);
        await loseAfterIdentity(fixture, again.peer);
        const row = fixture.view.last.phones.find((phone) => phone.peerId === peerId);
        expect(row?.remove.enabled).toBe(true);
        await closeAndRemove(fixture, peerId);
        expect(await record(fixture, device)).toBeUndefined();
    });

    it('is not failed by the late end of a cancelled attempt', async () => {
        const fixture = await started();
        await open(fixture);
        await choose(fixture);
        skipPosted(fixture);
        const cancelled = fixture.app.submitPairingCode(CODE);
        await flush();
        const hanging = last(fixture, 'connect');
        void fixture.app.handleAction({ type: 'close_pairing' });
        await release(fixture);
        await open(fixture, HANDLE_SCAN_2);
        await choose(fixture);
        void fixture.app.submitPairingCode(CODE);
        await flush();

        await port(fixture).emit(
            wireErrorEvent({
                request_id: hanging.request_id,
                code: 'connect_failed',
                recoverability: 'retryable',
                stage: 'connect',
            }),
        );
        await cancelled;
        await flush();
        expect(step(fixture)).toBe('running');
    });
});
