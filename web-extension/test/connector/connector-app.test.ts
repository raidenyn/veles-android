import { describe, expect, it, vi } from 'vitest';

import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import { ConnectorApp, type ConnectorAction, type ConnectorView } from '../../src/connector';
import type { PeerHint } from '../../src/connector/hints';
import type { ConnectorViewModel } from '../../src/connector/view-model';
import { RecordType } from '../../src/session/wire';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_DEVICE_2,
    HANDLE_SCAN,
    HANDLE_SCAN_2,
    connectedEvent,
    deviceFoundEvent,
    disconnectedEvent,
    readyEvent,
    scanStartedEvent,
    scanStoppedEvent,
    shutdownCompleteEvent,
    wireErrorEvent,
} from './fixtures';
import type { MockNativePort } from './mock-port';
import {
    foundEarlier,
    type PhoneSide,
    type PostedSend,
    ackSend,
    answerHandshake,
    answerPull,
    createTestController,
    createTestTrust,
    deferred,
    emitRecord,
    flush as sessionFlush,
    manualTimers,
    sessionEngineDeps,
} from './session-harness';
import { TestPhone } from '../session/client-harness';

class RecordingView implements ConnectorView {
    readonly models: ConnectorViewModel[] = [];
    private listener: ((action: ConnectorAction) => void) | null = null;

    render(viewModel: ConnectorViewModel): void {
        this.models.push(viewModel);
    }

    onAction(listener: (action: ConnectorAction) => void): () => void {
        this.listener = listener;
        return () => {
            if (this.listener === listener) this.listener = null;
        };
    }

    emit(action: ConnectorAction): void {
        this.listener?.(action);
    }

    get last(): ConnectorViewModel {
        const model = this.models.at(-1);
        if (model === undefined) throw new Error('no view model rendered');
        return model;
    }
}

async function flush(): Promise<void> {
    for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

async function setup(options: { extraPeers?: number; automatic?: boolean } = {}) {
    const context = createTestController();
    const trust = await createTestTrust(context.clock);
    const phone = await TestPhone.create();
    const peerId = await trust.addPeer(phone, { state: 'active', hint: 'winrt:phone-a' });
    const others: { phone: TestPhone; peerId: string }[] = [];
    for (let index = 0; index < (options.extraPeers ?? 0); index += 1) {
        const other = await TestPhone.create();
        const otherId = await trust.addPeer(other, {
            state: 'active',
            label: `Second phone ${index + 1}`,
        });
        others.push({ phone: other, peerId: otherId });
    }
    const view = new RecordingView();
    const activePeers = vi.fn<() => Promise<PeerHint[]>>(async () => []);
    const app = new ConnectorApp({
        controller: context.controller,
        view,
        trustSource: { activePeers },
        ...(options.automatic === true
            ? { setTimeout: context.clock.setTimeout, clearTimeout: context.clock.clearTimeout }
            : manualTimers(context.clock)),
        session: {
            createRepository(verifier) {
                trust.bindVerifier(verifier);
                return trust.repository;
            },
            createEngineDeps(handle, peer, localInstallationId) {
                return sessionEngineDeps(trust, context.clock, localInstallationId)(handle, peer);
            },
        },
    });
    return { ...context, app, view, activePeers, trust, phone, peerId, others };
}

type AppContext = Awaited<ReturnType<typeof setup>>;

/** A handshake followed by the phone's empty answer to the opening pull. */
async function connectSession(
    context: AppContext,
    options: { phone: TestPhone; connectionHandle?: string },
): Promise<PhoneSide> {
    const side = await answerHandshake(context, options);
    await answerPull(context, side, {
        ...(options.connectionHandle === undefined
            ? {}
            : { connectionHandle: options.connectionHandle }),
    });
    return side;
}

async function startReady(
    context: AppContext,
    overrides: Record<string, unknown> = {},
): Promise<AppContext> {
    const started = context.app.start();
    const posted = await context.currentPort().nextPosted();
    await context.currentPort().emit(readyEvent({ request_id: posted.request_id, ...overrides }));
    await started;
    await sessionFlush();
    expect(context.view.last.host.state).toBe('ready');
    return context;
}

/** The first timer only schedules the connect of the remembered phones: two rounds post it. */
async function settleRemembered(context: AppContext): Promise<void> {
    for (const delay of [0, RELEASE_DELAY_MS]) {
        context.clock.advance(delay);
        await flush();
    }
}

/** Answers the automatic connect of phone A and completes its session. */
async function establishRemembered(context: AppContext): Promise<void> {
    await settleRemembered(context);
    const request = await context.currentPort().nextPosted();
    expect(request).toMatchObject({ type: 'connect', platform_hint: 'winrt:phone-a' });
    await context.currentPort().emit(
        connectedEvent({
            request_id: request.request_id as string,
            connection_handle: HANDLE_CONNECTION,
            platform_hint: 'winrt:phone-a',
        }),
    );
    await connectSession(context, { phone: context.phone });
    await flush();
}

/** Loses the port, lets the host cycle reopen it after `delay` and answers `hello`. */
async function replaceHost(context: AppContext, delay = 1_000): Promise<void> {
    await context.currentPort().disconnect();
    await flush();
    context.clock.advance(delay);
    await flush();
    const hello = await context.currentPort().nextPosted();
    await context.currentPort().emit(readyEvent({ request_id: hello.request_id }));
    await flush();
}

function postedTypes(context: AppContext): unknown[] {
    return context.currentPort().posted.map((message) => (message as { type?: string }).type);
}

describe('connector app startup and recovery', () => {
    it('opens the host and negotiates hello on startup', async () => {
        const context = await setup();
        const started = context.app.start();
        const posted = await context.currentPort().nextPosted();
        expect(posted).toMatchObject({
            type: 'hello',
            envelope_version: 1,
            api_versions: [1],
        });
        await context.currentPort().emit(readyEvent({ request_id: posted.request_id }));
        await started;
        await flush();

        expect(context.view.last).toMatchObject({
            phase: 'ready',
            hostStatusText: expect.stringContaining('veles-bridge-1.0.0'),
        });
        expect(context.view.last.controls.search.enabled).toBe(true);
    });

    it('shows install guidance for an asynchronous missing host and Retry reopens the bridge', async () => {
        const context = await setup();
        const started = context.app.start();
        await context.currentPort().nextPosted();
        await context.currentPort().disconnect('Specified native messaging host not found.');
        await started;
        await flush();

        expect(context.view.last.guidance?.kind).toBe('missing_host');
        expect(context.view.last.controls.ble).toBe(false);
        expect(context.view.last.controls.reconnect).toMatchObject({
            label: 'Retry',
            enabled: true,
        });

        const retry = context.app.handleAction({ type: 'retry' });
        const retried = await context.currentPort().nextPosted();
        expect(retried).toMatchObject({ type: 'hello' });
        expect(context.ports).toHaveLength(2);
        await context.currentPort().emit(readyEvent({ request_id: retried.request_id }));
        await retry;
        await flush();
        expect(context.view.last.guidance).toBeNull();
        expect(context.view.last.phase).toBe('ready');
    });

    it('fails closed with update guidance for an incompatible API', async () => {
        const context = await setup();
        const started = context.app.start();
        const posted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            wireErrorEvent({
                api_version: undefined,
                request_id: posted.request_id,
                code: 'incompatible_api',
                recoverability: 'fatal',
                stage: 'negotiation',
            }),
        );
        await started;
        await flush();

        expect(context.view.last.guidance?.kind).toBe('incompatible_api');
        expect(context.view.last.controls.search.enabled).toBe(false);
        expect(context.view.last.controls.ble).toBe(false);
        expect(
            context
                .currentPort()
                .posted.filter((m) => (m as { type: string }).type === 'start_scan'),
        ).toEqual([]);
    });
});

