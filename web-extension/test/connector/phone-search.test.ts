import type { HistoryPorts } from '../../src/delivery/history-mirror';
import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import { describe, expect, it } from 'vitest';

import { concat, hmacSha256 } from '../../src/session/schedule';
import { RecordType } from '../../src/session/wire';

import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_SCAN,
    HANDLE_SCAN_2,
    deviceFoundEvent,
    disconnectedEvent,
    scanStoppedEvent,
    wireErrorEvent,
} from './fixtures';
import {
    ackSend,
    answerHandshake,
    emitRecord,
    flush,
    nextSend,
    type AppFixture,
} from './session-harness';
import {
    HINT_A,
    HINT_B,
    NEW_HINT,
    type Posted,
    tick,
    posted,
    last,
    started,
    automatic,
    facts,
    userFailure,
    searchTarget,
    savedHint,
    refuse,
    connectPhone,
    scanStarted,
    chooseDevice,
    connected,
    skipPosted,
    skipStopScan,
    accept,
    impostor,
} from './search-harness';

const ET = new Uint8Array(32).fill(0xab);
const STAGE_PREPARE = 0;
const STAGE_COMPLETE = 2;

/** An empty stored history: the page reads its phones for it at the start, as in the extension. */
function noCodes(): HistoryPorts {
    const done = (): Promise<void> => Promise.resolve();
    return {
        area: { get: () => Promise.resolve({}), set: done, remove: done },
        lock: (operation) => operation(),
        notify: () => undefined,
    };
}

/** A found device that the page connects to by itself. */
async function triedDevice(fixture: AppFixture): Promise<Posted> {
    skipPosted(fixture);
    const port = fixture.currentPort();
    await port.emit(deviceFoundEvent());
    // The page reads the saved addresses and its identity first: wait for the post itself.
    while ((await port.nextPosted()).type !== 'connect');
    return last(fixture, 'connect');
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
        const tried = await triedDevice(fixture);
        expect(tried.device_handle).toBe(HANDLE_DEVICE);
        await accept(fixture, tried, fixture.phone, HANDLE_CONNECTION, NEW_HINT);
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
        const fixture = await started({ hint: undefined, codes: noCodes() });
        await connectPhone(fixture);
        await scanStarted(fixture);
        await impostor(fixture, await triedDevice(fixture));
        // The user chooses the same device again.
        skipPosted(fixture);
        void fixture.app.handleAction({ type: 'connect', deviceHandle: HANDLE_DEVICE });
        await tick(fixture, RELEASE_DELAY_MS);
        const port = fixture.currentPort();
        while ((await port.nextPosted()).type !== 'connect');
        const chosen = last(fixture, 'connect');
        await impostor(fixture, chosen, undefined, HANDLE_CONNECTION_2);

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
        const options = { hint: undefined, extraPhones: 1, codes: noCodes() };
        const fixture = await started(options);
        const other = fixture.extra[0];
        await connectPhone(fixture);
        await scanStarted(fixture);
        await connectPhone(fixture, other.peerId);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: other.peerId });
        expect(posted(fixture, 'start_scan')).toHaveLength(1);

        await accept(fixture, await triedDevice(fixture), other.phone);

        expect(facts(fixture, other.peerId).connectionHandle).toBe(HANDLE_CONNECTION);
    });
});

describe('the list of a search', () => {
    const SECOND = 'b000000000000002';

    const listed = (fixture: AppFixture) =>
        fixture.view.last.search.devices.map((each) => each.handle);

    async function searched(options = {}): Promise<AppFixture> {
        const fixture = await started({ hint: undefined, ...options });
        await connectPhone(fixture);
        await scanStarted(fixture);
        await fixture.currentPort().emit(deviceFoundEvent());
        await flush();
        return fixture;
    }

    async function stopScan(fixture: AppFixture): Promise<void> {
        void fixture.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        await flush();
        const stop = last(fixture, 'stop_scan');
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stop.request_id, scan_handle: HANDLE_SCAN }));
        await flush();
    }

    it('shows only the devices of the second search', async () => {
        const fixture = await searched();
        await stopScan(fixture);
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        await scanStarted(fixture, HANDLE_SCAN_2);
        expect(listed(fixture)).toEqual([]);

        await fixture
            .currentPort()
            .emit(deviceFoundEvent({ scan_handle: HANDLE_SCAN_2, device_handle: SECOND }));
        await flush();

        expect(listed(fixture)).toEqual([SECOND]);
    });

    it('keeps the list after Stop search, also while a check runs its scan', async () => {
        const fixture = await searched();
        await stopScan(fixture);
        expect(listed(fixture)).toEqual([HANDLE_DEVICE]);
        await fixture.currentPort().emit(
            wireErrorEvent({
                request_id: undefined,
                code: 'scan_failed',
                recoverability: 'retryable',
                stage: 'radio_off',
            }),
        );
        await tick(fixture, 5_000);
        await scanStarted(fixture, HANDLE_SCAN_2);

        expect(listed(fixture)).toEqual([HANDLE_DEVICE]);
    });

    it('keeps the list of the running scan for another phone', async () => {
        const fixture = await searched({ extraPhones: 1 });
        await connectPhone(fixture, fixture.extra[0].peerId);

        expect(listed(fixture)).toEqual([HANDLE_DEVICE]);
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
        // The one scan is the check that looks for the radio, not a search.
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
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
