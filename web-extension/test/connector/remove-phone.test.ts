import { readFileSync } from 'node:fs';

import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import { beforeAll, describe, expect, it } from 'vitest';

import { initPairingCore } from '../../src/pairing/core';
import { RecordType } from '../../src/session/wire';
import { PACKAGE_BYTES } from '../pairing/enrollment-harness';
import { PEER_STATE_BELOW_ACTIVE, TestPhone } from '../session/client-harness';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_DEVICE_2,
    HANDLE_SCAN,
    disconnectedEvent,
    scanStartedEvent,
    wireErrorEvent,
} from './fixtures';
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
} from './session-harness';

beforeAll(async () => {
    await initPairingCore(readFileSync(PACKAGE_BYTES));
});

interface Posted {
    type: string;
    request_id: string;
    connection_handle?: string;
    scan_handle?: string;
}

const HINT_A = 'winrt:phone-a';

function port(fixture: AppFixture) {
    return fixture.currentPort();
}

function posted(fixture: AppFixture, type: string): Posted[] {
    return (port(fixture).posted as Posted[]).filter((message) => message.type === type);
}

function skipPosted(fixture: AppFixture): void {
    const mock = port(fixture) as unknown as { delivered: number; posted: unknown[] };
    mock.delivered = mock.posted.length;
}

async function tick(fixture: AppFixture, ms: number): Promise<void> {
    fixture.clock.advance(ms);
    await flush();
}

async function started(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await createAppFixture(options);
    await startApp(fixture);
    return fixture;
}

async function connect(
    fixture: AppFixture,
    options: {
        phone?: TestPhone;
        peerId?: string;
        handle?: string;
        device?: string;
        peerState?: number;
    } = {},
): Promise<PhoneSide> {
    const handle = options.handle ?? HANDLE_CONNECTION;
    const { action } = await manualConnect(fixture, {
        peerId: options.peerId ?? fixture.peerId,
        connectionHandle: handle,
        deviceHandle: options.device ?? HANDLE_DEVICE,
    });
    const side = await answerHandshake(fixture, {
        phone: options.phone ?? fixture.phone,
        connectionHandle: handle,
        ...(options.peerState === undefined ? {} : { peerState: options.peerState }),
    });
    if (options.peerState === undefined) {
        await answerPull(fixture, side, { connectionHandle: handle });
    }
    await action;
    await flush();
    return side;
}

const phoneIds = (fixture: AppFixture): string[] =>
    fixture.app.phoneFacts().map((phone) => phone.peerId);
const storedIds = async (fixture: AppFixture): Promise<string[]> =>
    (await fixture.trust.peers()).map((peer) => peer.installationId);
const notice = (fixture: AppFixture) =>
    (fixture.app as unknown as { notice: { kind: string; label?: string } | null }).notice;
const remove = (fixture: AppFixture, peerId = fixture.peerId): Promise<void> =>
    fixture.app.handleAction({ type: 'remove_phone', peerId });
const reset = (fixture: AppFixture): Promise<void> =>
    fixture.app.handleAction({ type: 'reset_pairing' });

function addCode(fixture: AppFixture, peerId: string, n: number): void {
    const history = (
        fixture.app as unknown as {
            history: {
                begin(phoneId: string): unknown;
                merge(anchor: unknown, records: unknown[]): boolean;
            };
        }
    ).history;
    history.merge(history.begin(peerId), [
        {
            phoneInstallationId: peerId,
            eventId: n.toString(16).padStart(32, '0'),
            receiptEpochSeconds: 0n,
            remainingLifetime: 600,
            code: '123456',
            merchant: 'Shop',
            amountMagnitude: 1n,
            amountScale: 0,
            currency: 'THB',
        },
    ]);
}

const codePhones = (fixture: AppFixture): string[] =>
    (
        fixture.app as unknown as {
            history: { live(): { event: { phoneInstallationId: string } }[] };
        }
    ).history
        .live()
        .map((live) => live.event.phoneInstallationId);

