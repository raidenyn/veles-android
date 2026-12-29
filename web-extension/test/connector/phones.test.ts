import { describe, expect, it } from 'vitest';

import {
    PhoneStates,
    phoneRows,
    type PhoneFacts,
    type PhoneRow,
    type RowContext,
} from '../../src/connector/phones';
import type { PeerSummary } from '../../src/connector/revocation';
import type { FailureLike } from '../../src/connector/view-model';

const FINGERPRINT = '3D9F 07B2 C41A';

function phone(overrides: Partial<PhoneFacts> = {}): PhoneFacts {
    return {
        peerId: 'peer-1',
        label: 'Pixel 8',
        fingerprint: FINGERPRINT,
        record: 'active',
        failure: null,
        connectionHandle: null,
        sessionFull: false,
        connecting: false,
        reconnecting: false,
        searching: false,
        removing: false,
        chooseConnect: false,
        ...overrides,
    };
}

function context(overrides: Partial<RowContext> = {}): RowContext {
    return {
        ble: true,
        pairing: false,
        windows: false,
        canDisconnect: () => true,
        canRefresh: () => true,
        pullText: () => null,
        sessions: new Map(),
        chosenFailure: null,
        ...overrides,
    };
}

function row(facts: Partial<PhoneFacts> = {}, rows: Partial<RowContext> = {}): PhoneRow {
    return phoneRows([phone(facts)], context(rows))[0];
}

function failure(code: string, stage = code): FailureLike {
    return {
        type: 'error',
        code,
        stage,
        recoverability: 'retryable',
        synthesized: true,
    } as FailureLike;
}

const CONNECTED = { connectionHandle: 'c1', sessionFull: true };

describe('row state', () => {
    it.each<[string, Partial<PhoneFacts>, string]>([
        ['connected', CONNECTED, 'Connected'],
        ['connecting', { connecting: true }, 'Connecting…'],
        ['reconnecting', { reconnecting: true }, 'Reconnecting…'],
        ['searching', { searching: true }, 'Searching…'],
        ['not_connected', {}, 'Not connected'],
        ['unfinished', { record: 'pending' }, 'Setup is not finished'],
        [
            'limited',
            { connectionHandle: 'c1' },
            'Connected without codes. Disconnect and connect again to get codes.',
        ],
    ])('is %s', (state, facts, text) => {
        expect(row(facts)).toMatchObject({ state, stateText: text });
    });
});

describe('row actions', () => {
    const offered = (shown: PhoneRow): string[] =>
        (['connect', 'disconnect', 'refresh', 'remove'] as const).filter(
            (name) => shown[name].visible && shown[name].enabled,
        );

    it.each<[string, Partial<PhoneFacts>, Partial<RowContext>, string[]]>([
        ['connected', CONNECTED, {}, ['disconnect', 'refresh', 'remove']],
        ['pulling', CONNECTED, { canRefresh: () => false }, ['disconnect', 'remove']],
        ['without codes', { connectionHandle: 'c1' }, {}, ['disconnect', 'remove']],
        ['connecting', { connecting: true }, {}, ['remove']],
        ['searched for', { searching: true }, {}, ['remove']],
        ['reconnecting', { reconnecting: true }, {}, ['connect', 'remove']],
        ['unfinished', { record: 'pending' }, {}, ['connect', 'remove']],
        ['idle', {}, {}, ['connect', 'remove']],
        ['while pairing', {}, { pairing: true }, ['remove']],
        ['without a bridge', {}, { ble: false }, ['remove']],
        ['being removed', { ...CONNECTED, removing: true }, {}, []],
    ])('of a phone %s', (_name, facts, rows, expected) => {
        expect(offered(row(facts, rows))).toEqual(expected);
    });

    it('names the phone, with its fingerprint only while another has its name', () => {
        const alone = row();
        expect(
            [alone.connect, alone.disconnect, alone.refresh, alone.remove].map((a) => a.label),
        ).toEqual([
            'Connect Pixel 8',
            'Disconnect Pixel 8',
            'Refresh codes from Pixel 8',
            'Remove Pixel 8',
        ]);
        expect(alone.showFingerprint).toBe(false);

        const two = phoneRows(
            [phone(), phone({ peerId: 'peer-2', fingerprint: 'AAAA BBBB CCCC' })],
            context(),
        );
        expect(two.map((each) => each.showFingerprint)).toEqual([true, true]);
        expect(two[0].remove.label).toBe(`Remove Pixel 8, ${FINGERPRINT}`);
        expect(two[1].remove.label).toBe('Remove Pixel 8, AAAA BBBB CCCC');
    });
});

