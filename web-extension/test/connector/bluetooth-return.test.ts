import { describe, expect, it } from 'vitest';

import { BRIDGE_SCAN_MAX_MS } from '../../src/connector/limits';
import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import {
    HANDLE_CONNECTION,
    HANDLE_SCAN,
    HANDLE_SCAN_2,
    deviceFoundEvent,
    scanStartedEvent,
    scanStoppedEvent,
    wireErrorEvent,
} from './fixtures';
import { ackDisconnect, flush, type AppFixture } from './session-harness';
import {
    HINT_A,
    HINT_B,
    type Posted,
    accept,
    automatic,
    connectPhone,
    facts,
    last,
    posted,
    refuse,
    savedHint,
    scanStarted,
    searchTarget,
    started,
    tick,
} from './search-harness';

/** Three unreachable attempts, then a search that finds the radio off. */
async function radioOff(fixture: AppFixture, peers = 1): Promise<void> {
    for (const delay of [0, 2_000, 4_000]) {
        const before = posted(fixture, 'connect').length;
        await tick(fixture, delay);
        const from = delay === 0 ? before - peers : before;
        for (const request of posted(fixture, 'connect').slice(from)) {
            await refuse(fixture, request, 'unreachable');
        }
    }
    await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');
}

/** The three attempts of the remembered phone, all without an answer. */
async function exhaust(fixture: AppFixture): Promise<void> {
    for (const delay of [0, 2_000, 4_000]) {
        await tick(fixture, delay);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
    }
}

async function answerScan(fixture: AppFixture, handle = HANDLE_SCAN): Promise<void> {
    const request = last(fixture, 'start_scan');
    await fixture
        .currentPort()
        .emit(scanStartedEvent({ request_id: request.request_id, scan_handle: handle }));
    await flush();
}

async function answerStop(fixture: AppFixture): Promise<void> {
    const request = last(fixture, 'stop_scan') as Posted & { scan_handle?: string };
    await fixture.currentPort().emit(
        scanStoppedEvent({
            request_id: request.request_id,
            scan_handle: request.scan_handle,
        }),
    );
    await flush();
}

const scans = (fixture: AppFixture) => posted(fixture, 'start_scan').length;
const stops = (fixture: AppFixture) => posted(fixture, 'stop_scan').length;
const hints = (fixture: AppFixture) => posted(fixture, 'connect').map((each) => each.platform_hint);