describe('removing a phone', () => {
    async function expectGone(fixture: AppFixture): Promise<void> {
        expect(await storedIds(fixture)).not.toContain(fixture.peerId);
        expect(phoneIds(fixture)).not.toContain(fixture.peerId);
        expect(codePhones(fixture)).not.toContain(fixture.peerId);
    }

    it('asks a connected phone to remove this computer and drops it', async () => {
        const fixture = await started();
        const side = await connect(fixture);
        addCode(fixture, fixture.peerId, 1);
        skipPosted(fixture);
        const removing = remove(fixture);
        await flush();
        const request = await nextSend(port(fixture));
        const opened = await side.openClientRecord(request.bytes, 2n);
        expect(opened.type).toBe(RecordType.REMOVAL_REQUEST);
        await ackSend(port(fixture), request);
        await emitRecord(
            port(fixture),
            HANDLE_CONNECTION,
            await side.applicationFrame(RecordType.REMOVAL_RESPONSE, 2n),
        );
        await flush();
        await releaseLinks(fixture);
        await removing;
        await expectGone(fixture);
        expect(notice(fixture)).toBeNull();
    });

    it('drops a connected phone that does not answer and says so', async () => {
        const fixture = await started();
        await connect(fixture);
        skipPosted(fixture);
        const removing = remove(fixture);
        await flush();
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await tick(fixture, 10_000);
        await releaseLinks(fixture);
        await removing;
        await expectGone(fixture);
        expect(notice(fixture)).toEqual({
            kind: 'removal_unconfirmed',
            label: 'Pixel test phone',
        });
    });

    it.each([
        ['that is not connected', undefined],
        ['without a full session', PEER_STATE_BELOW_ACTIVE],
    ])('drops a phone %s without a removal record', async (_name, peerState) => {
        const fixture = await started();
        if (peerState !== undefined) await connect(fixture, { peerState });
        const sends = posted(fixture, 'send').length;
        const removing = remove(fixture);
        await flush();
        await releaseLinks(fixture);
        await removing;
        await expectGone(fixture);
        expect(posted(fixture, 'send')).toHaveLength(sends);
        expect(notice(fixture)?.kind).toBe('removal_unconfirmed');
    });

    it('drops a phone while the bridge is missing', async () => {
        const fixture = await started();
        await port(fixture).disconnect('Specified native messaging host not found.');
        await flush();
        await remove(fixture);
        await expectGone(fixture);
        expect(notice(fixture)?.kind).toBe('removal_unconfirmed');
    });

    it('ends the attempts between two of a cycle', async () => {
        const fixture = await started({ hint: HINT_A, automatic: true });
        await tick(fixture, 0);
        await tick(fixture, RELEASE_DELAY_MS);
        const connects = posted(fixture, 'connect');
        expect(connects).toHaveLength(1);
        await port(fixture).emit(
            wireErrorEvent({
                request_id: connects[0].request_id,
                code: 'connect_failed',
                recoverability: 'retryable',
                stage: 'unreachable',
            }),
        );
        await flush();
        await remove(fixture);
        for (let step = 0; step < 5; step += 1) await tick(fixture, 60_000);
        expect(posted(fixture, 'connect')).toHaveLength(1);
        expect(posted(fixture, 'start_scan')).toHaveLength(0);
    });

    it('closes the link that a connect in flight opens', async () => {
        const fixture = await started();
        const { action } = await manualConnect(fixture, { peerId: fixture.peerId });
        const removing = remove(fixture);
        await flush();
        await releaseLinks(fixture);
        await removing;
        await action;
        expect(await storedIds(fixture)).toEqual([]);
        expect(phoneIds(fixture)).toEqual([]);
        expect(posted(fixture, 'disconnect').map((each) => each.connection_handle)).toContain(
            HANDLE_CONNECTION,
        );
    });

    it('closes its search and keeps one for another phone', async () => {
        const fixture = await started({ extraPhones: 1 });
        const other = fixture.extra[0];
        await search(fixture, other.peerId);
        await remove(fixture);
        expect(posted(fixture, 'stop_scan')).toHaveLength(0);
        expect(searched(fixture)).toEqual({ kind: 'phone', peerId: other.peerId });
    });

    it('stops the scan of its own search', async () => {
        const fixture = await started();
        await search(fixture, fixture.peerId);
        const removing = remove(fixture);
        await flush();
        expect(posted(fixture, 'stop_scan')).toHaveLength(1);
        expect(searched(fixture)).toBeNull();
        void removing;
    });

    it('ignores a second removal while the first runs', async () => {
        const fixture = await started();
        await connect(fixture);
        skipPosted(fixture);
        const removing = remove(fixture);
        await flush();
        expect(fixture.app.phoneFacts()[0]?.removing).toBe(true);
        const posts = port(fixture).posted.length;
        await remove(fixture);
        expect(port(fixture).posted).toHaveLength(posts);
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await tick(fixture, 10_000);
        await releaseLinks(fixture);
        await removing;
    });

    it('leaves the other phone connected with its codes', async () => {
        const fixture = await started({ extraPhones: 1 });
        const other = fixture.extra[0];
        await connect(fixture, {
            phone: other.phone,
            peerId: other.peerId,
            handle: HANDLE_CONNECTION_2,
            device: HANDLE_DEVICE_2,
        });
        addCode(fixture, other.peerId, 2);
        addCode(fixture, fixture.peerId, 1);
        await remove(fixture);
        expect(codePhones(fixture)).toEqual([other.peerId]);
        expect(phoneIds(fixture)).toEqual([other.peerId]);
        expect(fixture.app.phoneFacts()[0]?.connectionHandle).toBe(HANDLE_CONNECTION_2);
    });

    it('fails closed when the store cannot delete', async () => {
        const fixture = await started();
        fixture.trust.faults.unwritable = true;
        await remove(fixture);
        await flush();
        expect(fixture.app.trustStatus).toBe('re-pair-required');
    });
});