describe('connector app unsolicited host failures', () => {
    it('shows macOS permission guidance for an unsolicited scan failure and keeps a healthy link', async () => {
        const context = await startReady(await setup(), { platform: 'macos' });

        const scan = context.app.handleAction({ type: 'search' });
        const scanPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: scanPosted.request_id as string }));
        await scan;
        await context.currentPort().emit(deviceFoundEvent());
        foundEarlier(context, HANDLE_DEVICE);
        const connect = context.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
        });
        const connectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            connectedEvent({
                request_id: connectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await connectSession(context, { phone: context.phone });
        await connect;
        await flush();
        const before = context.currentPort().posted.length;

        // The host ends an already-started scan with an unsolicited error,
        // then emits the lifecycle stop. There is no request to correlate.
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: undefined,
                code: 'scan_failed',
                recoverability: 'retryable',
                stage: 'access_denied',
                scan_handle: HANDLE_SCAN,
            }),
        );
        await flush();
        expect(context.view.last.error).toMatchObject({
            code: 'scan_failed',
            stage: 'access_denied',
        });
        expect(context.view.last.guidance?.kind).toBe('macos_permission');
        expect(context.view.last.controls.reconnect).toMatchObject({
            enabled: true,
            label: 'Retry',
        });
        expect(context.controller.isOpen()).toBe(true);
        expect(context.controller.snapshot().connections.map((row) => row.handle)).toEqual([
            HANDLE_CONNECTION,
        ]);

        await context.currentPort().emit({
            envelope_version: 1,
            api_version: 1,
            type: 'scan_state',
            scan_handle: HANDLE_SCAN,
            status: 'stopped',
        });
        await flush();
        // The stop is idempotent for the displayed failure: guidance remains,
        // the survivor connection is untouched, and nothing is replayed.
        expect(context.view.last.guidance?.kind).toBe('macos_permission');
        expect(context.controller.snapshot().connections.map((row) => row.handle)).toEqual([
            HANDLE_CONNECTION,
        ]);
        expect(context.currentPort().posted).toHaveLength(before);
        expect(context.view.last.controls.search.enabled).toBe(true);

        // Search remains an explicit permission probe even while the sticky
        // guidance is shown.
        const probe = context.app.handleAction({ type: 'search' });
        const probePosted = await context.currentPort().nextPosted();
        expect(probePosted).toMatchObject({ type: 'start_scan' });
        await context.currentPort().emit(
            scanStartedEvent({
                request_id: probePosted.request_id as string,
                scan_handle: HANDLE_SCAN_2,
            }),
        );
        await probe;
        await flush();
        expect(context.view.last.guidance).toBeNull();
    });
});

describe('connector app search and connection actions', () => {
    it('searches, lists discovered phones, connects and disconnects without replaying work', async () => {
        const context = await startReady(await setup());

        const search = context.app.handleAction({ type: 'search' });
        const scanPosted = await context.currentPort().nextPosted();
        expect(scanPosted).toMatchObject({ type: 'start_scan' });
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: scanPosted.request_id as string }));
        await search;
        await context.currentPort().emit(deviceFoundEvent());
        await flush();

        expect(context.view.last.devices[0]).toMatchObject({
            handle: HANDLE_DEVICE,
            label: 'Pixel test phone',
            canConnect: true,
        });
        expect(context.view.last.scanStatusText).toContain('Searching');

        foundEarlier(context, HANDLE_DEVICE);
        const connect = context.app.handleAction({ type: 'connect', deviceHandle: HANDLE_DEVICE });
        const connectPosted = await context.currentPort().nextPosted();
        expect(connectPosted).toMatchObject({ type: 'connect', device_handle: HANDLE_DEVICE });
        await context.currentPort().emit(
            connectedEvent({
                request_id: connectPosted.request_id as string,
                platform_hint: 'winrt:provisional',
            }),
        );
        await connectSession(context, { phone: context.phone });
        await connect;
        await flush();
        expect(context.view.last.connections[0]).toMatchObject({
            label: 'Pixel test phone',
            status: 'connected',
            hintLabel: 'Unverified hint: winrt:provisional',
        });
        // The connected hint stays provisional display data; it is persisted
        // only after the session's authentication gate opens (below), never on
        // the transport connect itself, and the recovery hint source is not
        // consulted for a manual connect.
        expect(context.activePeers).not.toHaveBeenCalled();

        const beforeDisconnect = context.currentPort().posted.length;
        const disconnect = context.app.handleAction({
            type: 'disconnect',
            connectionHandle: context.view.last.connections[0]?.handle ?? '',
        });
        const disconnectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: disconnectPosted.request_id as string,
                connection_handle: context.view.last.connections[0]?.handle,
            }),
        );
        await disconnect;
        await flush();
        expect(context.view.last.connections).toEqual([]);

        context.clock.advance(60_000);
        await flush();
        expect(context.currentPort().posted).toHaveLength(beforeDisconnect + 1);
    });

    it('stops an active scan through the explicit stop control', async () => {
        const context = await startReady(await setup());
        const search = context.app.handleAction({ type: 'search' });
        const scanPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: scanPosted.request_id as string }));
        await search;
        await flush();
        expect(context.view.last.controls.stopScan.enabled).toBe(true);

        const stop = context.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        const stopPosted = await context.currentPort().nextPosted();
        expect(stopPosted).toMatchObject({ type: 'stop_scan', scan_handle: HANDLE_SCAN });
        await context
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stopPosted.request_id as string }));
        await stop;
        await flush();
        expect(context.view.last.controls.stopScan.visible).toBe(false);
    });
});

