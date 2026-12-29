// The device cases about a link, a session or the bridge that ends, each replayed from a recorded
// run of real devices.
import { describe, expect, it } from 'vitest';

import { RecordType } from '../../src/session/wire';
import { RecordedRun, handleOf, type ReplayOptions } from './recorded-host';
import {
    act,
    code,
    connects,
    event,
    linkOf,
    peerOf,
    row,
    savedHint,
    shownCodes,
    states,
} from './recorded-steps';

const RUNS = 'otp07-follow-up';
const WINDOWS = `${RUNS}/273add6/windows`;
/** The stopped phone comes back at another address each time. */
const RESTARTED = { phoneAt: { 'address-3': 0, 'address-4': 0 } };

const BOTH = ['connected', 'connected'];

/** How many of these the page posted on one port. */
const posted = (run: RecordedRun, port: number, type: string): number =>
    ((run.fixture.ports[port - 1]?.posted ?? []) as { type?: string }[]).filter(
        (message) => message.type === type,
    ).length;

const disconnect = (run: RecordedRun, alias: string, nth: number): Promise<void> =>
    act(run, run.time({ type: 'disconnect' }, nth), {
        type: 'disconnect',
        connectionHandle: handleOf(alias),
    });

describe('ended by the user', () => {
    it('after-disconnect: connects no phone that the user disconnected', async () => {
        const run = await RecordedRun.start(`${WINDOWS}/f4/disconnect`);
        await disconnect(run, 'connection-1', 1);
        await disconnect(run, 'connection-2', 2);
        await run.until(run.end + 60_000);
        expect(run.posts('connect')).toHaveLength(2);
        connects(run);
    });

    it('after-shutdown: posts nothing after the shutdown and offers Reconnect', async () => {
        const run = await RecordedRun.start(`${WINDOWS}/f4/shutdown`);
        await act(run, run.time({ type: 'shutdown' }), { type: 'shutdown' });
        await run.until(run.end);
        const count = run.posts().length;
        await run.until(run.end + 60_000);
        expect(run.posts()).toHaveLength(count);
        expect(run.posts().at(-1)?.type).toBe('shutdown');
        expect(run.fixture.ports).toHaveLength(1);
        expect(run.fixture.view.last.controls.reconnect).toMatchObject({
            visible: true,
            enabled: true,
        });
    });

    it('close-shutdown: does nothing until Retry, then connects both phones', async () => {
        const run = await RecordedRun.start(`${WINDOWS}/close/shutdown-1`, RESTARTED);
        await act(run, run.time({ type: 'start_scan' }, 3), { type: 'search' });
        await act(run, run.time({ type: 'connect', device_handle: 'device-2' }, 2), {
            type: 'connect',
            deviceHandle: handleOf('device-2'),
        });
        await act(run, run.time({ type: 'shutdown' }), { type: 'shutdown' });
        const retry = run.time({ type: 'hello' }, 2);
        await run.until(run.time({ type: 'shutdown' }) + 1000);
        const count = run.posts().length;
        await run.until(retry - 1);
        expect(run.posts()).toHaveLength(count);
        expect(run.fixture.ports).toHaveLength(1);
        await act(run, retry, { type: 'retry' });
        await run.until(run.time({ type: 'disconnect' }) - 1);
        expect(run.fixture.ports).toHaveLength(2);
        expect(states(run)).toEqual(BOTH);
    });

    it('reconnect: opens a new port and connects each phone once on it', async () => {
        const run = await RecordedRun.start(`${WINDOWS}/reconnect`);
        await act(run, run.time({ type: 'hello' }, 2), { type: 'retry' });
        await run.until(run.time({ type: 'disconnect' }) - 1);
        expect(run.fixture.ports).toHaveLength(2);
        expect(states(run)).toEqual(BOTH);
        expect(posted(run, 2, 'connect')).toBe(2);
        connects(run);
    });
});

