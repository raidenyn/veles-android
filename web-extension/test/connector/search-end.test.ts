// How a search ends, and which search follows it (design D5 and D6).

import { describe, expect, it } from 'vitest';

import type { PairingFlow } from '../../src/connector/pairing-flow';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_DEVICE_2,
    HANDLE_SCAN,
    HANDLE_SCAN_2,
    deviceFoundEvent,
    disconnectedEvent,
    scanStoppedEvent,
    wireErrorEvent,
} from './fixtures';
import { foundEarlier, flush, type AppFixture, type AppFixtureOptions } from './session-harness';
import {
    HINT_B,
    NEW_HINT,
    accept,
    automatic,
    connectPhone,
    facts,
    last,
    noCodes,
    posted,
    refuse,
    scanStarted,
    searchTarget,
    started,
    tick,
} from './search-harness';

const CHOOSE_CONNECT = 'Choose Connect to search for this phone.';
const SCAN_MAX_MS = 300_000;

async function found(
    fixture: AppFixture,
    handle = HANDLE_DEVICE,
    hint?: string,
    scan = HANDLE_SCAN,
): Promise<void> {
    await fixture.currentPort().emit(
        deviceFoundEvent({
            scan_handle: scan,
            device_handle: handle,
            ...(hint === undefined ? {} : { platform_hint: hint }),
        }),
    );
    await flush();
}

async function searching(options: AppFixtureOptions = {}): Promise<AppFixture> {
    const fixture = await started(options);
    await connectPhone(fixture);
    await refuse(fixture, last(fixture, 'connect'), 'unreachable');
    await scanStarted(fixture);
    return fixture;
}

/** Two remembered phones that do not answer: the first is searched for, the second waits. */
async function bothExhausted(): Promise<AppFixture> {
    const fixture = await automatic({ extraPhones: 1, extraHints: [HINT_B] });
    for (const delay of [0, 2_000, 4_000]) {
        await tick(fixture, delay);
        for (const request of posted(fixture, 'connect').slice(-2)) {
            await refuse(fixture, request, 'unreachable');
        }
    }
    expect(searchTarget(fixture)).toEqual(target(fixture));
    return fixture;
}

const target = (fixture: AppFixture, peerId = fixture.peerId) => ({ kind: 'phone', peerId });
const second = (fixture: AppFixture) => fixture.extra[0].peerId;
const scans = (fixture: AppFixture) => posted(fixture, 'start_scan');
const row = (fixture: AppFixture) => fixture.view.last.phones[0];
const pairingStep = (fixture: AppFixture) => fixture.app.pairingView.step;

/** The host ends the scan by itself. */
async function scanEnds(fixture: AppFixture, scan = HANDLE_SCAN): Promise<void> {
    await fixture
        .currentPort()
        .emit(scanStoppedEvent({ request_id: undefined, scan_handle: scan }));
    await flush();
}

/** The host answers the page's stop. */
async function scanStopped(fixture: AppFixture, scan = HANDLE_SCAN): Promise<void> {
    const stop = last(fixture, 'stop_scan');
    await fixture
        .currentPort()
        .emit(scanStoppedEvent({ request_id: stop.request_id, scan_handle: scan }));
    await flush();
}

async function action(fixture: AppFixture, type: 'open_pairing' | 'close_pairing'): Promise<void> {
    void fixture.app.handleAction({ type });
    await flush();
}

const flowOf = (fixture: AppFixture): PairingFlow =>
    (fixture.app as unknown as { pairingFlow: PairingFlow }).pairingFlow;

/** The panel as an enrollment leaves it. */
function finishPanel(fixture: AppFixture, how: 'paired' | 'failed' = 'paired'): void {
    const flow = flowOf(fixture);
    if (flow.view.step === 'closed') flow.start();
    flow.choose(HANDLE_DEVICE, 'Pairing phone');
    flow.accept('000000');
    if (how === 'paired') flow.paired('Pixel', 'AAAA BBBB CCCC');
    else flow.fail();
}