describe('connector app shutdown and stale work', () => {
    it('shuts down explicitly and does not auto-reconnect afterwards', async () => {
        const context = await startReady(await setup());
        const shut = context.app.handleAction({ type: 'shutdown' });
        const posted = await context.currentPort().nextPosted();
        expect(posted).toMatchObject({ type: 'shutdown' });
        await context
            .currentPort()
            .emit(shutdownCompleteEvent({ request_id: posted.request_id as string }));
        await shut;
        await flush();
        expect(context.view.last.phase).toBe('shut_down');

        const postedBefore = context.currentPort().posted.length;
        context.clock.advance(60_000);
        await flush();
        expect(context.currentPort().posted).toHaveLength(postedBefore);
    });

    it('offers Reconnect when the host is gone before the shutdown closed its port', async () => {
        const context = await startReady(await setup());
        const shut = context.app.handleAction({ type: 'shutdown' });
        const port = context.currentPort();
        const posted = await port.nextPosted();
        // The host exits right after its last message; macOS Chrome reports that first.
        await port.emitThenDisconnect(
            shutdownCompleteEvent({ request_id: posted.request_id as string }),
            'Native host has exited.',
        );
        await shut;
        await flush();

        expect(context.view.last.phase).toBe('shut_down');
        expect(context.view.last.controls.reconnect.enabled).toBe(true);
    });

    it('keeps Reconnect usable after Shut down on a port that is already lost', async () => {
        const context = await startReady(await setup());
        await context.currentPort().disconnect();
        await flush();

        await context.app.handleAction({ type: 'shutdown' });
        await flush();

        expect(context.view.last.controls.reconnect.enabled).toBe(true);
    });

    it('keeps Reconnect usable when the host breaks the protocol during a shutdown', async () => {
        const context = await startReady(await setup());
        const shut = context.app.handleAction({ type: 'shutdown' });
        await context.currentPort().nextPosted();

        await context.currentPort().emit({ type: 'nonsense' });
        await shut;
        await flush();

        expect(context.view.last.controls.reconnect.enabled).toBe(true);
    });

    it('cancels a scheduled reconnect on tab close and ignores a stale hello', async () => {
        const context = await startReady(await setup());
        await context.currentPort().disconnect();
        await flush();
        expect(context.clock.pendingTimers).toBeGreaterThan(0);
        const renders = context.view.models.length;

        context.app.dispose();
        context.clock.advance(60_000);
        await flush();
        expect(context.clock.pendingTimers).toBe(0);
        expect(context.view.models).toHaveLength(renders);

        const stale = await setup();
        const started = stale.app.start();
        await stale.currentPort().nextPosted();
        stale.app.dispose();
        const posted = stale.currentPort().posted[0] as { request_id: string };
        await stale.currentPort().emit(readyEvent({ request_id: posted.request_id }));
        await started;
        await flush();
        expect(stale.view.models.every((model) => model.phase !== 'ready')).toBe(true);
    });

    it('does not create a replacement port after app close even if a stale disconnect arrives', async () => {
        const context = await startReady(await setup());
        const before = context.currentPort().posted.length;

        context.app.dispose();
        await context.currentPort().disconnect();
        await flush();
        context.clock.advance(60_000);
        await flush();

        expect(context.ports).toHaveLength(1);
        expect(context.currentPort().posted).toHaveLength(before);
    });

    it('uses Retry as a real same-Mac access probe, then clears permission guidance on success', async () => {
        const context = await startReady(await setup(), { platform: 'macos' });

        const scan = context.app.handleAction({ type: 'search' });
        const scanPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: scanPosted.request_id,
                code: 'scan_failed',
                recoverability: 'retryable',
                stage: 'access_denied',
            }),
        );
        await scan;
        await flush();
        expect(context.view.last.guidance?.kind).toBe('macos_permission');
        // Permission guidance stays sticky, but its probe controls are usable.
        expect(context.view.last.controls.search.enabled).toBe(true);
        expect(context.view.last.controls.reconnect).toMatchObject({
            enabled: true,
            label: 'Retry',
        });

        // Retry restarts and negotiates, then performs a real scan/access probe
        // rather than stopping at hello.
        const retry = context.app.handleAction({ type: 'retry' });
        await flush();
        const retried = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(readyEvent({ request_id: retried.request_id, platform: 'macos' }));
        const probe = await context.currentPort().nextPosted();
        expect(probe).toMatchObject({ type: 'start_scan' });
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: probe.request_id as string }));
        await retry;
        await flush();
        expect(context.view.last.guidance).toBeNull();
        expect(context.view.last.phase).toBe('ready');
        expect(context.view.last.controls.stopScan.enabled).toBe(true);

        // Once the probe succeeded, a later generic failure is not misreported
        // as a permission problem.
        const stop = context.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        const stopPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stopPosted.request_id as string }));
        await stop;
        await flush();

        const generic = context.app.handleAction({ type: 'search' });
        const genericPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: genericPosted.request_id,
                code: 'scan_failed',
                recoverability: 'retryable',
                stage: 'phone_unavailable',
            }),
        );
        await generic;
        await flush();
        expect(context.view.last.guidance?.kind).not.toBe('macos_permission');
    });
});

