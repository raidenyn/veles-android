import { describe, expect, it } from 'vitest';

import type { LinkReleases } from '../../src/connector/link-releases';
import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import { decodeFrame } from '../../src/session/frames';
import { preauthReject } from '../../src/pairing/frames';
import { RecordType } from '../../src/session/wire';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_SCAN,
    connectedEvent,
    deviceFoundEvent,
    disconnectedEvent,
    readyEvent,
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
import { impostor, savedHint, scanStarted } from './search-harness';
import { TestPhone } from '../session/client-harness';

const HINT_A = 'winrt:phone-a';
const HINT_B = 'winrt:phone-b';

interface Posted {
    type: string;
    request_id: string;
    platform_hint?: string;
}

async function tick(fixture: AppFixture, ms = 0): Promise<void> {
    fixture.clock.advance(ms);
    await flush();
}

/** The first timer only schedules the second: two rounds post the connects. */
async function settle(fixture: AppFixture): Promise<void> {
    await tick(fixture);
    await tick(fixture, RELEASE_DELAY_MS);
}

async function opened(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await createAppFixture({
        automatic: true,
        hint: HINT_A,
        extraPhones: 1,
        extraHints: [HINT_B],
        ...options,
    });
    await startApp(fixture);
    await settle(fixture);
    return fixture;
}

function posted(fixture: AppFixture, type: string): Posted[] {
    return (fixture.currentPort().posted as Posted[]).filter((message) => message.type === type);
}

async function nextConnect(fixture: AppFixture): Promise<Posted> {
    const message = (await fixture.currentPort().nextPosted()) as unknown as Posted;
    expect(message.type).toBe('connect');
    return message;
}

async function refuse(
    fixture: AppFixture,
    request: Posted,
    stage: string,
    code = 'connect_failed',
    recoverability = 'retryable',
): Promise<void> {
    await fixture
        .currentPort()
        .emit(wireErrorEvent({ request_id: request.request_id, code, recoverability, stage }));
    await flush();
}

/** The link, the handshake and the phone's empty answer to the first pull. */
async function accept(
    fixture: AppFixture,
    request: Posted,
    phone: TestPhone,
    handle = HANDLE_CONNECTION,
): Promise<PhoneSide> {
    await fixture.currentPort().emit(
        connectedEvent({
            request_id: request.request_id,
            connection_handle: handle,
            platform_hint: request.platform_hint,
        }),
    );
    const side = await answerHandshake(fixture, { phone, connectionHandle: handle });
    await answerPull(fixture, side, { connectionHandle: handle });
    return side;
}

async function bothConnected(fixture: AppFixture): Promise<void> {
    const a = await nextConnect(fixture);
    const b = await nextConnect(fixture);
    await accept(fixture, a, fixture.phone);
    await accept(fixture, b, fixture.extra[0].phone, HANDLE_CONNECTION_2);
}

async function lose(fixture: AppFixture, handle = HANDLE_CONNECTION): Promise<void> {
    await fixture
        .currentPort()
        .emit(disconnectedEvent({ request_id: undefined, connection_handle: handle }));
    await flush();
}

async function die(fixture: AppFixture): Promise<void> {
    await fixture.currentPort().disconnect();
    await flush();
}

/** Waits for the reconnect delay, answers the hello and lets the connects start. */
async function revive(fixture: AppFixture, delay: number): Promise<void> {
    await tick(fixture, delay);
    const hello = await fixture.currentPort().nextPosted();
    expect(hello.type).toBe('hello');
    await fixture.currentPort().emit(readyEvent({ request_id: hello.request_id as string }));
    await flush();
    await settle(fixture);
}

function facts(fixture: AppFixture, peerId = fixture.peerId) {
    const found = fixture.app.phoneFacts().find((each) => each.peerId === peerId);
    if (found === undefined) throw new Error('no facts for this phone');
    return found;
}