describe('resetting unreadable pairing data', () => {
    async function unreadable(fixture: AppFixture): Promise<void> {
        fixture.trust.faults.unreadable = true;
        await expect(fixture.trust.peers()).rejects.toThrow();
        await flush();
        expect(fixture.app.trustStatus).toBe('re-pair-required');
    }

    it.each([
        { unreadable: false, connects: 1 },
        { unreadable: true, connects: 0 },
    ])(
        'connects no phone when the store is damaged at the start (damaged: $unreadable)',
        async ({ unreadable, connects }) => {
            const fixture = await createAppFixture({ automatic: true, hint: 'address-1' });
            fixture.trust.faults.unreadable = unreadable;
            await startApp(fixture);
            for (let step = 0; step < 12; step++) await tick(fixture, 5_000);
            expect(posted(fixture, 'connect').length > 0).toBe(connects > 0);
            expect(codePhones(fixture)).toEqual([]);
        },
    );

    it('does nothing while the store is healthy', async () => {
        const fixture = await started();
        await reset(fixture);
        expect(await storedIds(fixture)).toEqual([fixture.peerId]);
    });

    it('drops every phone and code, and the page works again', async () => {
        const fixture = await started({ extraPhones: 1 });
        addCode(fixture, fixture.peerId, 1);
        await unreadable(fixture);
        await reset(fixture);
        await flush();
        expect(await storedIds(fixture)).toEqual([]);
        expect(phoneIds(fixture)).toEqual([]);
        expect(codePhones(fixture)).toEqual([]);
        expect(fixture.app.trustStatus).toBe('ok');
        expect(fixture.view.last.error).toBeNull();
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        expect(fixture.app.pairingView).toEqual({ step: 'choose' });
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('closes a pairing', async () => {
        const fixture = await started();
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await unreadable(fixture);
        await reset(fixture);
        expect(fixture.app.pairingView).toEqual({ step: 'closed' });
    });

    it('says when it failed and stays unreadable', async () => {
        const fixture = await started();
        await unreadable(fixture);
        fixture.trust.faults.unwritable = true;
        await reset(fixture);
        await flush();
        expect(notice(fixture)).toEqual({ kind: 'reset_failed' });
        expect(fixture.app.trustStatus).toBe('re-pair-required');
    });
});

/** Answers each disconnect the connector asked for. */
async function releaseLinks(fixture: AppFixture): Promise<void> {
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
}

async function search(fixture: AppFixture, peerId: string): Promise<void> {
    void fixture.app.handleAction({ type: 'connect_phone', peerId });
    await flush();
    const scan = posted(fixture, 'start_scan')[0];
    await port(fixture).emit(
        scanStartedEvent({ request_id: scan.request_id, scan_handle: HANDLE_SCAN }),
    );
    await flush();
}

function searched(fixture: AppFixture): unknown {
    return (fixture.app as unknown as { searchTarget: unknown }).searchTarget;
}

describe('a phone that removes this computer itself', () => {
    it('leaves the list, and the search for it closes', async () => {
        const fixture = await started();
        const side = await connect(fixture);
        await emitRecord(
            port(fixture),
            HANDLE_CONNECTION,
            await side.applicationFrame(RecordType.REMOVAL_REQUEST, 2n),
        );
        await ackSend(port(fixture), await nextSend(port(fixture)));
        await flush();
        await tick(fixture, 10_000);
        expect(await storedIds(fixture)).toEqual([]);
        expect(phoneIds(fixture)).toEqual([]);
        expect(fixture.view.last.phones).toEqual([]);
    });
});
