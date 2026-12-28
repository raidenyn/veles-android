// The device cases about Bluetooth that goes off and comes back, each replayed from a recorded run
// of real devices.
import { describe, expect, it } from 'vitest';

import { RecordedRun } from './recorded-host';
import { act, connects, event, peerOf, shownCodes, states } from './recorded-steps';

const RUNS = 'otp07-follow-up/34c2a40';
const BOTH = ['connected', 'connected'];
const ASKS = 'Turn Bluetooth on';

const page = (run: RecordedRun): string => JSON.stringify(run.fixture.view.last);

/** A moment after the host said that the radio is off. */
const radioOff = (run: RecordedRun): number =>
    run.time({ type: 'error', code: 'scan_failed' }, 1, 'in') + 1000;

describe('Bluetooth off with links', () => {
    it.each([
        ['windows', BOTH],
        // The record has one phone back: the Mac host refused the other one until Retry.
        ['macos', ['connected', 'searching']],
    ])(
        'radio-links: asks for Bluetooth and connects again after it (%s)',
        async (platform, after) => {
            const run = await RecordedRun.start(`${RUNS}/${platform}/radio-off-links`);
            await run.until(radioOff(run));
            expect(page(run)).toContain(ASKS);
            expect(states(run)).not.toContain('connected');
            await run.until(run.time({ type: 'disconnect' }) - 1);
            expect(states(run)).toEqual(after);
            connects(run);
        },
    );

    it('radio-links-long: connects both phones after Retry when it was off for long', async () => {
        const run = await RecordedRun.start(`${RUNS}/macos/radio-off-links-160s`);
        await run.until(radioOff(run));
        expect(page(run)).toContain(ASKS);
        await act(run, run.time({ type: 'hello' }, 2), { type: 'retry' });
        await run.until(run.time({ type: 'disconnect' }) - 1);
        expect(run.fixture.ports).toHaveLength(2);
        expect(states(run)).toEqual(BOTH);
        connects(run);
    });

    it('radio-pull: shows the codes that the phones give after Bluetooth is back', async () => {
        const codes = ['482913', '771204'];
        let peers: string[] = [];
        const run = await RecordedRun.start(`${RUNS}/windows/radio-off-links`, {
            pull: (phone, link) =>
                link === 2
                    ? Uint8Array.from([1, ...event(peers[phone] ?? '', 1, codes[phone] ?? '')])
                    : Uint8Array.of(0),
        });
        peers = [peerOf(run, 0), peerOf(run, 1)];
        await run.until(run.time({ type: 'disconnect' }) - 1);
        expect(shownCodes(run)).toEqual(codes);
    });
});

describe('Bluetooth off during a search', () => {
    it.each(['windows', 'macos'])(
        'radio-search: starts a new search after the return and lists phones (%s)',
        async (platform) => {
            const run = await RecordedRun.start(`${RUNS}/${platform}/radio-off-search`, {
                phoneAt: { 'address-3': 0, 'address-4': 1, 'address-5': 1 },
            });
            await act(run, run.time({ type: 'start_scan' }), { type: 'open_pairing' });
            await run.until(run.time({ type: 'start_scan' }, 2) - 1);
            expect(page(run)).toContain(ASKS);
            await run.until(run.time({ type: 'stop_scan' }) - 1);
            expect(run.fixture.view.last.scanHandle).not.toBeNull();
            expect(run.fixture.view.last.devices.length).toBeGreaterThan(0);
        },
    );

    it('radio-search-panel: keeps the pairing panel open and usable, and closes it', async () => {
        const run = await RecordedRun.start(`${RUNS}/windows/radio-off-search`, {
            phoneAt: { 'address-3': 0, 'address-4': 1 },
        });
        await act(run, run.time({ type: 'start_scan' }), { type: 'open_pairing' });
        await run.until(run.time({ type: 'start_scan' }, 2) - 1);
        expect(run.fixture.view.last.pairing.step).not.toBe('closed');
        await run.until(run.time({ type: 'stop_scan' }) - 1);
        expect(run.fixture.view.last.pairing.step).not.toBe('closed');
        expect(run.fixture.view.last.devices.length).toBeGreaterThan(0);
        await act(run, run.time({ type: 'stop_scan' }), { type: 'close_pairing' });
        await run.until(run.time({ type: 'stop_scan' }) + 500);
        expect(run.fixture.view.last.pairing.step).toBe('closed');
    });
});