describe('remembered phones', () => {
    it('waits for the links of the page before it to go down', async () => {
        const fixture = await createAppFixture({ automatic: true, hint: HINT_A });
        await startApp(fixture);
        await tick(fixture);
        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(posted(fixture, 'connect')).toHaveLength(0);
        await tick(fixture, 1);
        await tick(fixture);
        expect(posted(fixture, 'connect')).toHaveLength(1);
    });

    it('makes a Connect during that wait wait as well', async () => {
        const fixture = await createAppFixture({ automatic: true, hint: HINT_A });
        await startApp(fixture);
        await tick(fixture);
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(posted(fixture, 'connect')).toHaveLength(0);

        await tick(fixture, 1);

        expect(posted(fixture, 'connect')).toHaveLength(1);
    });

    // The first connect of a new macOS host can fail at once: the cycle's retry connects.
    it('keeps the retries for a Connect during that wait', async () => {
        const fixture = await createAppFixture({ automatic: true, hint: HINT_A });
        await startApp(fixture);
        await tick(fixture);
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
        await tick(fixture, RELEASE_DELAY_MS);
        await tick(fixture);
        await refuse(fixture, await nextConnect(fixture), 'device_lookup');
        await tick(fixture, 2_000);

        expect(posted(fixture, 'connect').map((each) => each.platform_hint)).toEqual([
            HINT_A,
            HINT_A,
        ]);
        expect(posted(fixture, 'start_scan')).toEqual([]);
    });

    it('connects at once for a Connect after that wait', async () => {
        const fixture = await opened({ extraPhones: 0 });
        await refuse(fixture, await nextConnect(fixture), 'resource_in_use');
        const before = posted(fixture, 'connect').length;

        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();

        expect(posted(fixture, 'connect')).toHaveLength(before + 1);
    });

    it('connects every remembered phone without an action', async () => {
        const fixture = await opened();

        expect(posted(fixture, 'connect').map((each) => each.platform_hint)).toEqual([
            HINT_A,
            HINT_B,
        ]);
        await bothConnected(fixture);

        expect(facts(fixture)).toMatchObject({
            connectionHandle: HANDLE_CONNECTION,
            sessionFull: true,
            connecting: false,
            failure: null,
            record: 'active',
            label: 'Pixel test phone',
        });
        expect(facts(fixture).fingerprint).toMatch(/^[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}$/);
        expect(facts(fixture, fixture.extra[0].peerId).connectionHandle).toBe(HANDLE_CONNECTION_2);
    });

    it('connects a phone whose activation is not mirrored', async () => {
        const fixture = await opened({ state: 'active_activation_pending', extraPhones: 0 });

        expect(posted(fixture, 'connect').map((each) => each.platform_hint)).toEqual([HINT_A]);
    });

    it('posts no connect for a pending record', async () => {
        const fixture = await opened({ state: 'pending', extraPhones: 0 });

        expect(posted(fixture, 'connect')).toEqual([]);
    });

    it('stops after three attempts and leaves the other phone alone', async () => {
        const fixture = await opened();
        const a = await nextConnect(fixture);
        const b = await nextConnect(fixture);
        await refuse(fixture, a, 'unreachable');
        await accept(fixture, b, fixture.extra[0].phone, HANDLE_CONNECTION_2);

        await tick(fixture, 1_999);
        expect(posted(fixture, 'connect')).toHaveLength(2);
        await tick(fixture, 1);
        await refuse(fixture, await nextConnect(fixture), 'unreachable');
        await tick(fixture, 4_000);
        await refuse(fixture, await nextConnect(fixture), 'unreachable');
        await tick(fixture, 60_000);

        expect(posted(fixture, 'connect')).toHaveLength(4);
        expect(facts(fixture, fixture.extra[0].peerId).connectionHandle).toBe(HANDLE_CONNECTION_2);
        expect(facts(fixture).failure?.inARow).toBe(3);
        expect(fixture.view.last.reconnectStatusText).toBeNull();
    });

    it.each([
        ['unreachable', 'retryable'],
        ['device_lookup', 'fatal'],
    ])('keeps a %s failure on the phone', async (stage, recoverability) => {
        const fixture = await opened({ extraPhones: 0 });
        await refuse(fixture, await nextConnect(fixture), stage, 'connect_failed', recoverability);

        expect(fixture.view.last.phase).toBe('ready');
        expect(fixture.view.last.error).toBeNull();
        expect(facts(fixture).failure).toMatchObject({ scope: 'address', inARow: 1 });
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('shows Bluetooth off for the page until a connect works', async () => {
        const fixture = await opened();
        const a = await nextConnect(fixture);
        const b = await nextConnect(fixture);
        await refuse(fixture, a, 'radio_off');

        expect(fixture.view.last.error).toMatchObject({ code: 'connect_failed' });
        expect(facts(fixture).failure).toBeNull();
        await accept(fixture, b, fixture.extra[0].phone, HANDLE_CONNECTION_2);

        expect(fixture.view.last.error).toBeNull();
        expect(fixture.view.last.phase).toBe('ready');
    });

    it('keeps a timed-out automatic connect on its row and goes on', async () => {
        const fixture = await opened();
        const a = await nextConnect(fixture);
        const b = await nextConnect(fixture);
        await accept(fixture, a, fixture.phone);
        await refuse(fixture, b, 'connections', 'timeout');
        const second = fixture.extra[0].peerId;

        expect(facts(fixture, second).failure).toMatchObject({ scope: 'phone' });
        expect(fixture.view.last.error).toBeNull();
        expect(fixture.view.last.phase).toBe('ready');
        const first = fixture.view.last.phones.find((row) => row.peerId === fixture.peerId);
        expect(first?.disconnect.enabled).toBe(true);
        expect(first?.refresh.enabled).toBe(true);
        await tick(fixture, 2_000);
        expect(posted(fixture, 'connect')).toHaveLength(3);
    });

    it('keeps a link that Windows refused on its phone', async () => {
        const fixture = await opened();
        const a = await nextConnect(fixture);
        const b = await nextConnect(fixture);
        await accept(fixture, a, fixture.phone);
        await refuse(fixture, b, 'access_denied', 'connect_failed', 'fatal');
        const second = fixture.extra[0].peerId;

        expect(fixture.view.last.phase).toBe('ready');
        expect(fixture.view.last.error).toBeNull();
        expect(facts(fixture, second).failure).toMatchObject({ scope: 'phone' });
        const [first, refused] = [fixture.peerId, second].map((peerId) =>
            fixture.view.last.phones.find((row) => row.peerId === peerId),
        );
        expect(refused?.note).toContain('Could not connect to');
        expect(refused?.connect.enabled).toBe(true);
        expect(first?.disconnect.enabled).toBe(true);
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('shows a bridge failure for the page', async () => {
        const fixture = await opened({ extraPhones: 0 });
        await refuse(fixture, await nextConnect(fixture), 'connect', 'internal');

        expect(fixture.view.last.error).toMatchObject({ code: 'internal' });
        expect(fixture.view.last.phase).toBe('failed');
        expect(facts(fixture).failure).toBeNull();
    });

    it('forgets the failures of a phone that connects', async () => {
        const fixture = await opened({ extraPhones: 0 });
        await refuse(fixture, await nextConnect(fixture), 'unreachable');
        await tick(fixture, 2_000);
        await refuse(fixture, await nextConnect(fixture), 'unreachable');
        await tick(fixture, 4_000);
        await accept(fixture, await nextConnect(fixture), fixture.phone);
        expect(facts(fixture).failure).toBeNull();

        await lose(fixture);
        await tick(fixture, 999);
        expect(posted(fixture, 'connect')).toHaveLength(3);
        await tick(fixture, 1);
        expect(posted(fixture, 'connect')).toHaveLength(4);
    });

    it('reconnects a lost phone and leaves the other as it was', async () => {
        const fixture = await opened();
        await bothConnected(fixture);
        const other = facts(fixture, fixture.extra[0].peerId);

        await lose(fixture);
        expect(facts(fixture).reconnecting).toBe(true);
        await tick(fixture, 1_000);

        expect(posted(fixture, 'connect').at(-1)?.platform_hint).toBe(HINT_A);
        expect(posted(fixture, 'connect')).toHaveLength(3);
        expect(facts(fixture, fixture.extra[0].peerId)).toEqual(other);
    });

    it('retries after a host restart a phone whose Connect failed after a Disconnect', async () => {
        const fixture = await opened();
        await bothConnected(fixture);
        const disconnect = fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        await flush();
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await disconnect;

        foundEarlier(fixture, HANDLE_DEVICE);
        const connect = fixture.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
            peerId: fixture.peerId,
        });
        const request = await nextConnect(fixture);
        await refuse(fixture, request, 'resource_in_use');
        void connect;
        await die(fixture);
        await revive(fixture, 1_000);

        expect(posted(fixture, 'connect').map((each) => each.platform_hint)).toContain(HINT_A);
    });

    it('holds back a phone the user disconnected until the user connects it', async () => {
        const fixture = await opened();
        await bothConnected(fixture);
        const disconnect = fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        await flush();
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await disconnect;
        await die(fixture);
        await revive(fixture, 1_000);
        expect(posted(fixture, 'connect').map((each) => each.platform_hint)).toEqual([HINT_B]);

        foundEarlier(fixture, HANDLE_DEVICE);
        const connect = fixture.app.handleAction({
            type: 'connect',
            deviceHandle: HANDLE_DEVICE,
            peerId: fixture.peerId,
        });
        await nextConnect(fixture);
        const request = await nextConnect(fixture);
        await accept(fixture, request, fixture.phone);
        await connect;
        await lose(fixture);
        await tick(fixture, 1_000);

        expect(posted(fixture, 'connect').at(-1)?.platform_hint).toBe(HINT_A);
    });

    it('holds back a phone whose pull failed', async () => {
        const fixture = await opened({ extraPhones: 0 });
        const request = await nextConnect(fixture);
        await fixture.currentPort().emit(
            connectedEvent({
                request_id: request.request_id,
                connection_handle: HANDLE_CONNECTION,
                platform_hint: HINT_A,
            }),
        );
        const side = await answerHandshake(fixture, { phone: fixture.phone });
        await answerPull(fixture, side, {
            type: RecordType.APP_ERROR,
            body: Uint8Array.of(1, 0, 0),
        });
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await flush();

        expect(facts(fixture).failure).toMatchObject({
            scope: 'phone',
            failure: { code: 'pull_failed' },
        });
        expect(fixture.view.last.error).toBeNull();
        await die(fixture);
        await revive(fixture, 1_000);
        expect(posted(fixture, 'connect')).toEqual([]);
    });

    it('bounds a host that dies during every connect', async () => {
        const fixture = await opened({ extraPhones: 0 });
        await nextConnect(fixture);
        await die(fixture);
        for (const delay of [1_000, 2_000, 4_000]) {
            await revive(fixture, delay);
            await nextConnect(fixture);
            await die(fixture);
        }
        await tick(fixture, 60_000);

        expect(fixture.ports).toHaveLength(4);
        expect(fixture.view.last.reconnectStatusText).toBe(
            'Reconnect stopped after 3 of 3 attempts.',
        );
        expect(fixture.view.last.controls.reconnect.enabled).toBe(true);
    });

    it('says nothing about a host cycle that waits for proof', async () => {
        const fixture = await opened({ extraPhones: 0, hint: undefined, state: 'pending' });
        await die(fixture);
        await revive(fixture, 1_000);

        expect(fixture.view.last.reconnectStatusText).toBeNull();
    });

    async function revived(): Promise<AppFixture> {
        const fixture = await opened({ extraPhones: 0, hint: undefined, state: 'pending' });
        await die(fixture);
        await revive(fixture, 1_000);
        return fixture;
    }

    /** True when the next loss starts again with the delay of the first attempt. */
    async function startsAfresh(fixture: AppFixture): Promise<boolean> {
        await die(fixture);
        const ports = fixture.ports.length;
        await tick(fixture, 1_000);
        return fixture.ports.length === ports + 1;
    }

    it('keeps the count of a host that proved nothing', async () => {
        expect(await startsAfresh(await revived())).toBe(false);
    });

    it('renews the allowance when a phone authenticates', async () => {
        const fixture = await opened({ extraPhones: 0 });
        await die(fixture);
        await revive(fixture, 1_000);
        await accept(fixture, await nextConnect(fixture), fixture.phone);

        expect(await startsAfresh(fixture)).toBe(true);
    });

    it('renews the allowance when a search of the user starts', async () => {
        const fixture = await revived();
        const search = fixture.app.handleAction({ type: 'search' });
        await flush();
        const request = posted(fixture, 'start_scan')[0];
        await fixture
            .currentPort()
            .emit(scanStartedEvent({ request_id: request.request_id, scan_handle: HANDLE_SCAN }));
        await search;

        expect(await startsAfresh(fixture)).toBe(true);
    });

    it.each([
        [59_999, false],
        [60_000, true],
    ])('renews the allowance after %i ms of an open port: %s', async (ms, renewed) => {
        const fixture = await revived();
        // Settling the revived host took the release delay of the time it was open.
        await tick(fixture, ms - RELEASE_DELAY_MS);

        expect(await startsAfresh(fixture)).toBe(renewed);
    });

    it('drops the old wait for an occupied link with its port', async () => {
        const fixture = await opened({ extraPhones: 0 });
        await refuse(fixture, await nextConnect(fixture), 'already_connected', 'busy');
        await die(fixture);
        await revive(fixture, 1_000);
        expect(posted(fixture, 'connect')).toHaveLength(1);

        await tick(fixture, 5_000);

        expect(posted(fixture, 'connect')).toHaveLength(1);
    });

    it('does not use a link that answers for a replaced port', async () => {
        const fixture = await opened({ extraPhones: 0 });
        const old = await nextConnect(fixture);
        const oldPort = fixture.currentPort();
        await die(fixture);
        await revive(fixture, 1_000);
        await oldPort.emit(
            connectedEvent({ request_id: old.request_id, connection_handle: HANDLE_CONNECTION }),
        );
        await flush();

        expect(facts(fixture).connectionHandle).toBeNull();
        expect(posted(fixture, 'send')).toEqual([]);
    });

    it('does not schedule a search for a link lost while its connect runs', async () => {
        const fixture = await opened({ extraPhones: 0 });
        const request = await nextConnect(fixture);
        await fixture.currentPort().emit(
            connectedEvent({
                request_id: request.request_id,
                connection_handle: HANDLE_CONNECTION,
                platform_hint: HINT_A,
            }),
        );
        await flush();
        await lose(fixture);
        await tick(fixture, 1_000);

        expect(posted(fixture, 'start_scan')).toEqual([]);
    });

    it('lists a found device for a connect of the user', async () => {
        const fixture = await opened({ extraPhones: 0, hint: undefined, state: 'pending' });
        const search = fixture.app.handleAction({ type: 'search' });
        await flush();
        const request = posted(fixture, 'start_scan')[0];
        await fixture.currentPort().emit(scanStartedEvent({ request_id: request.request_id }));
        await search;
        await fixture.currentPort().emit(deviceFoundEvent());

        expect(fixture.view.last.devices).toHaveLength(1);
    });
});

describe('a disconnect that fails', () => {
    const NOTE = 'Pixel test phone did not confirm the disconnect. Disconnect it again.';

    async function connectedPair(): Promise<AppFixture> {
        const fixture = await opened();
        await bothConnected(fixture);
        return fixture;
    }

    async function disconnect(fixture: AppFixture): Promise<Posted> {
        void fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        await flush();
        const request = posted(fixture, 'disconnect').at(-1);
        if (request === undefined) throw new Error('no disconnect was posted');
        return request;
    }

    async function unanswered(fixture: AppFixture): Promise<Posted> {
        const request = await disconnect(fixture);
        await tick(fixture, 30_000);
        return request;
    }

    function row(fixture: AppFixture, peerId = fixture.peerId) {
        const found = fixture.view.last.phones.find((each) => each.peerId === peerId);
        if (found === undefined) throw new Error('no row for this phone');
        return found;
    }

    async function ended(fixture: AppFixture, request: Posted): Promise<void> {
        await fixture.currentPort().emit(
            disconnectedEvent({
                request_id: request.request_id,
                connection_handle: HANDLE_CONNECTION,
            }),
        );
        await flush();
    }

    function unknownHandle(fixture: AppFixture, request: Posted): Promise<void> {
        return refuse(fixture, request, 'connection_handle', 'unknown_handle', 'fatal');
    }

    it('says on the row that a disconnect was not confirmed', async () => {
        const fixture = await connectedPair();

        await unanswered(fixture);

        expect(row(fixture).note).toBe(NOTE);
        expect(row(fixture).disconnect.enabled).toBe(true);
        expect(fixture.view.last.error).toBeNull();
        const other = row(fixture, fixture.extra[0].peerId);
        expect(other.disconnect.enabled).toBe(true);
        expect(other.refresh.enabled).toBe(true);
    });

    it('drops a link that the host does not know', async () => {
        const fixture = await connectedPair();

        await unknownHandle(fixture, await disconnect(fixture));

        expect(row(fixture)).toMatchObject({ connectionHandle: null, note: null });
        expect(fixture.view.last.error).toBeNull();
        expect(row(fixture, fixture.extra[0].peerId).refresh.enabled).toBe(true);
    });

    it.each<[string, (fixture: AppFixture, first: Posted) => Promise<void>]>([
        ['a second try works', async (f) => ended(f, await disconnect(f))],
        ['a second try meets no link', async (f) => unknownHandle(f, await disconnect(f))],
        ['the link ends by itself', (f) => lose(f)],
        ['the port is lost', (f) => die(f)],
        ['the late answer closes the port', (f, first) => ended(f, first)],
    ])('takes the note away when %s', async (_name, after) => {
        const fixture = await connectedPair();
        const first = await unanswered(fixture);
        expect(row(fixture).note).toBe(NOTE);

        await after(fixture, first);

        expect(row(fixture).note ?? '').not.toContain('did not confirm');
    });

    it('keeps a Bluetooth failure of the page over a disconnect that works', async () => {
        const fixture = await opened();
        const a = await nextConnect(fixture);
        const b = await nextConnect(fixture);
        await accept(fixture, a, fixture.phone);
        await refuse(fixture, b, 'radio_off');

        await ended(fixture, await disconnect(fixture));

        expect(fixture.view.last.error).toMatchObject({ code: 'connect_failed' });
    });

    it('shows the failure for the page when the link has no known phone', async () => {
        const fixture = await connectedPair();
        const app = fixture.app as unknown as { connectionPeerTargets: Map<string, unknown> };
        app.connectionPeerTargets.delete(HANDLE_CONNECTION);

        await unanswered(fixture);

        expect(fixture.view.last.error).toMatchObject({ code: 'timeout' });
    });
});

describe('a connect after a link that the page closed', () => {
    async function connectedPair(): Promise<AppFixture> {
        const fixture = await opened();
        await bothConnected(fixture);
        return fixture;
    }

    async function userDisconnect(fixture: AppFixture, handle = HANDLE_CONNECTION) {
        const disconnect = fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: handle,
        });
        await flush();
        await ackDisconnect(fixture.currentPort(), handle);
        await disconnect;
    }

    async function connectPhone(fixture: AppFixture, peerId = fixture.peerId): Promise<void> {
        void fixture.app.handleAction({ type: 'connect_phone', peerId });
        await flush();
    }

    function hints(fixture: AppFixture): (string | undefined)[] {
        return posted(fixture, 'connect').map((each) => each.platform_hint);
    }

    it('waits for the rest of 5 s after a Disconnect', async () => {
        const fixture = await connectedPair();
        await userDisconnect(fixture);
        await tick(fixture, 1_000);

        await connectPhone(fixture);
        expect(hints(fixture)).toEqual([HINT_A, HINT_B]);
        expect(facts(fixture).connecting).toBe(true);
        await tick(fixture, 3_999);
        expect(hints(fixture)).toHaveLength(2);
        await tick(fixture, 1);
        expect(hints(fixture)).toEqual([HINT_A, HINT_B, HINT_A]);
    });

    /** The phone proves another identity: the failed link stays closing until it is answered. */
    async function failToAuthenticate(fixture: AppFixture, request: Posted): Promise<void> {
        const port = fixture.currentPort() as unknown as { delivered: number; posted: unknown[] };
        port.delivered = port.posted.length;
        await fixture.currentPort().emit(
            connectedEvent({
                request_id: request.request_id,
                connection_handle: HANDLE_CONNECTION,
                platform_hint: HINT_A,
            }),
        );
        const hello = await nextSend(fixture.currentPort());
        await ackSend(fixture.currentPort(), hello);
        const side = new PhoneSide(await TestPhone.create());
        await emitRecord(
            fixture.currentPort(),
            HANDLE_CONNECTION,
            await side.acceptClientHello(decodeFrame(hello.bytes).payload),
        );
        await flush();
    }

    it('waits while the link is still closing', async () => {
        const fixture = await opened({ extraPhones: 0 });
        await failToAuthenticate(fixture, await nextConnect(fixture));
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
        await tick(fixture, 10_000);
        expect(hints(fixture)).toEqual([HINT_A]);

        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await flush();
        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(posted(fixture, 'connect')).toHaveLength(1);
        await tick(fixture, 1);
        expect(posted(fixture, 'connect')).toHaveLength(2);
    });

    it('waits before the repeat of an occupied connect too', async () => {
        const fixture = await connectedPair();
        await userDisconnect(fixture);
        await tick(fixture, RELEASE_DELAY_MS);
        await connectPhone(fixture);
        const request = posted(fixture, 'connect').at(-1) as Posted;
        const releases = (fixture.app as unknown as { releases: LinkReleases }).releases;
        releases.update(new Set([HINT_A]));
        await refuse(fixture, request, 'already_connected', 'busy');
        releases.update(new Set());

        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(posted(fixture, 'connect')).toHaveLength(3);
        await tick(fixture, 1);
        expect(posted(fixture, 'connect')).toHaveLength(4);
    });

    it('does not hold back another phone', async () => {
        const fixture = await connectedPair();
        await userDisconnect(fixture);
        await tick(fixture, RELEASE_DELAY_MS);
        await userDisconnect(fixture, HANDLE_CONNECTION_2);

        await connectPhone(fixture);

        expect(hints(fixture)).toEqual([HINT_A, HINT_B, HINT_A]);
    });

    it('does not wait after a loss', async () => {
        const fixture = await connectedPair();
        await lose(fixture);
        await tick(fixture, 1_000);

        expect(hints(fixture)).toEqual([HINT_A, HINT_B, HINT_A]);
    });

    it('drops the wait with its port', async () => {
        const fixture = await connectedPair();
        await userDisconnect(fixture);
        const old = fixture.currentPort();
        await connectPhone(fixture);
        await die(fixture);
        await tick(fixture, RELEASE_DELAY_MS);

        const connects = [...old.posted, ...fixture.currentPort().posted].filter(
            (message) => (message as Posted).platform_hint === HINT_A,
        );
        expect(connects).toHaveLength(1);
    });
});

