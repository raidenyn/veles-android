import { describe, expect, it } from 'vitest';

import { preauthReject } from '../../src/pairing/frames';
import { RELEASE_DELAY_MS } from '../../src/connector/reconnect';
import {
    HANDLE_CONNECTION,
    HANDLE_CONNECTION_2,
    HANDLE_DEVICE,
    HANDLE_DEVICE_2,
    HANDLE_SCAN,
    HANDLE_SCAN_2,
    deviceFoundEvent,
    scanStoppedEvent,
} from './fixtures';
import { TestPhone } from '../session/client-harness';
import {
    ackDisconnect,
    ackSend,
    createTestTrust,
    emitRecord,
    flush,
    nextSend,
    type AppFixture,
} from './session-harness';
import {
    HINT_B,
    NEW_HINT,
    type Posted,
    accept,
    automatic,
    bothExhausted,
    connectPhone,
    connected,
    facts,
    impostor,
    last,
    posted,
    refuse,
    savedHint,
    scanStarted,
    searchTarget,
    skipPosted,
    started,
    tick,
    userFailure,
} from './search-harness';

const DEVICE_3 = 'b000000000000003';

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

/** A search for the first phone, after its saved address did not answer. */
async function searching(options: Parameters<typeof started>[0] = {}): Promise<AppFixture> {
    const fixture = await started(options);
    await connectPhone(fixture);
    await refuse(fixture, last(fixture, 'connect'), 'unreachable');
    await scanStarted(fixture);
    return fixture;
}

const connects = (fixture: AppFixture) => posted(fixture, 'connect');
const tried = (fixture: AppFixture) => last(fixture, 'connect').device_handle;
const listed = (fixture: AppFixture) => fixture.view.last.search.devices;
const entry = (fixture: AppFixture, handle: string) =>
    listed(fixture).find((each) => each.handle === handle);
const choose = async (fixture: AppFixture, handle: string, peerId?: string) => {
    void fixture.app.handleAction({
        type: 'connect',
        deviceHandle: handle,
        ...(peerId === undefined ? {} : { peerId }),
    });
    await flush();
};
const closeSearch = async (fixture: AppFixture) => {
    void fixture.app.handleAction({ type: 'close_search' });
    await flush();
};
const trialFailure = (fixture: AppFixture) => facts(fixture).failure;

/** The host's `connected` for the last try, with the handshake not answered. */
async function linked(fixture: AppFixture, hint?: string): Promise<void> {
    skipPosted(fixture);
    await fixture.currentPort().emit(connected(last(fixture, 'connect'), HANDLE_CONNECTION, hint));
    await flush();
}