// ---------------------------------------------------------------------------
// Removal delivery hold
// ---------------------------------------------------------------------------

/**
 * The connector's private recovery marks for held removal links. Production wires them through
 * `SessionManager.onRemovalHold`; these tests read the set to pin its lifecycle.
 */
function holdMarks(app: ConnectorApp): Set<string> {
    const marks = (app as unknown as { removalHoldHandles?: Set<string> }).removalHoldHandles;
    if (marks === undefined) throw new Error('ConnectorApp.removalHoldHandles is not wired');
    return marks;
}

/** Waits for the next posted send of one handle, skipping unrelated posts. */
async function nextSendFor(port: MockNativePort, handle: string): Promise<PostedSend> {
    for (;;) {
        const message = await port.nextPosted();
        if (message.type !== 'send' || message.connection_handle !== handle) continue;
        return {
            requestId: message.request_id as string,
            handle,
            bytes: Uint8Array.from(Buffer.from(message.record_base64 as string, 'base64')),
        };
    }
}

/** Waits for the next posted disconnect request of one handle. */
async function nextDisconnectFor(
    port: MockNativePort,
    handle: string,
): Promise<Record<string, unknown>> {
    for (;;) {
        const message = await port.nextPosted();
        if (message.type === 'disconnect' && message.connection_handle === handle) return message;
    }
}

function disconnects(port: MockNativePort, handle: string): Record<string, unknown>[] {
    return port.posted.filter(
        (message): message is Record<string, unknown> =>
            typeof message === 'object' &&
            message !== null &&
            (message as { type?: unknown }).type === 'disconnect' &&
            (message as { connection_handle?: unknown }).connection_handle === handle,
    );
}

/** Posts of one type the connector made after `from`, for "nothing was scheduled" assertions. */
function postsOfType(port: MockNativePort, from: number, type: string): Record<string, unknown>[] {
    return port.posted
        .slice(from)
        .filter(
            (message): message is Record<string, unknown> =>
                typeof message === 'object' &&
                message !== null &&
                (message as { type?: unknown }).type === type,
        );
}

/** Opens one authenticated session through the connector's own connect action. */
async function connectPhone(
    context: AppContext,
    options: {
        phone?: TestPhone;
        peerId?: string;
        connectionHandle?: string;
        deviceHandle?: string;
    } = {},
): Promise<PhoneSide> {
    const connectionHandle = options.connectionHandle ?? HANDLE_CONNECTION;
    const deviceHandle = options.deviceHandle ?? HANDLE_DEVICE;
    foundEarlier(context, deviceHandle);
    const connect = context.app.handleAction({
        type: 'connect',
        deviceHandle,
        ...(options.peerId === undefined ? {} : { peerId: options.peerId }),
    });
    const posted = await context.currentPort().nextPosted();
    await context.currentPort().emit(
        connectedEvent({
            request_id: posted.request_id as string,
            connection_handle: connectionHandle,
        }),
    );
    const side = await connectSession(context, {
        phone: options.phone ?? context.phone,
        connectionHandle,
    });
    await connect;
    await flush();
    return side;
}

/**
 * Emits the phone's `removal_request` and acks the sealed `removal_response`, so the responder's
 * delivery hold is open. The reply is returned for the response assertions.
 */
async function openRemovalHold(
    context: AppContext,
    side: PhoneSide,
    connectionHandle: string = HANDLE_CONNECTION,
): Promise<PostedSend> {
    const port = context.currentPort();
    await emitRecord(
        port,
        connectionHandle,
        await side.applicationFrame(RecordType.REMOVAL_REQUEST, 2n),
    );
    const reply = await nextSendFor(port, connectionHandle);
    await ackSend(port, reply);
    await flush();
    return reply;
}