describe('row note', () => {
    const failed = (
        code: string,
        scope: 'address' | 'phone' | 'capacity' = 'phone',
        inARow = 1,
    ): Partial<PhoneFacts> => ({ failure: { scope, failure: failure(code), inARow } });

    it.each<[string, Partial<PhoneFacts>, Partial<RowContext>, string | null]>([
        ['nothing', {}, {}, null],
        ['a search', { chooseConnect: true }, {}, 'Choose Connect to search for this phone.'],
        [
            'no answer',
            failed('connect_failed', 'address'),
            {},
            'Pixel 8 did not answer. Check that it is near, that Bluetooth is on and that sharing is on in Veles. A phone connects to at most 8 devices at once.',
        ],
        [
            'a failed authentication',
            failed('authentication_failed'),
            {},
            'Pixel 8 could not be verified. Remove it here and pair it again if this happens again.',
        ],
        [
            'a chosen wrong device',
            failed('authentication_failed'),
            { chosenFailure: 'peer-1' },
            'This was not Pixel 8, or it no longer trusts this computer. Choose another device, or remove Pixel 8 here and pair it again.',
        ],
        [
            'an unfinished phone that refuses',
            { ...failed('authentication_failed'), record: 'pending' },
            {},
            'Pixel 8 does not know this computer. Remove it here and pair it again.',
        ],
        [
            'a failed pull',
            failed('pull_failed'),
            {},
            'Pixel 8 gave no usable answer. Connect to it again.',
        ],
        [
            'another failure',
            failed('connect_failed'),
            {},
            'Could not connect to Pixel 8. Try again. A phone connects to at most 8 devices at once.',
        ],
        [
            'no room',
            failed('cap_exceeded', 'capacity'),
            {},
            'There is no room for another connection. Disconnect a phone, then connect Pixel 8 again.',
        ],
        [
            'Bluetooth off',
            {
                failure: {
                    scope: 'phone',
                    failure: failure('scan_failed', 'radio_off'),
                    inARow: 1,
                },
            },
            {},
            'Turn Bluetooth on. This page notices it and connects again.',
        ],
    ])('says %s', (_name, facts, rows, note) => {
        expect(row(facts, rows).note).toBe(note);
    });

    it('adds the Windows hint from the third failure in a row', () => {
        const hint =
            'If this keeps happening, remove Pixel 8 from the Bluetooth devices in Windows settings.';
        const note = (inARow: number, windows: boolean) =>
            row(failed('connect_failed', 'phone', inARow), { windows }).note;
        expect(note(2, true)).not.toContain(hint);
        expect(note(3, true)).toBe(
            `Could not connect to Pixel 8. Try again. A phone connects to at most 8 devices at once. ${hint}`,
        );
        expect(note(3, false)).not.toContain(hint);
    });

    it('counts no failure in a row for a full connection limit', () => {
        const states = new PhoneStates();
        const counts = (['phone', 'phone', 'capacity', 'phone', 'link'] as const).map((scope) => {
            states.fail('peer-1', scope, failure('connect_failed'));
            expect(states.failedAt('peer-1', scope)).toBe(true);
            return states.facts(
                [
                    {
                        installationId: 'peer-1',
                        label: 'Pixel 8',
                        fingerprint: '',
                        state: 'active',
                    } as PeerSummary,
                ],
                () => ({
                    connectionHandle: null,
                    sessionFull: false,
                    connecting: false,
                    reconnecting: false,
                    searching: false,
                    removing: false,
                    chooseConnect: false,
                }),
            )[0].failure?.inARow;
        });

        expect(counts).toEqual([1, 2, 2, 3, 3]);
    });

    it('forgets only a disconnect failure when the link ends', () => {
        const states = new PhoneStates();
        states.fail('peer-1', 'link', failure('timeout'));
        states.linkEnded('peer-1');
        expect(states.failedAt('peer-1', 'link')).toBe(false);

        states.fail('peer-1', 'phone', failure('connect_failed'));
        states.linkEnded('peer-1');
        expect(states.failedAt('peer-1', 'phone')).toBe(true);
    });

    it('shows the pull state of its own session', () => {
        const sessions = new Map([['c1', { removalPending: false }]]);
        expect(
            row(CONNECTED, {
                sessions,
                pullText: (session) => (session === undefined ? null : 'Requesting recent codes…'),
            }).pullText,
        ).toBe('Requesting recent codes…');
    });
});

describe('the renewal after an old link', () => {
    it('is true once for each phone, until the port is forgotten', () => {
        const states = new PhoneStates();
        expect(states.renewOnce('a')).toBe(true);
        expect(states.renewOnce('a')).toBe(false);
        expect(states.renewOnce('b')).toBe(true);
        states.forgetPort();
        expect(states.renewOnce('a')).toBe(true);
    });

    it('starts the record of the cycle anew', () => {
        const states = new PhoneStates();
        states.attempted('a', 'address');
        states.attempted('a', 'address');
        states.renewOnce('a');
        for (let n = 0; n < 3; n += 1) states.attempted('a', 'address');
        expect(states.endCycle('a')).toBe(true);
    });
});

describe('phones that wait for a search', () => {
    it('keeps their order, the one put first at the front', () => {
        const states = new PhoneStates();
        states.wait('a');
        states.wait('b');
        states.wait('c', true);
        states.wait('b', true);

        expect([...states.waiting]).toEqual(['b', 'c', 'a']);
        expect([...states.chooseConnect].sort()).toEqual(['a', 'b', 'c']);
    });

    it('forgets both facts together, and with the port', () => {
        const states = new PhoneStates();
        states.wait('a');
        states.wait('b');
        states.stopWaiting('a');
        expect([...states.waiting, ...states.chooseConnect]).toEqual(['b', 'b']);

        states.forgetPort();
        expect([...states.waiting, ...states.chooseConnect]).toEqual([]);
    });
});
