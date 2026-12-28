// The device cases about addresses, each replayed from a recorded run of real devices.
import { describe, expect, it } from 'vitest';

import type { ConnectorAction } from '../../src/connector';
import { RecordType } from '../../src/session/wire';
import { eventBytes } from '../delivery/event-bytes';
import { RecordedRun, handleOf } from './recorded-host';

const GATE_C = 'gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/computers';
const FOLLOW_UP = ['273add6/windows', '34c2a40/macos'];

/** The address that is stored for a phone: 0 is the first one, 1 the second. */
async function savedHint(run: RecordedRun, phone = 0): Promise<string | undefined> {
    const { fixture } = run;
    const peerId = phone === 0 ? fixture.peerId : fixture.extra[phone - 1]?.peerId;
    const peers = await fixture.trust.peers();
    return peers.find((peer) => peer.installationId === peerId)?.platformHint;
}

function row(run: RecordedRun, phone = 0) {
    const { fixture } = run;
    const peerId = phone === 0 ? fixture.peerId : fixture.extra[phone - 1]?.peerId;
    const found = fixture.view.last.phones.find((entry) => entry.peerId === peerId);
    if (found === undefined) throw new Error(`no row for phone ${phone}`);
    return found;
}

const states = (run: RecordedRun): string[] => [row(run, 0).state, row(run, 1).state];

/** Does what the user did, when the recorded page posted what came of it. */
async function act(run: RecordedRun, at: number, action: ConnectorAction): Promise<void> {
    await run.until(at);
    void run.fixture.app.handleAction(action);
}

const connects = (run: RecordedRun): void =>
    expect(run.posts('connect')).toHaveLength(run.recorded({ type: 'connect' }));

describe('stale address', () => {
    it.each(FOLLOW_UP)(
        'stale-address: keeps the address while the tries fail, then stores the new one (%s)',
        async (build) => {
            const run = await RecordedRun.start(`otp07-follow-up/${build}/f4/stale`, {
                phoneAt: { 'address-3': 0 },
            });
            await run.until(run.time({ type: 'connect', platform_hint: 'address-1' }, 3) - 1);
            expect(await savedHint(run)).toBe('address-1');
            await run.until(run.time({ type: 'disconnect' }) - 1);
            expect(await savedHint(run)).toBe('address-3');
            expect(states(run)).toEqual(['connected', 'connected']);
            connects(run);
        },
    );

    it.each(['windows', 'macos'])(
        'made-up-address: tries three times, searches once and stores the found address (%s)',
        async (platform) => {
            const run = await RecordedRun.start(`${GATE_C}/${platform}/stale-address`, {
                phoneAt: { 'address-3': 0 },
            });
            await run.until(run.time({ type: 'disconnect' }) - 1);
            const tries = run
                .posts('connect')
                .filter((message) => message.platform_hint === 'address-1');
            expect(tries).toHaveLength(3);
            expect(run.posts('start_scan')).toHaveLength(1);
            expect(await savedHint(run)).toBe('address-3');
            expect(states(run)).toEqual(['connected', 'connected']);
            connects(run);
        },
    );
});

describe('address that cannot be used', () => {
    it.each(FOLLOW_UP)(
        'unusable-address: shows the failure, then finds the phone and stores its address (%s)',
        async (build) => {
            const run = await RecordedRun.start(`otp07-follow-up/${build}/f4/unusable`, {
                phoneAt: { 'address-3': 0 },
            });
            await run.until(run.time({ type: 'start_scan' }) - 1);
            expect(row(run).note).not.toBeNull();
            expect(row(run).state).not.toBe('connected');
            await run.until(run.time({ type: 'disconnect' }) - 1);
            expect(await savedHint(run)).toBe('address-3');
            expect(states(run)).toEqual(['connected', 'connected']);
            connects(run);
        },
    );
});

describe('one address for two phones', () => {
    it('ambiguous-address: closes the link that proves the other phone and finds both', async () => {
        const run = await RecordedRun.start(`${GATE_C}/windows/ambiguous-address`, {
            hint: 'address-1',
            extraHints: ['address-1'],
            // The first address belongs to the phone that the page does not ask for first.
            phoneAt: { 'address-1': 1, 'address-2': 0 },
        });
        await run.until(run.time({ type: 'disconnect' }, 2) - 1);
        expect(run.posts('disconnect')).toEqual([
            expect.objectContaining({ connection_handle: handleOf('connection-1') }),
        ]);
        expect(await savedHint(run, 0)).toBe('address-2');
        expect(states(run)).toEqual(['connected', 'connected']);
        connects(run);
    });
});