describe('connector app removal delivery hold', () => {
    it('holds the response link and schedules no recovery when the phone closes it', async () => {
        const context = await startReady(await setup());
        const side = await connectPhone(context);
        const port = context.currentPort();

        const reply = await openRemovalHold(context, side);
        expect((await side.openClientRecord(reply.bytes, 2n)).type).toBe(
            RecordType.REMOVAL_RESPONSE,
        );
        // `sent` is only local submission: the link stays held, with no disconnect request.
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(0);

        const before = port.posted.length;
        await port.emit(
            disconnectedEvent({ request_id: undefined, connection_handle: HANDLE_CONNECTION }),
        );
        await flush();
        context.clock.advance(1_000);
        await flush();

        // The removed handle must not be reconnected or re-scanned for.
        expect(postsOfType(port, before, 'start_scan')).toEqual([]);
        expect(postsOfType(port, before, 'connect')).toEqual([]);
        // The peer close finished the hold locally: no disconnect and no lingering mark.
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(0);
        expect(holdMarks(context.app).has(HANDLE_CONNECTION)).toBe(false);
        expect(context.controller.snapshot().connections).toHaveLength(0);
    });

    it('finishes the held link on a reset without scheduling recovery', async () => {
        const context = await startReady(await setup());
        const side = await connectPhone(context);
        const port = context.currentPort();
        await openRemovalHold(context, side);
        expect(holdMarks(context.app).has(HANDLE_CONNECTION)).toBe(true);

        const before = port.posted.length;
        const reset = context.app.resetTrust();
        await flush();
        const disconnect = await nextDisconnectFor(port, HANDLE_CONNECTION);
        await reset;
        await flush();

        // The reset completed and released the hold exactly once at its snapshot.
        expect(context.app.trustStatus).toBe('ok');
        expect(await context.trust.repository.peers()).toEqual([]);
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(1);

        await port.emit(
            disconnectedEvent({
                request_id: disconnect.request_id as string,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await flush();
        context.clock.advance(1_000);
        await flush();

        expect(postsOfType(port, before, 'start_scan')).toEqual([]);
        expect(postsOfType(port, before, 'connect')).toEqual([]);
        expect(holdMarks(context.app).has(HANDLE_CONNECTION)).toBe(false);
    });

    it('keeps a hold created after the reset snapshot and skips its recovery', async () => {
        const context = await startReady(await setup());
        const side = await connectPhone(context);
        const port = context.currentPort();
        const repository = context.trust.repository;

        const gate = deferred();
        const entered = deferred();
        const deletePeer = repository.revoke.bind(repository);
        let calls = 0;
        const revoke = vi.spyOn(repository, 'revoke').mockImplementation(async (peerId) => {
            calls += 1;
            if (calls === 1) {
                // Only the handler's delete is suspended; the later sweep must proceed.
                entered.resolve();
                await gate.promise;
            }
            return deletePeer(peerId);
        });

        await emitRecord(
            port,
            HANDLE_CONNECTION,
            await side.applicationFrame(RecordType.REMOVAL_REQUEST, 2n),
        );
        await entered.promise;

        // The reset starts while the removal step is still in flight, so its closeAll snapshot
        // runs before this step opens its hold.
        const before = port.posted.length;
        const reset = context.app.resetTrust();
        await flush();
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(0);

        gate.resolve();
        const reply = await nextSendFor(port, HANDLE_CONNECTION);
        await ackSend(port, reply);
        await reset;
        await flush();

        // The hold was created after the snapshot: the reset released nothing and the handler's
        // delete plus its later sweep both ran against the repository.
        expect(revoke).toHaveBeenCalledTimes(2);
        expect(await repository.peers()).toEqual([]);
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(0);
        expect(holdMarks(context.app).has(HANDLE_CONNECTION)).toBe(true);

        await port.emit(
            disconnectedEvent({ request_id: undefined, connection_handle: HANDLE_CONNECTION }),
        );
        await flush();
        context.clock.advance(1_000);
        await flush();

        expect(postsOfType(port, before, 'start_scan')).toEqual([]);
        expect(postsOfType(port, before, 'connect')).toEqual([]);
        expect(holdMarks(context.app).has(HANDLE_CONNECTION)).toBe(false);
    });

    it('finishes the held link and every other session on fail-closed', async () => {
        const context = await startReady(await setup({ extraPeers: 1 }));
        const second = context.others[0];
        const side = await connectPhone(context, { peerId: context.peerId });
        await connectPhone(context, {
            phone: second.phone,
            peerId: second.peerId,
            connectionHandle: HANDLE_CONNECTION_2,
            deviceHandle: HANDLE_DEVICE_2,
        });
        const port = context.currentPort();
        await openRemovalHold(context, side);
        expect(holdMarks(context.app).has(HANDLE_CONNECTION)).toBe(true);
        expect(context.app.sessions?.authenticatedSessions()).toHaveLength(1);

        context.app.failClosed();
        // The coordinator defers its teardown by one microtask.
        await Promise.resolve();

        // The held link's snapshot release is exactly one disconnect; the unrelated session is
        // terminated by the same closeAll (a live pairing link shares that path, pinned by
        // revocation-integration.test.ts).
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(1);
        await flush();
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(1);
        expect(disconnects(port, HANDLE_CONNECTION_2)).toHaveLength(1);
        expect(context.app.sessions?.authenticatedSessions()).toEqual([]);
        expect(context.app.trustStatus).toBe('re-pair-required');
    });

    it('clears the hold mark when the port closes', async () => {
        const context = await startReady(await setup());
        const side = await connectPhone(context);
        const port = context.currentPort();
        await openRemovalHold(context, side);
        expect(holdMarks(context.app).has(HANDLE_CONNECTION)).toBe(true);

        const before = port.posted.length;
        await port.disconnect();
        await flush();

        expect(holdMarks(context.app).size).toBe(0);
        expect(disconnects(port, HANDLE_CONNECTION)).toHaveLength(0);
        expect(
            postsOfType(port, before, 'send').filter(
                (message) => message.connection_handle === HANDLE_CONNECTION,
            ),
        ).toEqual([]);
    });

    it('keeps the row of a link that the user disconnects as connected until it is gone', async () => {
        const context = await startReady(await setup());
        await connectPhone(context);
        expect(context.app.phoneFacts()[0]?.sessionFull).toBe(true);

        const disconnect = context.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        const disconnectPosted = await context.currentPort().nextPosted();
        await flush();
        expect(context.controller.snapshot().connections[0]?.status).toBe('disconnecting');
        expect(context.app.phoneFacts()[0]?.sessionFull).toBe(true);

        await context.currentPort().emit(
            disconnectedEvent({
                request_id: disconnectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await disconnect;
        await flush();
        expect(context.app.phoneFacts()[0]?.connectionHandle).toBeNull();
    });

    it('drops the connected reading of a row when the disconnect times out', async () => {
        const context = await startReady(await setup());
        await connectPhone(context);
        const disconnect = context.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        await context.currentPort().nextPosted();
        await flush();

        context.clock.advance(120_000);
        await disconnect;
        await flush();

        expect(context.app.phoneFacts()[0]?.connectionHandle).toBe(HANDLE_CONNECTION);
        expect(context.app.phoneFacts()[0]?.sessionFull).toBe(false);
    });

    it('prunes a mark whose handle already left the tracked connections', async () => {
        const context = await startReady(await setup());
        await connectPhone(context);
        // A user disconnect takes the handle out of `trackedConnections` with no hold to skip.
        const disconnect = context.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        const disconnectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: disconnectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await disconnect;
        await flush();
        expect(context.controller.snapshot().connections).toHaveLength(0);

        // A mark recorded now is late: no tracked connection can consume it.
        holdMarks(context.app).add(HANDLE_CONNECTION);

        // Any later connector change prunes it instead of leaving it until a port close.
        const search = context.app.handleAction({ type: 'search' });
        const posted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: posted.request_id as string }));
        await search;
        await flush();

        expect(holdMarks(context.app).size).toBe(0);
    });
});

describe('connector app automatic recovery regressions', () => {
    it('recovers a lost phone while an unrelated operation failure is displayed', async () => {
        const context = await setup();
        context.activePeers.mockResolvedValue([
            { peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' },
        ]);
        await startReady(context);

        const search = context.app.handleAction({ type: 'search' });
        const searchPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: searchPosted.request_id as string }));
        await search;
        await context.currentPort().emit(deviceFoundEvent());
        foundEarlier(context, HANDLE_DEVICE);
        const connect = context.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
        });
        const connectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            connectedEvent({
                request_id: connectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await connectSession(context, { phone: context.phone });
        await connect;
        await flush();

        const stop = context.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        const stopPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stopPosted.request_id as string }));
        await stop;
        await flush();

        // An unrelated retryable operation failure leaves the host and the
        // phone A link valid but puts the UI in a failed phase.
        const failed = context.app.handleAction({ type: 'search' });
        const failedPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: failedPosted.request_id,
                code: 'cap_exceeded',
                recoverability: 'retryable',
                stage: 'scan_start',
            }),
        );
        await failed;
        await flush();
        expect(context.view.last.phase).toBe('failed');
        expect(context.controller.isOpen()).toBe(true);
        expect(context.controller.snapshot().connections).toHaveLength(1);

        // A now disappears while that error banner is still displayed.
        const beforeLoss = context.currentPort().posted.length;
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: undefined,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await flush();
        expect(context.controller.snapshot().connections).toHaveLength(0);

        context.clock.advance(1_000);
        await flush();
        const afterLoss = context.currentPort().posted.slice(beforeLoss);
        expect(afterLoss).toEqual([
            expect.objectContaining({ type: 'connect', platform_hint: 'winrt:phone-a' }),
        ]);
        expect(context.controller.isOpen()).toBe(true);
    });

    it('recovers the correct associated phone after a failed operation with two live links', async () => {
        const context = await setup({ automatic: true });
        context.activePeers.mockResolvedValue([
            { peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' },
        ]);
        await startReady(context);

        // Establish A as a remembered phone, so its peer target is recorded, then B through an
        // ordinary search connection.
        await establishRemembered(context);

        const search = context.app.handleAction({ type: 'search' });
        const searchPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: searchPosted.request_id as string }));
        await search;
        await context.currentPort().emit(deviceFoundEvent());
        foundEarlier(context, HANDLE_DEVICE);
        const connectB = context.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
        });
        const connectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            connectedEvent({
                request_id: connectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await connectSession(context, {
            phone: context.phone,
            connectionHandle: HANDLE_CONNECTION_2,
        });
        await connectB;
        await flush();

        const stop = context.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        const stopPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stopPosted.request_id as string }));
        await stop;
        await flush();

        const failed = context.app.handleAction({ type: 'search' });
        const failedPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: failedPosted.request_id,
                code: 'cap_exceeded',
                recoverability: 'retryable',
                stage: 'scan_start',
            }),
        );
        await failed;
        await flush();
        expect(context.view.last.phase).toBe('failed');
        expect(context.controller.snapshot().connections).toHaveLength(2);

        const beforeLoss = context.currentPort().posted.length;
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: undefined,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await flush();
        expect(context.controller.snapshot().connections.map((row) => row.handle)).toEqual([
            HANDLE_CONNECTION_2,
        ]);

        context.clock.advance(1_000);
        await flush();
        const afterLoss = context.currentPort().posted.slice(beforeLoss);
        // A's associated hint is retried; B is neither replayed nor reused.
        expect(
            afterLoss.some(
                (message) =>
                    (message as { type?: string }).type === 'connect' &&
                    (message as { platform_hint?: string }).platform_hint === 'winrt:phone-a',
            ),
        ).toBe(true);
        expect(
            afterLoss.some(
                (message) =>
                    (message as { type?: string }).type === 'connect' &&
                    (message as { device_handle?: string }).device_handle === HANDLE_DEVICE,
            ),
        ).toBe(false);
        expect(context.controller.isOpen()).toBe(true);
    });

    it('treats failed BLE recovery as failure and exhausts three host attempts', async () => {
        const context = await startReady(await setup());
        await context.currentPort().disconnect();
        await flush();

        // Attempt 1 opens a replacement host but loses it before ready.
        context.clock.advance(1_000);
        await flush();
        expect(context.ports).toHaveLength(2);
        await context.currentPort().nextPosted();
        await context.currentPort().disconnect();
        await flush();
        expect(context.view.last.reconnectStatusText).toContain('attempt 2');

        // Attempt 2 must be reached (failed recovery is not success).
        context.clock.advance(2_000);
        await flush();
        expect(context.ports).toHaveLength(3);
        await context.currentPort().nextPosted();
        await context.currentPort().disconnect();
        await flush();

        // Attempt 3 must be reached, then the auto cycle is exhausted.
        context.clock.advance(4_000);
        await flush();
        expect(context.ports).toHaveLength(4);
        await context.currentPort().nextPosted();
        await context.currentPort().disconnect();
        await flush();
        expect(context.clock.pendingTimers).toBe(0);
        expect(context.view.last.reconnectStatusText).toContain('stopped after 3');

        // Repeated loss after exhaustion does not silently renew the budget.
        context.clock.advance(60_000);
        await flush();
        expect(context.ports).toHaveLength(4);
    });

    it('resets the host allowance only after proof of the new host', async () => {
        const context = await startReady(await setup());
        await replaceHost(context);

        expect(postedTypes(context)).toEqual(['hello']);
        expect(context.view.last.reconnectStatusText).toBeNull();
        // The only remaining timer is the proof by an open port.
        expect(context.clock.pendingTimers).toBe(1);
        context.clock.advance(60_000);
        await replaceHost(context);
        expect(context.ports).toHaveLength(3);
    });

    it('never reconnects an intentionally disconnected peer when a different link is lost', async () => {
        const context = await setup({ extraPeers: 1, automatic: true });
        const phoneB = context.others[0];
        if (phoneB === undefined) throw new Error('missing second phone');
        context.activePeers.mockResolvedValue([
            { peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' },
        ]);
        // B has no saved address: held back, it starts no search of its own at the start.
        (
            context.app as unknown as { phoneStates: { heldBack: Set<string> } }
        ).phoneStates.heldBack.add(phoneB.peerId);
        await startReady(context);

        await establishRemembered(context);

        // The user explicitly disconnects A. That intent must survive.
        const disconnectA = context.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        const disconnectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: disconnectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await disconnectA;
        await flush();

        // Connect a different phone B through search, then lose B.
        const search = context.app.handleAction({ type: 'search' });
        const searchPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: searchPosted.request_id as string }));
        await search;
        await context.currentPort().emit(deviceFoundEvent());
        foundEarlier(context, HANDLE_DEVICE);
        const connectB = context.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
            peerId: phoneB.peerId,
        });
        const connectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            connectedEvent({
                request_id: connectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await connectSession(context, {
            phone: phoneB.phone,
            connectionHandle: HANDLE_CONNECTION_2,
        });
        await connectB;
        await flush();

        const stop = context.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        const stopPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stopPosted.request_id as string }));
        await stop;
        await flush();

        const beforeLoss = context.currentPort().posted.length;
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: undefined,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await flush();
        context.clock.advance(1_000);
        await flush();

        const afterLoss = context.currentPort().posted.slice(beforeLoss);
        expect(
            afterLoss.some(
                (message) =>
                    (message as { type?: string }).type === 'connect' &&
                    (message as { platform_hint?: string }).platform_hint === 'winrt:phone-a',
            ),
        ).toBe(false);
        // B has no saved address: the search for it starts at once, and A stays untouched.
        expect(afterLoss).toEqual([expect.objectContaining({ type: 'start_scan' })]);
    });

    it('connects and scans nothing after a host restart that follows an explicit user disconnect', async () => {
        const context = await setup({ automatic: true });
        context.activePeers.mockResolvedValue([
            { peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' },
        ]);
        await startReady(context);

        const search = context.app.handleAction({ type: 'search' });
        const searchPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: searchPosted.request_id as string }));
        await search;
        await context.currentPort().emit(deviceFoundEvent());
        foundEarlier(context, HANDLE_DEVICE);
        const connect = context.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
        });
        const connectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            connectedEvent({
                request_id: connectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await connectSession(context, {
            phone: context.phone,
            connectionHandle: HANDLE_CONNECTION_2,
        });
        await connect;
        await flush();

        const disconnect = context.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION_2,
        });
        const disconnectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: disconnectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await disconnect;
        await flush();

        await replaceHost(context);
        await settleRemembered(context);

        expect(postedTypes(context)).toEqual(['hello']);
    });

    it('invalidates a deferred link-recovery trust read when the port is replaced', async () => {
        const context = await startReady(await setup({ automatic: true }));

        // Establish B through search.
        const search = context.app.handleAction({ type: 'search' });
        const searchPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: searchPosted.request_id as string }));
        await search;
        await context.currentPort().emit(deviceFoundEvent());
        foundEarlier(context, HANDLE_DEVICE);
        const connect = context.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
        });
        const connectPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            connectedEvent({
                request_id: connectPosted.request_id as string,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await connectSession(context, {
            phone: context.phone,
            connectionHandle: HANDLE_CONNECTION_2,
        });
        await connect;
        await flush();

        let resolveOldRead:
            | ((peers: { peerId: string; label: string; hint: string }[]) => void)
            | undefined;
        const oldRead = new Promise<{ peerId: string; label: string; hint: string }[]>(
            (resolve) => {
                resolveOldRead = resolve;
            },
        );
        context.activePeers.mockImplementationOnce(async () => oldRead);
        context.activePeers.mockResolvedValue([]);

        // B loss starts a deferred link-recovery read for the old port.
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: undefined,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await flush();
        expect(resolveOldRead).toBeDefined();

        // The port dies and a replacement host is negotiated while the old
        // link read is still pending.
        await replaceHost(context);
        await settleRemembered(context);
        expect(context.ports).toHaveLength(2);

        resolveOldRead?.([{ peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' }]);
        await flush();
        context.clock.advance(60_000);
        await flush();

        expect(postedTypes(context)).toEqual(['hello']);
    });

    it('retries a failed hint connect recovery and resets only on connected', async () => {
        const context = await setup({ automatic: true });
        context.activePeers.mockResolvedValue([
            { peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' },
        ]);
        await startReady(context);

        await replaceHost(context);
        await settleRemembered(context);

        const first = await context.currentPort().nextPosted();
        expect(first).toMatchObject({ type: 'connect', platform_hint: 'winrt:phone-a' });
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: first.request_id as string,
                code: 'connect_failed',
                recoverability: 'retryable',
                stage: 'phone_unavailable',
            }),
        );
        await flush();
        // The phone's cycle is on its row; the page line is about the bridge only.
        expect(context.view.last.reconnectStatusText).toBeNull();
        expect(context.app.phoneFacts()[0]?.reconnecting).toBe(true);

        context.clock.advance(2_000);
        await flush();
        const second = await context.currentPort().nextPosted();
        expect(second).toMatchObject({ type: 'connect', platform_hint: 'winrt:phone-a' });
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: second.request_id as string,
                code: 'connect_failed',
                recoverability: 'retryable',
                stage: 'phone_unavailable',
            }),
        );
        await flush();
        expect(context.app.phoneFacts()[0]?.failure?.inARow).toBe(2);

        context.clock.advance(4_000);
        await flush();
        const third = await context.currentPort().nextPosted();
        expect(third).toMatchObject({ type: 'connect', platform_hint: 'winrt:phone-a' });
        await context.currentPort().emit(
            connectedEvent({
                request_id: third.request_id as string,
                connection_handle: HANDLE_CONNECTION,
                platform_hint: 'winrt:phone-a',
            }),
        );
        await connectSession(context, { phone: context.phone });
        await flush();
        expect(context.view.last.reconnectStatusText).toBeNull();
        expect(context.view.last.connections).toHaveLength(1);
        expect(context.app.phoneFacts()[0]).toMatchObject({ reconnecting: false, failure: null });
    });

    it('keeps the host count through a restart that proves nothing and scans for nothing', async () => {
        const context = await startReady(await setup());
        await replaceHost(context);
        expect(postedTypes(context)).toEqual(['hello']);
        expect(context.view.last.reconnectStatusText).toBeNull();

        await context.currentPort().disconnect();
        await flush();
        expect(context.view.last.reconnectStatusText).toContain('attempt 2');
        context.clock.advance(1_999);
        await flush();
        expect(context.ports).toHaveLength(2);
        context.clock.advance(1);
        await flush();
        expect(context.ports).toHaveLength(3);
    });

    it('discards an obsolete peer cycle across port replacement so later loss recovers', async () => {
        const context = await setup({ automatic: true });
        context.activePeers.mockResolvedValue([
            { peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' },
        ]);
        await startReady(context);

        await establishRemembered(context);

        // A loss schedules peer:A but the port dies before its timer fires.
        await context
            .currentPort()
            .emit(
                disconnectedEvent({ request_id: undefined, connection_handle: HANDLE_CONNECTION }),
            );
        await flush();
        await context.currentPort().disconnect();
        await flush();

        // A connects again on the replacement port.
        context.clock.advance(1_000);
        await flush();
        const replacementHello = await context.currentPort().nextPosted();
        await context.currentPort().emit(readyEvent({ request_id: replacementHello.request_id }));
        await flush();
        await settleRemembered(context);
        const replacementConnect = await context.currentPort().nextPosted();
        expect(replacementConnect).toMatchObject({
            type: 'connect',
            platform_hint: 'winrt:phone-a',
        });
        await context.currentPort().emit(
            connectedEvent({
                request_id: replacementConnect.request_id as string,
                connection_handle: HANDLE_CONNECTION_2,
                platform_hint: 'winrt:phone-a',
            }),
        );
        await connectSession(context, {
            phone: context.phone,
            connectionHandle: HANDLE_CONNECTION_2,
        });
        await flush();

        // A later A loss must get a fresh cycle, not be blocked by the
        // obsolete pre-replacement peer cycle.
        await context.currentPort().emit(
            disconnectedEvent({
                request_id: undefined,
                connection_handle: HANDLE_CONNECTION_2,
            }),
        );
        await flush();
        const beforeLoss = context.currentPort().posted.length;
        context.clock.advance(1_000);
        await flush();
        const afterLoss = context.currentPort().posted.slice(beforeLoss);
        expect(
            afterLoss.some(
                (message) =>
                    (message as { type?: string }).type === 'connect' &&
                    (message as { platform_hint?: string }).platform_hint === 'winrt:phone-a',
            ),
        ).toBe(true);
    });

    it('restores ready phase and usable controls after a successful manual retry', async () => {
        const context = await startReady(await setup());

        const failed = context.app.handleAction({ type: 'search' });
        const failedPosted = await context.currentPort().nextPosted();
        await context.currentPort().emit(
            wireErrorEvent({
                request_id: failedPosted.request_id,
                code: 'scan_failed',
                recoverability: 'retryable',
                stage: 'phone_unavailable',
            }),
        );
        await failed;
        await flush();
        expect(context.view.last.phase).toBe('failed');
        expect(context.view.last.controls.search.enabled).toBe(true);

        const retry = context.app.handleAction({ type: 'search' });
        const retryPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStartedEvent({ request_id: retryPosted.request_id as string }));
        await retry;
        await flush();
        expect(context.view.last.phase).toBe('ready');
        expect(context.view.last.controls.stopScan.enabled).toBe(true);

        const stop = context.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        const stopPosted = await context.currentPort().nextPosted();
        await context
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stopPosted.request_id as string }));
        await stop;
        await flush();
        expect(context.view.last.phase).toBe('ready');
        expect(context.view.last.controls.search.enabled).toBe(true);

        // The next real action is still usable, not rejected by stale failure.
        const next = context.app.handleAction({ type: 'search' });
        const nextPosted = await context.currentPort().nextPosted();
        expect(nextPosted).toMatchObject({ type: 'start_scan' });
        await context.currentPort().emit(
            scanStartedEvent({
                request_id: nextPosted.request_id as string,
                scan_handle: HANDLE_SCAN_2,
            }),
        );
        await next;
        await flush();
        expect(context.view.last.controls.stopScan.enabled).toBe(true);
    });

    it('rechecks liveness after the installation identity read before a recovery connect', async () => {
        const context = await setup({ automatic: true });
        context.activePeers.mockResolvedValue([
            { peerId: context.peerId, label: 'Phone A', hint: 'winrt:phone-a' },
        ]);
        const originalIdentity = context.trust.repository.identity.bind(context.trust.repository);
        const gate = deferred();
        context.trust.repository.identity = async () => {
            await gate.promise;
            return originalIdentity();
        };
        await startReady(context);

        // The host restarts and the remembered connect starts on the replacement port.
        await replaceHost(context);
        await settleRemembered(context);
        expect(
            context
                .currentPort()
                .posted.some((message) => (message as { type?: string }).type === 'connect'),
        ).toBe(false);

        // The port is replaced while the attempt is paused in the identity read.
        await context.currentPort().disconnect();
        await flush();
        gate.resolve();
        await flush();

        // The stale attempt must observe liveness before any transport connect.
        expect(
            context
                .currentPort()
                .posted.some((message) => (message as { type?: string }).type === 'connect'),
        ).toBe(false);
        expect(context.ports).toHaveLength(2);
    });
});