describe('one phone ends', () => {
    it.each([`${WINDOWS}/f4/stop-app`, `${RUNS}/34c2a40/macos/f4/stop-app`])(
        'stop-app: stores the new address and shows both codes (%s)',
        async (record) => {
            const run = await RecordedRun.start(record, { phoneAt: { 'address-3': 0 } });
            await run.until(
                run.time({ type: 'message', connection_handle: 'connection-3' }, 1, 'in') + 60_000,
            );
            await linkOf(run, 'connection-3').send(
                RecordType.PUSH_EVENT,
                code(peerOf(run, 0), 1, '482913'),
            );
            await linkOf(run, 'connection-2').send(
                RecordType.PUSH_EVENT,
                code(peerOf(run, 1), 1, '771204'),
            );
            await run.until(run.time({ type: 'disconnect' }) - 1);
            expect(await savedHint(run)).toBe('address-3');
            expect(shownCodes(run)).toEqual(['482913', '771204']);
            connects(run);
        },
    );

    it('other-fails: connects the phone that came back while the other one is searched for', async () => {
        const again = `connect ${handleOf('device-1')}`;
        const run = await RecordedRun.start(`${WINDOWS}/f4/other-fails`, {
            phoneAt: { 'address-3': 1, 'address-4': 0 },
            // The recorded page asked for this phone again only in a second search.
            answeredAs: { [again]: `connect ${handleOf('device-3')}` },
        });
        await run.until(run.time({ type: 'connect', platform_hint: 'address-1' }, 3));
        expect(row(run, 0).state).not.toBe('connected');
        expect(row(run, 1)).toMatchObject({
            state: 'connected',
            connectionHandle: handleOf('connection-2'),
        });
        // Before the first phone shares again.
        await run.until(
            run.time({ type: 'device_found', device_handle: 'device-2' }, 1, 'in') - 1000,
        );
        expect(states(run)).toEqual(['searching', 'connected']);
        expect(await savedHint(run, 1)).toBe('address-3');
        // The second disconnect is the first one that the user made.
        await run.until(run.time({ type: 'disconnect' }, 2) - 1);
        expect(states(run)).toEqual(BOTH);
        expect(run.posts('start_scan')).toHaveLength(1);
    });
});

describe('the bridge ends', () => {
    it.each<[string, string, ReplayOptions]>([
        [
            'windows',
            `${WINDOWS}/f4/kill-host`,
            // One phone starts without an address.
            {
                hint: undefined,
                extraHints: ['address-1'],
                phoneAt: { 'address-1': 1, 'address-2': 0 },
            },
        ],
        ['macos', `${RUNS}/34c2a40/macos/f4/kill-host`, {}],
    ])(
        'kill-host: says that the bridge ended and connects both on a new one (%s)',
        async (_platform, record, options) => {
            const run = await RecordedRun.start(record, options);
            const ended = run.time({ type: 'hello' }, 2) - 1000;
            await run.until(ended + 500);
            expect(run.fixture.view.last.hostStatusText).toBe('Bridge disconnected');
            expect(run.fixture.ports).toHaveLength(1);
            await run.until(run.time({ type: 'disconnect' }) - 1);
            expect(run.fixture.ports).toHaveLength(2);
            expect(states(run)).toEqual(BOTH);
        },
    );

    it.each([
        // The connect to the first phone was still open when the bridge was killed.
        ['kill-open', ['connect address-1']],
        ['kill-scheduled', []],
    ])(
        '%s: repeats nothing on the ended port and connects both phones on the next',
        async (name, staysOpen) => {
            const run = await RecordedRun.start(`${RUNS}/34c2a40/windows/f4/${name}`, {
                phoneAt: { 'address-3': 0 },
                staysOpen,
            });
            await run.until(run.time({ type: 'hello' }, 2));
            expect(posted(run, 1, 'connect')).toBe(4);
            await run.until(run.time({ type: 'disconnect' }) - 1);
            expect(posted(run, 1, 'connect')).toBe(4);
            expect(states(run)).toEqual(BOTH);
            connects(run);
        },
    );

    it('close-host-killed: connects both phones on the new port', async () => {
        const run = await RecordedRun.start(`${WINDOWS}/close/killhost-1`, RESTARTED);
        await act(run, run.time({ type: 'start_scan' }, 3), { type: 'search' });
        await act(run, run.time({ type: 'connect', device_handle: 'device-1' }, 2), {
            type: 'connect',
            deviceHandle: handleOf('device-1'),
        });
        await run.until(run.time({ type: 'disconnect' }) - 1);
        expect(run.fixture.ports).toHaveLength(2);
        expect(states(run)).toEqual(BOTH);
    });

    it('close-port: posts nothing on the closed port and connects both on the new one', async () => {
        const run = await RecordedRun.start(`${WINDOWS}/close/closeport-2`, RESTARTED);
        await act(run, run.time({ type: 'start_scan' }, 3), { type: 'search' });
        await act(run, run.time({ type: 'connect', device_handle: 'device-1' }, 2), {
            type: 'connect',
            deviceHandle: handleOf('device-1'),
        });
        await run.until(run.time({ type: 'hello' }, 2) - 1);
        const count = run.fixture.ports[0]?.posted.length;
        await run.until(run.time({ type: 'disconnect' }) - 1);
        expect(run.fixture.ports[0]?.posted).toHaveLength(count ?? 0);
        expect(states(run)).toEqual(BOTH);
    });
});