describe('Bluetooth that comes back', () => {
    it('reconnects when Bluetooth is back', async () => {
        const fixture = await automatic();
        await radioOff(fixture);
        const connects = hints(fixture).length;

        await tick(fixture, 5_000);
        expect(scans(fixture)).toBe(2);
        await answerScan(fixture, HANDLE_SCAN_2);
        expect(stops(fixture)).toBe(1);
        await answerStop(fixture);
        expect(fixture.view.last.error).toBeNull();
        await tick(fixture, RELEASE_DELAY_MS);

        expect(hints(fixture).slice(connects)).toEqual([HINT_A]);
        expect(await savedHint(fixture)).toBe(HINT_A);
    });

    it('keeps the message while Bluetooth is off', async () => {
        const fixture = await automatic();
        await radioOff(fixture);
        const text = fixture.view.last.error;

        await tick(fixture, 5_000);
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');

        expect(fixture.view.last.error).toEqual(text);
        await tick(fixture, 9_999);
        expect(scans(fixture)).toBe(2);
        await tick(fixture, 1);
        expect(scans(fixture)).toBe(3);
    });

    it('asks to turn Bluetooth on when the radio ended the scan of an open pairing panel', async () => {
        const fixture = await automatic();
        const open = fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await answerScan(fixture);
        await open;
        // The radio goes off: the bridge ends the scan and names no failure.
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: undefined, scan_handle: HANDLE_SCAN }));
        await flush();
        for (const delay of [0, 2_000, 4_000]) {
            await tick(fixture, delay);
            await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        }

        expect(scans(fixture)).toBe(2);
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');
        expect(JSON.stringify(fixture.view.last.error)).toContain('Turn Bluetooth on');

        const connects = hints(fixture).length;
        await tick(fixture, 5_000);
        await answerScan(fixture, HANDLE_SCAN_2);
        await tick(fixture, RELEASE_DELAY_MS);
        expect(fixture.view.last.error).toBeNull();
        expect(hints(fixture).slice(connects)).toEqual([HINT_A]);
    });

    it('does not restart a pairing search that the user stopped', async () => {
        const fixture = await automatic();
        const open = fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await answerScan(fixture);
        await open;
        const stop = fixture.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        await flush();
        await answerStop(fixture);
        await stop;
        await exhaust(fixture);

        await answerScan(fixture, HANDLE_SCAN_2);
        expect(stops(fixture)).toBe(2);
    });

    it.each([
        ['the page', BRIDGE_SCAN_MAX_MS],
        ['the host, first', BRIDGE_SCAN_MAX_MS - 1],
    ])('does not restart a pairing search that %s ended at its limit', async (_who, after) => {
        const fixture = await automatic();
        const open = fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await answerScan(fixture);
        await open;
        await tick(fixture, after);
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: undefined, scan_handle: HANDLE_SCAN }));
        await flush();
        const stopped = stops(fixture);
        await exhaust(fixture);

        expect(scans(fixture)).toBe(2);
        await answerScan(fixture, HANDLE_SCAN_2);
        expect(stops(fixture)).toBe(stopped + 1);
    });

    it('keeps the address of a phone that did not answer because the radio was off', async () => {
        const fixture = await automatic();
        const open = fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await answerScan(fixture);
        await open;
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: undefined, scan_handle: HANDLE_SCAN }));
        await flush();
        await exhaust(fixture);
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');

        // The radio is back and the user pairs again, before the phone's new attempt.
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await answerScan(fixture, HANDLE_SCAN_2);

        expect(await savedHint(fixture)).toBe(HINT_A);
    });

    it('leaves a phone that the user disconnected', async () => {
        const fixture = await automatic({ extraPhones: 1, extraHints: [HINT_B] });
        const [first] = posted(fixture, 'connect');
        await accept(fixture, first);
        const disconnect = fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        await flush();
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await disconnect;
        const second = posted(fixture, 'connect')[1];
        await refuse(fixture, second, 'radio_off');
        const connects = hints(fixture).length;

        await tick(fixture, 5_000);
        await answerScan(fixture);
        await answerStop(fixture);
        await tick(fixture, RELEASE_DELAY_MS);

        expect(hints(fixture).slice(connects)).toEqual([HINT_B]);
    });

    it('gives the other phones a new round when a connect of the user works first', async () => {
        const fixture = await automatic({ extraPhones: 1, extraHints: [HINT_B] });
        await radioOff(fixture, 2);
        await connectPhone(fixture);
        const request = last(fixture, 'connect');
        await accept(fixture, request);
        await flush();
        const connects = hints(fixture).length;

        await tick(fixture, RELEASE_DELAY_MS);

        expect(hints(fixture).slice(connects)).toEqual([HINT_B]);
        // The second phone gets its attempts again, and no search.
        expect(scans(fixture)).toBe(1);
    });

    it('searches for a phone without an address after the return', async () => {
        const fixture = await automatic({ hint: undefined });
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');

        await tick(fixture, 5_000);
        await answerScan(fixture);
        await answerStop(fixture);

        expect(scans(fixture)).toBe(3);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    });

    async function offWithoutAddress(): Promise<AppFixture> {
        const fixture = await automatic({ hint: undefined });
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');
        return fixture;
    }

    it('gives the check to a search that the user opens', async () => {
        const fixture = await offWithoutAddress();
        await tick(fixture, 5_000);
        await connectPhone(fixture);
        await answerScan(fixture);

        expect(stops(fixture)).toBe(0);
        expect(scans(fixture)).toBe(2);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
        expect(facts(fixture)).toMatchObject({ searching: true, chooseConnect: false });
    });

    it('keeps a Connect that comes while the check stops its scan', async () => {
        const fixture = await offWithoutAddress();
        await tick(fixture, 5_000);
        await answerScan(fixture);
        expect(stops(fixture)).toBe(1);
        await connectPhone(fixture);
        expect(scans(fixture)).toBe(2);
        await answerStop(fixture);

        expect(scans(fixture)).toBe(3);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    });

    it('keeps a Connect that comes while a closed search stops its scan', async () => {
        const fixture = await started({ hint: undefined });
        await connectPhone(fixture);
        await scanStarted(fixture);
        void fixture.app.handleAction({ type: 'close_search' });
        await flush();
        await connectPhone(fixture);
        expect(scans(fixture)).toBe(1);
        await answerStop(fixture);

        expect(scans(fixture)).toBe(2);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    });

    it('starts one scan for two quick searches', async () => {
        const fixture = await started({ hint: undefined, extraPhones: 1 });
        const other = fixture.extra[0];
        await connectPhone(fixture);
        await connectPhone(fixture, other.peerId);
        await answerScan(fixture);

        expect(scans(fixture)).toBe(1);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: other.peerId });
    });

    it('stops a scan whose search was closed during its start', async () => {
        const fixture = await started({ hint: undefined });
        await connectPhone(fixture);
        void fixture.app.handleAction({ type: 'close_search' });
        await flush();
        await answerScan(fixture);

        expect(stops(fixture)).toBe(1);
    });

    it('starts a new scan after one that just ran out', async () => {
        const fixture = await started({ hint: undefined, extraPhones: 1 });
        const other = fixture.extra[0];
        await connectPhone(fixture);
        await scanStarted(fixture);
        await tick(fixture, BRIDGE_SCAN_MAX_MS);
        expect(fixture.controller.snapshot().scans.at(-1)?.locallyExpired).toBe(true);

        await connectPhone(fixture, other.peerId);
        expect(scans(fixture)).toBe(1);
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: undefined, scan_handle: HANDLE_SCAN }));
        await flush();

        expect(scans(fixture)).toBe(2);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: other.peerId });
    });

    it('stops the scan of a check after a missing adapter', async () => {
        const fixture = await automatic({ hint: undefined });
        await fixture.currentPort().emit(
            wireErrorEvent({
                request_id: last(fixture, 'start_scan').request_id,
                code: 'scan_failed',
                recoverability: 'fatal',
                stage: 'no_adapter',
            }),
        );
        await flush();

        await tick(fixture, 5_000);
        await answerScan(fixture);
        expect(stops(fixture)).toBe(1);
        await answerStop(fixture);

        expect(fixture.view.last.error).toBeNull();
    });

    it('gives the check to a waiting pairing', async () => {
        const fixture = await automatic();
        await radioOff(fixture);
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off', 'scan_failed');

        await tick(fixture, 5_000);
        await answerScan(fixture, HANDLE_SCAN_2);
        expect(stops(fixture)).toBe(0);
        await fixture.currentPort().emit(deviceFoundEvent({ scan_handle: HANDLE_SCAN_2 }));
        await flush();
        expect(fixture.view.last.search.devices).toHaveLength(1);

        void fixture.app.handleAction({ type: 'close_pairing' });
        await flush();
        expect(stops(fixture)).toBe(1);
    });

    it('shows a missing permission and stops', async () => {
        const fixture = await offWithoutAddress();
        await tick(fixture, 5_000);
        await refuse(fixture, last(fixture, 'start_scan'), 'access_denied', 'scan_failed');

        expect(fixture.view.last.error).not.toBeNull();
        await tick(fixture, 120_000);
        expect(scans(fixture)).toBe(2);
    });

    it('forgets the check with its port', async () => {
        const fixture = await offWithoutAddress();
        await tick(fixture, 5_000);
        const old = fixture.currentPort();
        await old.disconnect();
        await flush();
        await tick(fixture, 1_000);

        expect((fixture.currentPort().posted as Posted[]).map((message) => message.type)).toEqual([
            'hello',
        ]);
    });

    it('lets Search again wait for a check', async () => {
        const fixture = await offWithoutAddress();
        await tick(fixture, 5_000);
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        expect(scans(fixture)).toBe(2);
        await answerScan(fixture);
        await answerStop(fixture);

        expect(scans(fixture)).toBeGreaterThanOrEqual(3);
    });

    it('skips a check while a search waits for its scan', async () => {
        const fixture = await offWithoutAddress();
        await tick(fixture, 1_000);
        await connectPhone(fixture);
        expect(scans(fixture)).toBe(2);
        await tick(fixture, 4_000);
        expect(scans(fixture)).toBe(2);
        await tick(fixture, 10_000);
        expect(scans(fixture)).toBeLessThanOrEqual(3);
    });

    it('skips a check while a scan runs', async () => {
        const fixture = await started({ hint: undefined });
        await connectPhone(fixture);
        await scanStarted(fixture);
        await fixture.currentPort().emit(
            wireErrorEvent({
                request_id: undefined,
                code: 'scan_failed',
                recoverability: 'retryable',
                stage: 'radio_off',
            }),
        );
        await flush();
        await tick(fixture, 5_000);

        expect(scans(fixture)).toBe(1);
    });
});