describe('automatic tries', () => {
    it('counts a rejected try of a search as failed', async () => {
        const fixture = await searching();
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        await linked(fixture, NEW_HINT);
        const port = fixture.currentPort();
        await ackSend(port, await nextSend(port));
        await emitRecord(port, HANDLE_CONNECTION, preauthReject());
        await flush();
        await ackDisconnect(port, HANDLE_CONNECTION);
        await flush();
        await tick(fixture, 60_000);

        expect(entry(fixture, HANDLE_DEVICE)?.trial).toBe('failed');
        expect(
            connects(fixture).filter((each) => each.device_handle === HANDLE_DEVICE),
        ).toHaveLength(1);
    });

    it('connects a phone at its new address without a choice', async () => {
        const fixture = await searching();
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        expect(tried(fixture)).toBe(HANDLE_DEVICE);

        await accept(fixture, last(fixture, 'connect'), fixture.phone, HANDLE_CONNECTION, NEW_HINT);
        await flush();

        expect(await savedHint(fixture)).toBe(NEW_HINT);
        expect(searchTarget(fixture)).toBeNull();
        expect(posted(fixture, 'stop_scan')).toHaveLength(1);
    });

    it('does the same after three automatic failures', async () => {
        const fixture = await automatic();
        for (const delay of [0, 2_000, 4_000]) {
            await tick(fixture, delay);
            await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        }
        await scanStarted(fixture);
        await found(fixture, HANDLE_DEVICE, NEW_HINT);

        expect(tried(fixture)).toBe(HANDLE_DEVICE);
    });

    it('leaves a wrong phone in the list only', async () => {
        const fixture = await searching();
        const before = trialFailure(fixture);
        await found(fixture);
        await found(fixture, HANDLE_DEVICE_2);
        // The newest is tried first.
        expect(tried(fixture)).toBe(HANDLE_DEVICE);
        await impostor(fixture, last(fixture, 'connect'));

        expect(trialFailure(fixture)).toEqual(before);
        expect(userFailure(fixture)).toMatchObject({ chosen: false });
        expect(entry(fixture, HANDLE_DEVICE)?.trial).toBe('failed');
        expect(tried(fixture)).toBe(HANDLE_DEVICE_2);
        await accept(fixture, last(fixture, 'connect'), fixture.phone, HANDLE_CONNECTION_2);
        expect(facts(fixture).connectionHandle).toBe(HANDLE_CONNECTION_2);
    });

    it('keeps a connected phone untouched during tries', async () => {
        const fixture = await started({ extraPhones: 1, extraHints: [HINT_B] });
        const other = fixture.extra[0];
        await connectPhone(fixture, other.peerId);
        await accept(fixture, last(fixture, 'connect'), other.phone, HANDLE_CONNECTION_2);
        await connectPhone(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        await scanStarted(fixture);
        await found(fixture);
        await impostor(fixture, last(fixture, 'connect'));

        expect(facts(fixture, other.peerId).connectionHandle).toBe(HANDLE_CONNECTION_2);
        expect(
            posted(fixture, 'disconnect').filter(
                (each) =>
                    (each as { connection_handle?: string }).connection_handle ===
                    HANDLE_CONNECTION_2,
            ),
        ).toEqual([]);
    });

    it('passes over the address of another remembered phone', async () => {
        const fixture = await searching({ extraPhones: 1, extraHints: [HINT_B] });
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        await impostor(fixture, last(fixture, 'connect'));
        const count = connects(fixture).length;
        await found(fixture, HANDLE_DEVICE_2, HINT_B);

        expect(connects(fixture)).toHaveLength(count);
        expect(entry(fixture, HANDLE_DEVICE_2)?.trial).toBeNull();
    });

    it('passes over the device that another phone is connecting to', async () => {
        const fixture = await started({ extraPhones: 1 });
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        await scanStarted(fixture);
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        await choose(fixture, HANDLE_DEVICE, fixture.extra[0].peerId);
        await connectPhone(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        const count = connects(fixture).length;
        await flush();

        expect(searchTarget(fixture)).not.toBeNull();
        expect(listed(fixture)).toHaveLength(1);
        expect(connects(fixture)).toHaveLength(count);
    });

    it('keeps the entry while the phone authenticates', async () => {
        const fixture = await searching();
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        await linked(fixture, NEW_HINT);

        expect(listed(fixture)).toHaveLength(1);
        expect(fixture.view.last.search.text).not.toContain('No phone found');
    });

    it('tries the device again for the phone that the user turned to', async () => {
        const fixture = await searching({ extraPhones: 1 });
        const other = fixture.extra[0];
        await found(fixture, HANDLE_DEVICE, NEW_HINT);
        const first = last(fixture, 'connect');
        await connectPhone(fixture, other.peerId);
        await impostor(fixture, first, NEW_HINT);
        expect(connects(fixture).at(-1)).toBe(first);

        await tick(fixture, RELEASE_DELAY_MS);

        expect(connects(fixture).at(-1)).not.toBe(first);
        expect(tried(fixture)).toBe(HANDLE_DEVICE);
        await accept(fixture, last(fixture, 'connect'), other.phone, HANDLE_CONNECTION_2);
        expect(facts(fixture, other.peerId).connectionHandle).toBe(HANDLE_CONNECTION_2);
    });

    it('moves a search with a list to another phone', async () => {
        const fixture = await searching({ extraPhones: 1 });
        await found(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        const count = connects(fixture).length;

        await connectPhone(fixture, fixture.extra[0].peerId);

        expect(connects(fixture)).toHaveLength(count + 1);
    });

    it('keeps the row on Searching during a try', async () => {
        const fixture = await searching();
        await found(fixture);
        expect(facts(fixture)).toMatchObject({ searching: true, connecting: false });

        await closeSearch(fixture);

        expect(facts(fixture)).toMatchObject({ searching: false, connecting: true });
    });

    it('ends the tries when the limit is full', async () => {
        const fixture = await searching();
        await found(fixture);
        await found(fixture, HANDLE_DEVICE_2);
        const count = connects(fixture).length;
        await refuse(fixture, last(fixture, 'connect'), 'connections', 'cap_exceeded');

        expect(facts(fixture).failure).toMatchObject({ scope: 'capacity' });
        expect(connects(fixture)).toHaveLength(count);
    });

    it('connects nothing after the phone is removed during a try', async () => {
        const fixture = await searching();
        await found(fixture);
        await found(fixture, HANDLE_DEVICE_2);
        const request = last(fixture, 'connect');
        const removal = fixture.app.handleAction({
            type: 'remove_phone',
            peerId: fixture.peerId,
        });
        await removal;
        const count = connects(fixture).length;
        skipPosted(fixture);
        await fixture.currentPort().emit(connected(request, HANDLE_CONNECTION));
        await flush();

        expect(posted(fixture, 'disconnect')).toHaveLength(1);
        expect(connects(fixture)).toHaveLength(count);
        expect(fixture.view.last.phones).toEqual([]);
    });

    it('forgets the try with its port', async () => {
        const fixture = await searching();
        await found(fixture);
        await choose(fixture, HANDLE_DEVICE_2);
        const old = fixture.currentPort();
        await old.disconnect();
        await flush();
        await tick(fixture, 1_000);

        expect((fixture.currentPort().posted as Posted[]).map((each) => each.type)).toEqual([
            'hello',
        ]);
    });

    it('connects the last of two choices after the try', async () => {
        const fixture = await searching();
        await found(fixture);
        await found(fixture, HANDLE_DEVICE_2);
        await found(fixture, DEVICE_3);
        const request = last(fixture, 'connect');
        await choose(fixture, HANDLE_DEVICE_2);
        await choose(fixture, DEVICE_3);
        const count = connects(fixture).length;
        await refuse(fixture, request, 'unreachable');

        expect(connects(fixture)).toHaveLength(count + 1);
        expect(tried(fixture)).toBe(DEVICE_3);
        await refuse(fixture, last(fixture, 'connect'), 'resource_in_use');
        expect(userFailure(fixture)).toMatchObject({ chosen: true });
    });

    it('connects a choice although the scan ran out meanwhile', async () => {
        const fixture = await searching();
        await found(fixture);
        await found(fixture, HANDLE_DEVICE_2);
        const request = last(fixture, 'connect');
        await choose(fixture, HANDLE_DEVICE_2);
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: undefined, scan_handle: HANDLE_SCAN }));
        await refuse(fixture, request, 'unreachable');

        expect(tried(fixture)).toBe(HANDLE_DEVICE_2);
    });

    it('drops a choice when the user closes the search', async () => {
        const fixture = await searching();
        await found(fixture);
        await found(fixture, HANDLE_DEVICE_2);
        const request = last(fixture, 'connect');
        await choose(fixture, HANDLE_DEVICE_2);
        await closeSearch(fixture);
        const count = connects(fixture).length;
        await refuse(fixture, request, 'unreachable');

        expect(connects(fixture)).toHaveLength(count);
    });

    it('does not try for an unfinished phone', async () => {
        const fixture = await started({ state: 'pending', hint: undefined });
        await connectPhone(fixture);
        await scanStarted(fixture);
        await found(fixture);

        expect(connects(fixture)).toEqual([]);
    });

    it('tries nothing after Stop search, and again after Search again', async () => {
        const fixture = await searching();
        void fixture.app.handleAction({ type: 'stop_scan', handle: HANDLE_SCAN });
        await flush();
        const stop = last(fixture, 'stop_scan');
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stop.request_id, scan_handle: HANDLE_SCAN }));
        await flush();
        const count = connects(fixture).length;
        void fixture.app.handleAction({ type: 'search' });
        await flush();
        await scanStarted(fixture, HANDLE_SCAN_2);
        expect(connects(fixture)).toHaveLength(count);

        await found(fixture, HANDLE_DEVICE_2, undefined, HANDLE_SCAN_2);

        expect(connects(fixture)).toHaveLength(count + 1);
    });

    it('tries nothing while a pairing chooses', async () => {
        const fixture = await searching();
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        const count = connects(fixture).length;
        await found(fixture);

        expect(connects(fixture)).toHaveLength(count);
    });

    it('tries again in a search that takes over the scan of a check', async () => {
        const fixture = await searching();
        await found(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'radio_off');
        await closeSearch(fixture);
        const stop = last(fixture, 'stop_scan');
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stop.request_id, scan_handle: HANDLE_SCAN }));
        await flush();
        await tick(fixture, 5_000);
        const count = connects(fixture).length;
        // The saved address is gone, so Connect searches; the check's scan is not answered yet.
        await connectPhone(fixture);
        await scanStarted(fixture, HANDLE_SCAN_2);
        expect(connects(fixture)).toHaveLength(count);
        await found(fixture, HANDLE_DEVICE_2, undefined, HANDLE_SCAN_2);

        expect(connects(fixture)).toHaveLength(count + 1);
        expect(tried(fixture)).toBe(HANDLE_DEVICE_2);
    });

    it('shows no banner for a failed try', async () => {
        const fixture = await searching();
        const before = fixture.view.last.error;
        await found(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');

        expect(fixture.view.last.error).toEqual(before);
    });
});