/** Holds back one code of a phone, so that it can arrive in the turn in which the port ends. */
async function heldCode(run: RecordedRun, alias: string, value: Uint8Array): Promise<unknown> {
    const [port] = run.fixture.ports;
    if (port === undefined) throw new Error('no port');
    const emit = port.emit.bind(port);
    let held: unknown;
    port.emit = (message) => {
        held = message;
        return Promise.resolve();
    };
    await linkOf(run, alias).send(RecordType.PUSH_EVENT, value);
    port.emit = emit;
    return held;
}

const rows = (run: RecordedRun): string => JSON.stringify(run.fixture.view.last.phones);

describe('events that come too late', () => {
    it('late-events: ignores what the ended port still sends', async () => {
        let late: number[] | null = null;
        const run = await RecordedRun.start(`${RUNS}/34c2a40/macos/f5`, {
            pull: (phone) =>
                phone === 0 && late !== null ? Uint8Array.from([1, ...late]) : Uint8Array.of(0),
        });
        await act(run, run.time({ type: 'start_scan' }), { type: 'search' });
        await act(run, run.time({ type: 'stop_scan' }), { type: 'close_search' });
        await disconnect(run, 'connection-1', 1);
        await act(run, run.time({ type: 'connect' }, 5), {
            type: 'connect_phone',
            peerId: peerOf(run),
        });
        await act(run, run.time({ type: 'connect', device_handle: 'device-1' }), {
            type: 'connect',
            deviceHandle: handleOf('device-1'),
        });
        const closed = run.time({ type: 'hello' }, 2) - 1000;
        await run.until(closed - 1);
        const [first] = run.fixture.ports;
        const message = await heldCode(run, 'connection-3', code(peerOf(run), 7, '482913'));
        late = event(peerOf(run), 7, '482913');
        await first?.emitThenDisconnect(message, 'Native host has exited.');
        await run.until(closed + 10_000);
        await first?.emit(message);
        await run.until(closed + 40_000);
        expect(run.fixture.view.last.error).toBeNull();
        expect(shownCodes(run)).toEqual(['482913']);
        expect(states(run)).toEqual(BOTH);

        const before = { rows: rows(run), codes: shownCodes(run), posts: run.posts().length };
        const old = run.delivered.filter((entry) => entry.port === 1);
        for (const entry of old) await first?.emit(entry.message);
        await run.until(closed + 41_000);
        expect({ rows: rows(run), codes: shownCodes(run), posts: run.posts().length }).toEqual(
            before,
        );

        // One message of the first port comes through the second one.
        const stray = old.find((entry) => entry.message.type === 'message');
        await run.fixture.ports[1]?.emit(stray?.message);
        await run.until(closed + 42_000);
        expect(run.fixture.view.last.error?.code).toBe('protocol_violation');
        await act(run, run.time({ type: 'hello' }, 3), { type: 'retry' });
        await run.until(run.time({ type: 'disconnect' }, 2) - 1);
        expect(run.fixture.ports).toHaveLength(3);
        expect(states(run)).toEqual(BOTH);
    });
});