describe('another program holds the service', () => {
    it('service-held: refuses the held phone, keeps the other and connects once it is free', async () => {
        const run = await RecordedRun.start('otp07-follow-up/273add6/windows/service-held', {
            phoneAt: { 'address-1': 0, 'address-2': 1 },
        });
        const phone = run.fixture.peerId;
        await run.until(run.time({ type: 'start_scan' }) - 1);
        expect(row(run).note).toContain('Could not connect to');
        expect(row(run, 1).state).toBe('connected');
        await act(run, run.time({ type: 'stop_scan' }), { type: 'close_search' });
        await act(run, run.time({ type: 'connect' }, 5), { type: 'connect_phone', peerId: phone });
        await act(run, run.time({ type: 'stop_scan' }, 2), { type: 'close_search' });
        await act(run, run.time({ type: 'connect' }, 7), { type: 'connect_phone', peerId: phone });
        await run.until(run.time({ type: 'disconnect' }) - 1);
        expect(states(run)).toEqual(['connected', 'connected']);
        connects(run);
    });
});

interface Absent {
    platform: string;
    link: string;
    phoneAt: Record<string, number>;
    nth: number;
}

describe('phone that is not there', () => {
    it.each<Absent>([
        { platform: 'windows', link: 'connection-1', phoneAt: { 'address-3': 0 }, nth: 3 },
        {
            platform: 'macos',
            link: 'connection-2',
            phoneAt: { 'address-3': 0, 'address-4': 0 },
            nth: 7,
        },
    ])(
        'connect-to-absent-phone: shows the failure and keeps the other phone ($platform)',
        async ({ platform, link, phoneAt, nth }) => {
            const run = await RecordedRun.start(`${GATE_C}/${platform}/connect-to-absent-phone`, {
                phoneAt,
            });
            const connectionHandle = handleOf(link);
            await act(run, run.time({ type: 'disconnect' }), {
                type: 'disconnect',
                connectionHandle,
            });
            const peerId = run.fixture.peerId;
            await act(run, run.time({ type: 'connect' }, nth), { type: 'connect_phone', peerId });
            const searches = platform === 'windows' ? 1 : 2;
            await run.until(run.time({ type: 'start_scan' }, searches) - 1);
            expect(row(run).note).not.toBeNull();
            expect(row(run, 1).state).toBe('connected');
            await run.until(run.end);
            expect(states(run)).toEqual(['connected', 'connected']);
            connects(run);
        },
    );
});

const code = (phoneId: string, n: number, value: string): Uint8Array =>
    Uint8Array.from(
        eventBytes({ phoneId, n, code: value, merchant: 'Shop', lifetimeSeconds: 600 }),
    );

function linkOf(run: RecordedRun, alias: string) {
    const link = run.links.get(handleOf(alias));
    if (link === undefined) throw new Error(`no ${alias}`);
    return link;
}

const shownCodes = (run: RecordedRun): string[] =>
    run.fixture.view.last.codeCards.map((card) => card.code).sort();

describe('one phone fails', () => {
    it.each(FOLLOW_UP)(
        'one-phone-fails: the other phone delivers during the tries and the search (%s)',
        async (build) => {
            const run = await RecordedRun.start(`otp07-follow-up/${build}/f4/stop-app`, {
                phoneAt: { 'address-3': 0 },
            });
            const { fixture } = run;
            const [other] = fixture.extra;
            await run.until(
                run.time({ type: 'message', connection_handle: 'connection-3' }, 1, 'in') + 60_000,
            );
            await linkOf(run, 'connection-3').send(
                RecordType.PUSH_EVENT,
                code(fixture.peerId, 1, '482913'),
            );
            await linkOf(run, 'connection-2').send(
                RecordType.PUSH_EVENT,
                code(other?.peerId ?? '', 1, '771204'),
            );
            const first = run.time({ type: 'disconnect' });
            await run.until(first - 1);
            expect(shownCodes(run)).toEqual(['482913', '771204']);
            await act(run, first, {
                type: 'disconnect',
                connectionHandle: handleOf('connection-3'),
            });
            await act(run, run.time({ type: 'disconnect' }, 2), {
                type: 'disconnect',
                connectionHandle: handleOf('connection-2'),
            });
            await run.until(run.end);
            connects(run);
        },
    );
});