const HANDLE_CONNECTION_3 = 'c000000000000003';
const NEW_B = 'winrt:phone-b-new';

/** Both phones are lost: the first is searched for and the scan runs. */
async function bothLost(): Promise<AppFixture> {
    const fixture = await bothExhausted();
    await scanStarted(fixture);
    return fixture;
}

/** Both are lost, one device is found and it is not the first phone: the second one is tried. */
async function tryingSecond(): Promise<AppFixture> {
    const fixture = await bothLost();
    await found(fixture, HANDLE_DEVICE, NEW_B);
    await impostor(fixture, last(fixture, 'connect'), NEW_B);
    await tick(fixture, RELEASE_DELAY_MS);
    return fixture;
}

const other = (fixture: AppFixture) => fixture.extra[0];

async function acceptSecond(fixture: AppFixture): Promise<void> {
    const request = last(fixture, 'connect');
    await accept(fixture, request, other(fixture).phone, HANDLE_CONNECTION_2, NEW_B);
    await flush();
}

describe('tries for a phone that waits', () => {
    it('connects the other lost phone when the device failed as the first one', async () => {
        const fixture = await bothLost();
        await found(fixture, HANDLE_DEVICE, NEW_B);
        await impostor(fixture, last(fixture, 'connect'), NEW_B);
        const count = connects(fixture).length;
        await tick(fixture, RELEASE_DELAY_MS);
        expect(connects(fixture)).toHaveLength(count + 1);
        expect(tried(fixture)).toBe(HANDLE_DEVICE);
        // During the try, the first phone's panel and row stay.
        expect(entry(fixture, HANDLE_DEVICE)?.trial).toBe('failed');
        expect(fixture.view.last.search.text).toContain('was not among these phones');
        expect(facts(fixture)).toMatchObject({ searching: true, connecting: false });
        expect(facts(fixture, other(fixture).peerId)).toMatchObject({ connecting: true });

        await acceptSecond(fixture);

        const second = other(fixture).peerId;
        expect(facts(fixture, second).connectionHandle).toBe(HANDLE_CONNECTION_2);
        expect(await savedHint(fixture, second)).toBe(NEW_B);
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
        expect(facts(fixture).searching).toBe(true);
        expect(posted(fixture, 'stop_scan')).toEqual([]);
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('goes on to find the first phone', async () => {
        const fixture = await tryingSecond();
        await acceptSecond(fixture);
        await found(fixture, HANDLE_DEVICE_2, NEW_HINT);
        const request = last(fixture, 'connect');
        await accept(fixture, request, fixture.phone, HANDLE_CONNECTION_3, NEW_HINT);
        await flush();

        expect(facts(fixture).connectionHandle).toBe(HANDLE_CONNECTION_3);
        expect(facts(fixture, other(fixture).peerId).connectionHandle).toBe(HANDLE_CONNECTION_2);
        expect(posted(fixture, 'stop_scan')).toHaveLength(1);
    });

    it('tries a device that was found before the phone began to wait', async () => {
        const fixture = await automatic({ extraPhones: 1, extraHints: [HINT_B] });
        await tick(fixture);
        const [first, second] = connects(fixture);
        await refuse(fixture, first, 'unreachable');
        for (const delay of [2_000, 4_000]) {
            await tick(fixture, delay);
            await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        }
        await scanStarted(fixture);
        await found(fixture, HANDLE_DEVICE, NEW_B);
        await impostor(fixture, last(fixture, 'connect'), NEW_B);
        const deviceTries = () =>
            connects(fixture).filter((each) => each.device_handle === HANDLE_DEVICE).length;
        // The second phone's first attempt is still open.
        await tick(fixture, RELEASE_DELAY_MS);
        expect(deviceTries()).toBe(1);
        await refuse(fixture, second, 'unreachable');
        // Its next attempt is planned and not sent yet.
        expect(deviceTries()).toBe(1);
        for (const delay of [2_000, 4_000]) {
            await tick(fixture, delay);
            await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        }
        await tick(fixture, RELEASE_DELAY_MS);

        expect(deviceTries()).toBe(2);
    });

    it('leaves no trace of a failed try on the waiting row', async () => {
        const fixture = await bothLost();
        const second = other(fixture).peerId;
        const before = facts(fixture, second).failure;
        await found(fixture, HANDLE_DEVICE, NEW_B);
        await impostor(fixture, last(fixture, 'connect'), NEW_B);
        await tick(fixture, RELEASE_DELAY_MS);
        await impostor(fixture, last(fixture, 'connect'), NEW_B, HANDLE_CONNECTION_2);
        const count = connects(fixture).length;

        expect(facts(fixture, second).failure).toEqual(before);
        expect(facts(fixture, second).chooseConnect).toBe(true);
        await tick(fixture, 60_000);
        expect(connects(fixture)).toHaveLength(count);
    });

    it('does not try for a phone that the user disconnected', async () => {
        const fixture = await started({ extraPhones: 1, extraHints: [HINT_B] });
        await connectPhone(fixture, other(fixture).peerId);
        const request = last(fixture, 'connect');
        await accept(fixture, request, other(fixture).phone, HANDLE_CONNECTION_2);
        void fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION_2,
        });
        await flush();
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION_2);
        await connectPhone(fixture);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        await scanStarted(fixture);
        await found(fixture, HANDLE_DEVICE, NEW_B);
        await impostor(fixture, last(fixture, 'connect'), NEW_B);
        const count = connects(fixture).length;
        await tick(fixture, RELEASE_DELAY_MS);

        expect(connects(fixture)).toHaveLength(count);
    });

    it('tries nothing after the user closed the search', async () => {
        const fixture = await tryingSecond();
        const request = last(fixture, 'connect');
        await found(fixture, HANDLE_DEVICE_2, NEW_HINT);
        await closeSearch(fixture);
        const count = connects(fixture).length;
        await refuse(fixture, request, 'unreachable');
        await tick(fixture, RELEASE_DELAY_MS);

        expect(connects(fixture)).toHaveLength(count);
    });

    it('ends the tries of all phones when the limit is full', async () => {
        const fixture = await tryingSecond();
        await refuse(fixture, last(fixture, 'connect'), 'connections', 'cap_exceeded');
        const count = connects(fixture).length;
        expect(facts(fixture, other(fixture).peerId).failure).toMatchObject({
            scope: 'capacity',
        });
        await found(fixture, HANDLE_DEVICE_2, NEW_HINT);

        expect(connects(fixture)).toHaveLength(count);
    });

    it('starts no search for a phone that the limit refused after the search closed', async () => {
        const fixture = await tryingSecond();
        const request = last(fixture, 'connect');
        await closeSearch(fixture);
        const stop = last(fixture, 'stop_scan');
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stop.request_id, scan_handle: HANDLE_SCAN }));
        await refuse(fixture, request, 'connections', 'cap_exceeded');
        await tick(fixture, RELEASE_DELAY_MS);

        expect(searchTarget(fixture)).toBeNull();
        expect(posted(fixture, 'start_scan')).toHaveLength(1);
    });

    it('goes back to the search of a refused phone after a pairing closed', async () => {
        const fixture = await bothLost();
        await found(fixture, HANDLE_DEVICE, NEW_B);
        await refuse(fixture, last(fixture, 'connect'), 'connections', 'cap_exceeded');
        void fixture.app.handleAction({ type: 'open_pairing' });
        await flush();
        void fixture.app.handleAction({ type: 'close_pairing' });
        await flush();
        const stop = last(fixture, 'stop_scan');
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stop.request_id, scan_handle: HANDLE_SCAN }));
        await flush();

        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    });

    it('searches for a refused phone after the searched one connected', async () => {
        const fixture = await tryingSecond();
        await refuse(fixture, last(fixture, 'connect'), 'connections', 'cap_exceeded');
        await found(fixture, HANDLE_DEVICE_2, NEW_HINT);
        await choose(fixture, HANDLE_DEVICE_2);
        const request = last(fixture, 'connect');
        await accept(fixture, request, fixture.phone, HANDLE_CONNECTION_2, NEW_HINT);
        await flush();
        const stop = last(fixture, 'stop_scan');
        await fixture
            .currentPort()
            .emit(scanStoppedEvent({ request_id: stop.request_id, scan_handle: HANDLE_SCAN }));
        await flush();

        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: other(fixture).peerId });
    });

    it('drops a choice for a device that became the waiting phone', async () => {
        const fixture = await tryingSecond();
        await choose(fixture, HANDLE_DEVICE);
        expect(entry(fixture, HANDLE_DEVICE)?.trial).toBe('next');
        const count = connects(fixture).length;
        await acceptSecond(fixture);

        expect(connects(fixture)).toHaveLength(count);
        expect(userFailure(fixture)).not.toMatchObject({ chosen: true });
        expect(searchTarget(fixture)).toEqual({ kind: 'phone', peerId: fixture.peerId });
    });

    it('connects a chosen device after the try for the waiting phone failed', async () => {
        const fixture = await tryingSecond();
        await choose(fixture, HANDLE_DEVICE);
        const count = connects(fixture).length;
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        await tick(fixture, RELEASE_DELAY_MS);
        expect(connects(fixture)).toHaveLength(count + 1);
        expect(tried(fixture)).toBe(HANDLE_DEVICE);
        await accept(fixture, last(fixture, 'connect'), fixture.phone, HANDLE_CONNECTION_2);
        await flush();

        expect(facts(fixture).connectionHandle).toBe(HANDLE_CONNECTION_2);
    });

    it('tries nothing during a search for an unfinished phone', async () => {
        const trust = await createTestTrust();
        const unfinished = await TestPhone.create();
        const lost = await TestPhone.create();
        const first = await trust.addPeer(unfinished, { state: 'pending' });
        const second = await trust.addPeer(lost, { state: 'active', hint: HINT_B });
        const fixture = await automatic({ trust, phone: unfinished });
        for (const delay of [0, 2_000]) {
            await tick(fixture, delay);
            await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        }
        await connectPhone(fixture, first);
        await scanStarted(fixture);
        await tick(fixture, 4_000);
        await refuse(fixture, last(fixture, 'connect'), 'unreachable');
        expect(facts(fixture, second).chooseConnect).toBe(true);
        const count = connects(fixture).length;
        await found(fixture, HANDLE_DEVICE, NEW_B);

        expect(connects(fixture)).toHaveLength(count);
    });
});