/** A phone that sees the new hello in its old session: it rejects it and closes the link. */
async function rejectSession(fixture: AppFixture, request: Posted, handle: string): Promise<void> {
    await fixture.currentPort().emit(
        connectedEvent({
            request_id: request.request_id,
            connection_handle: handle,
            platform_hint: request.platform_hint,
        }),
    );
    await ackSend(fixture.currentPort(), await nextSend(fixture.currentPort()));
    await emitRecord(fixture.currentPort(), handle, preauthReject());
    await flush();
    await ackDisconnect(fixture.currentPort(), handle);
    await flush();
}

const HANDLE_3 = 'c000000000000003';
const HANDLE_4 = 'c000000000000004';

describe('a link that the system kept from a killed host', () => {
    const notes = (fixture: AppFixture) => fixture.view.last.phones.map((row) => row.note ?? '');
    const connects = (fixture: AppFixture) => posted(fixture, 'connect');

    async function single(): Promise<AppFixture> {
        return opened({ extraPhones: 0 });
    }

    /** The first attempt is rejected, and the page waits for the new one. */
    async function rejected(): Promise<AppFixture> {
        const fixture = await single();
        await rejectSession(fixture, await nextConnect(fixture), HANDLE_CONNECTION);
        return fixture;
    }

    async function connectClick(fixture: AppFixture): Promise<void> {
        void fixture.app.handleAction({ type: 'connect_phone', peerId: fixture.peerId });
        await flush();
    }

    it('connects both phones after a killed host left their old links up', async () => {
        const fixture = await opened();
        await bothConnected(fixture);
        await die(fixture);
        await revive(fixture, 1_000);
        for (const delay of [2_000, 4_000]) {
            for (const request of [await nextConnect(fixture), await nextConnect(fixture)]) {
                await refuse(fixture, request, 'access_denied', 'connect_failed', 'fatal');
            }
            await tick(fixture, delay);
        }
        const third = [await nextConnect(fixture), await nextConnect(fixture)];
        await rejectSession(fixture, third[0], HANDLE_CONNECTION);
        await rejectSession(fixture, third[1], HANDLE_CONNECTION_2);
        for (const row of fixture.view.last.phones) {
            expect(row.state).toBe('reconnecting');
            expect(row.note ?? '').not.toContain('Remove');
        }

        await settle(fixture);
        const handles = [HANDLE_3, HANDLE_4];
        for (const [n, request] of [
            await nextConnect(fixture),
            await nextConnect(fixture),
        ].entries()) {
            const phone = request.platform_hint === HINT_A ? fixture.phone : fixture.extra[0].phone;
            await accept(fixture, request, phone, handles[n]);
        }

        expect(fixture.view.last.phones.map((row) => row.state)).toEqual([
            'connected',
            'connected',
        ]);
        expect(posted(fixture, 'start_scan')).toEqual([]);
    });

    it('shows the second rejection of a phone on one port', async () => {
        const fixture = await rejected();
        await settle(fixture);
        await rejectSession(fixture, await nextConnect(fixture), HANDLE_3);
        expect(notes(fixture)[0]).toContain('could not be verified');

        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(connects(fixture)).toHaveLength(2);
        await tick(fixture, 1);
        await tick(fixture);
        await refuse(fixture, await nextConnect(fixture), 'unreachable');
        await tick(fixture, 4_000);
        await refuse(fixture, await nextConnect(fixture), 'unreachable');

        expect(connects(fixture)).toHaveLength(4);
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('counts a link that proves another phone', async () => {
        const fixture = await single();
        await impostor(fixture, await nextConnect(fixture), HINT_A);
        expect(notes(fixture)[0]).toContain('could not be verified');

        await tick(fixture, RELEASE_DELAY_MS - 1);
        expect(connects(fixture)).toHaveLength(1);
        await tick(fixture, 1);
        await tick(fixture);
        expect(connects(fixture)).toHaveLength(2);
    });

    it('shows a rejection that answers a click', async () => {
        const fixture = await single();
        const request = await nextConnect(fixture);
        await tick(fixture, 1);
        await connectClick(fixture);

        await rejectSession(fixture, request, HANDLE_CONNECTION);

        expect(notes(fixture)[0]).toContain('could not be verified');
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
        await tick(fixture, 60_000);
        expect(connects(fixture)).toHaveLength(1);
    });

    it('sends one connect for a click before the new attempt', async () => {
        const fixture = await rejected();
        await tick(fixture, 1_000);
        await connectClick(fixture);
        await tick(fixture, RELEASE_DELAY_MS);
        await tick(fixture, 60_000);

        expect(connects(fixture)).toHaveLength(2);
    });

    it('ends the new attempts when the phone is removed', async () => {
        const fixture = await rejected();
        void fixture.app.handleAction({ type: 'remove_phone', peerId: fixture.peerId });
        await flush();
        await tick(fixture, 60_000);

        expect(connects(fixture)).toHaveLength(1);
    });

    it('renews once on each port', async () => {
        const fixture = await rejected();
        await die(fixture);
        await revive(fixture, 1_000);

        await rejectSession(fixture, await nextConnect(fixture), HANDLE_CONNECTION);

        expect(notes(fixture)[0]).not.toContain('Remove');
        expect(facts(fixture)).toMatchObject({ reconnecting: true, failure: null });
    });

    it('forgets an address that does not answer after a rejection', async () => {
        const fixture = await single();
        for (const delay of [2_000, 4_000]) {
            const request = await nextConnect(fixture);
            await refuse(fixture, request, 'access_denied', 'connect_failed', 'fatal');
            await tick(fixture, delay);
        }
        await rejectSession(fixture, await nextConnect(fixture), HANDLE_CONNECTION);
        await settle(fixture);
        for (const delay of [2_000, 4_000]) {
            await refuse(fixture, await nextConnect(fixture), 'unreachable');
            await tick(fixture, delay);
        }
        await refuse(fixture, await nextConnect(fixture), 'unreachable');
        await scanStarted(fixture);

        expect(await savedHint(fixture)).toBeUndefined();
    });
});