describe('a search that ends without the phone', () => {
    it('closes a search whose scan ran out', async () => {
        const fixture = await searching();
        await scanEnds(fixture);

        expect(searchTarget(fixture)).toBeNull();
        expect(facts(fixture)).toMatchObject({ searching: false, chooseConnect: true });
        expect(row(fixture).connect.visible).toBe(true);
        expect(row(fixture).note).toContain(CHOOSE_CONNECT);
        await tick(fixture, 120_000);
        expect(scans(fixture)).toHaveLength(1);
    });

    it('does the same when the scan fails', async () => {
        const fixture = await searching();
        await fixture.currentPort().emit(
            wireErrorEvent({
                request_id: undefined,
                scan_handle: HANDLE_SCAN,
                code: 'internal',
                stage: 'scan_start',
            }),
        );
        await scanEnds(fixture);

        expect(searchTarget(fixture)).toBeNull();
        expect(fixture.view.last.error).not.toBeNull();
    });

    it('keeps the list after Stop search', async () => {
        const fixture = await searching();
        await found(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        void fixture.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        await flush();
        await scanStopped(fixture);

        expect(fixture.view.last.search.open).toBe(true);
        expect(fixture.view.last.search.devices).toHaveLength(1);
    });

    it('keeps a pairing whose scan ran out', async () => {
        const fixture = await started();
        await action(fixture, 'open_pairing');
        await scanStarted(fixture);
        await scanEnds(fixture);

        expect(pairingStep(fixture)).toBe('choose');
        expect(searchTarget(fixture)).toEqual({ kind: 'pair' });
    });

    it('does not search twice for phones that are gone', async () => {
        const fixture = await searching();
        await found(fixture);
        await scanEnds(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        await tick(fixture, 600_000);

        expect(scans(fixture)).toHaveLength(1);
    });

    it('does not search again after the user closed the search', async () => {
        const fixture = await searching({ extraPhones: 1, extraHints: [HINT_B] });
        void fixture.app.handleAction({ type: 'close_search' });
        await flush();
        await scanStopped(fixture);
        await connectPhone(fixture, second(fixture));
        await accept(fixture, last(fixture, 'connect'), fixture.extra[0].phone);
        await flush();

        expect(scans(fixture)).toHaveLength(1);
    });
});

describe('a phone that waits for its search', () => {
    it('searches for the waiting phone after the first one connected', async () => {
        const fixture = await bothExhausted();
        await scanStarted(fixture);
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        await accept(fixture, last(fixture, 'connect'), fixture.phone, HANDLE_CONNECTION, NEW_HINT);
        await flush();
        await scanStopped(fixture);

        expect(searchTarget(fixture)).toEqual(target(fixture, second(fixture)));
        expect(scans(fixture)).toHaveLength(2);
        await scanStarted(fixture, HANDLE_SCAN_2);
        await found(fixture, HANDLE_DEVICE_2, 'winrt:new-b', HANDLE_SCAN_2);
        await accept(
            fixture,
            last(fixture, 'connect'),
            fixture.extra[0].phone,
            HANDLE_CONNECTION_2,
        );
        await flush();

        expect(facts(fixture, second(fixture)).connectionHandle).toBe(HANDLE_CONNECTION_2);
    });

    it('goes on with the waiting phone when the scan ran out before the try succeeded', async () => {
        const fixture = await bothExhausted();
        await scanStarted(fixture);
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        const tried = last(fixture, 'connect');
        await scanEnds(fixture);
        await accept(fixture, tried, fixture.phone, HANDLE_CONNECTION, NEW_HINT);
        await flush();

        expect(searchTarget(fixture)).toEqual(target(fixture, second(fixture)));
        expect(scans(fixture)).toHaveLength(2);
    });

    it('goes on with the waiting phone when the scan was just running out', async () => {
        const fixture = await bothExhausted();
        await scanStarted(fixture);
        await tick(fixture, SCAN_MAX_MS - 1);
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        const tried = last(fixture, 'connect');
        await tick(fixture, 1);
        await accept(fixture, tried, fixture.phone, HANDLE_CONNECTION, NEW_HINT);
        await flush();
        expect(scans(fixture)).toHaveLength(1);

        await scanEnds(fixture);

        expect(scans(fixture)).toHaveLength(2);
        expect(searchTarget(fixture)).toEqual(target(fixture, second(fixture)));
    });

    it('keeps a choice before a waiting phone', async () => {
        const fixture = await bothExhausted();
        await scanStarted(fixture);
        await found(fixture);
        await found(fixture, HANDLE_DEVICE_2);
        const tried = last(fixture, 'connect');
        foundEarlier(fixture, HANDLE_DEVICE_2);
        void fixture.app.handleAction({ type: 'connect', deviceHandle: HANDLE_DEVICE_2 });
        await flush();
        await scanEnds(fixture);
        await refuse(fixture, tried, 'unreachable');

        expect(last(fixture, 'connect').device_handle).toBe(HANDLE_DEVICE_2);
        expect(scans(fixture)).toHaveLength(1);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');

        expect(scans(fixture)).toHaveLength(2);
        expect(searchTarget(fixture)).toEqual(target(fixture, second(fixture)));
    });

    it('keeps the search when Search again meets a scan that runs out', async () => {
        const fixture = await searching();
        await tick(fixture, SCAN_MAX_MS);
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        await scanEnds(fixture);

        expect(scans(fixture)).toHaveLength(2);
        expect(searchTarget(fixture)).toEqual(target(fixture));
    });

    it('starts no waiting search with Bluetooth off', async () => {
        const fixture = await bothExhausted();
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off');
        await action(fixture, 'open_pairing');
        await refuse(fixture, last(fixture, 'start_scan'), 'radio_off');
        const count = scans(fixture).length;
        await action(fixture, 'close_pairing');

        expect(scans(fixture)).toHaveLength(count);
        expect(facts(fixture, second(fixture)).chooseConnect).toBe(true);
    });
});

describe('a search that a pairing replaced', () => {
    it.each([
        ['alone', () => searching()],
        [
            'with another phone waiting',
            async () => {
                const fixture = await bothExhausted();
                await scanStarted(fixture);
                return fixture;
            },
        ],
    ])('goes back to it, %s', async (_name, open) => {
        const fixture = await open();
        await action(fixture, 'open_pairing');
        await action(fixture, 'close_pairing');
        await scanStopped(fixture);

        expect(searchTarget(fixture)).toEqual(target(fixture));
    });

    it('goes back to it also when the pairing closed during a try', async () => {
        const fixture = await searching();
        await found(fixture);
        const tried = last(fixture, 'connect');
        await action(fixture, 'open_pairing');
        await action(fixture, 'close_pairing');
        await scanStopped(fixture);
        await refuse(fixture, tried, 'unreachable');

        expect(scans(fixture)).toHaveLength(2);
        expect(searchTarget(fixture)).toEqual(target(fixture));
    });
});

describe('the finished pairing panel', () => {
    it('starts no search behind it', async () => {
        const fixture = await automatic();
        finishPanel(fixture);
        for (const delay of [0, 2_000, 4_000]) {
            await tick(fixture, delay);
            await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        }

        expect(scans(fixture)).toHaveLength(0);
        expect(facts(fixture).chooseConnect).toBe(true);

        await action(fixture, 'close_pairing');

        expect(scans(fixture)).toHaveLength(1);
        expect(searchTarget(fixture)).toEqual(target(fixture));
    });

    it.each(['paired', 'failed'] as const)(
        'closes a panel in step %s for a search of the user',
        async (how) => {
            const fixture = await started({ hint: undefined, codes: noCodes() });
            finishPanel(fixture, how);
            await connectPhone(fixture);

            expect(pairingStep(fixture)).toBe('closed');
            expect(fixture.view.last.search.phone).toBe('Pixel test phone');
        },
    );

    it('keeps the fingerprint when the saved address works', async () => {
        const fixture = await started();
        finishPanel(fixture);
        await connectPhone(fixture);
        await accept(fixture, last(fixture, 'connect'));
        await flush();

        expect(pairingStep(fixture)).toBe('paired');
    });

    it('keeps a waiting phone behind it', async () => {
        const fixture = await bothExhausted();
        await scanStarted(fixture);
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        const tried = last(fixture, 'connect');
        await action(fixture, 'open_pairing');
        finishPanel(fixture);
        await accept(fixture, tried, fixture.phone, HANDLE_CONNECTION, NEW_HINT);
        await flush();

        expect(scans(fixture)).toHaveLength(1);
        expect(facts(fixture, second(fixture)).chooseConnect).toBe(true);

        await action(fixture, 'close_pairing');
        await scanStopped(fixture);

        expect(scans(fixture)).toHaveLength(2);
        expect(searchTarget(fixture)).toEqual(target(fixture, second(fixture)));
    });
});

describe('the note to choose Connect', () => {
    it.each([
        ['the scan ran out', (fixture: AppFixture) => scanEnds(fixture)],
        ['a pairing opened', (fixture: AppFixture) => action(fixture, 'open_pairing')],
    ])('is gone from a phone that connected after %s', async (_name, interrupt) => {
        const fixture = await searching();
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        const tried = last(fixture, 'connect');
        await interrupt(fixture);

        expect(row(fixture).note ?? '').not.toContain(CHOOSE_CONNECT);
        await accept(fixture, tried, fixture.phone, HANDLE_CONNECTION, NEW_HINT);
        await flush();
        expect(facts(fixture).chooseConnect).toBe(false);

        await fixture
            .currentPort()
            .emit(
                disconnectedEvent({ request_id: undefined, connection_handle: HANDLE_CONNECTION }),
            );
        await flush();

        expect(scans(fixture)).toHaveLength(1);
    });
});
