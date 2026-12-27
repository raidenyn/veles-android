import { describe, expect, it } from 'vitest';

import {
    browserSystem,
    errorMessage,
    guidanceFor,
    type GuidanceContext,
} from '../../src/connector/page-text';
import { noticeText, resetPanel, searchPanel, type FoundDevice } from '../../src/connector/panels';
import type { FailureLike } from '../../src/connector/view-model';

function failure(code: string, stage = code, recoverability = 'retryable'): FailureLike {
    return { type: 'error', code, stage, recoverability, synthesized: true } as FailureLike;
}

const message = (
    code: string,
    stage: string = code,
    context: GuidanceContext = { platform: 'windows' },
): string | undefined => guidanceFor(failure(code, stage), context)?.message;

describe('bridge guidance', () => {
    it.each<[GuidanceContext, string, boolean]>([
        [
            { system: 'windows' },
            'Install the Veles Native Bridge package for Windows, then choose Retry. Your phones stay paired.',
            true,
        ],
        [
            { system: 'macos' },
            'Install the Veles Native Bridge package for macOS, then choose Retry. Your phones stay paired.',
            true,
        ],
        [
            { system: 'other' },
            'The Veles Native Bridge is available for Windows and macOS only.',
            false,
        ],
        [
            { system: 'other', platform: 'macos' },
            'Install the Veles Native Bridge package for macOS, then choose Retry. Your phones stay paired.',
            true,
        ],
    ])('says how to get a missing bridge for %o', (context, text, link) => {
        expect(guidanceFor(failure('missing_host'), context)).toMatchObject({
            message: text,
            installLink: link,
        });
    });

    it('words an outdated and a stopped bridge differently', () => {
        expect(guidanceFor(failure('incompatible_api'), { system: 'windows' })).toMatchObject({
            message:
                'Update the Veles Native Bridge package for Windows, or this extension, then choose Retry. Your phones stay paired.',
            installLink: true,
        });
        expect(message('internal', 'port_closed')).toBe(
            'The Veles Native Bridge stopped. Choose Reconnect to start it again.',
        );
    });

    it.each([
        [
            ['radio_off', 'radio_disabled', 'radio_unknown'],
            'Turn Bluetooth on. This page notices it and connects again.',
        ],
        [
            ['no_adapter', 'adapter_unavailable'],
            'This computer has no Bluetooth adapter that Chrome can use.',
        ],
        [
            ['le_unsupported', 'unsupported'],
            'The Bluetooth adapter of this computer does not support Bluetooth Low Energy.',
        ],
        [
            [
                'access_denied',
                'access_denied_user',
                'access_denied_system',
                'consent_required',
                'disabled_by_user',
                'disabled_by_policy',
                'permission_pending',
            ],
            'Allow Bluetooth access for the Veles Native Bridge in the system settings, then try again.',
        ],
    ])('says what Bluetooth needs at %j', (stages, text) => {
        for (const stage of stages) {
            expect(message('scan_failed', stage), stage).toBe(text);
            expect(errorMessage(failure('connect_failed', stage)), stage).toBe(text);
        }
    });

    it('keeps the macOS permission text on a Mac', () => {
        expect(message('scan_failed', 'access_denied', { platform: 'macos' })).toContain(
            'Privacy & Security > Bluetooth',
        );
    });

    it('gives one general text for a stage it does not know', () => {
        // The button of this guidance is labelled Reconnect.
        const unknown = 'The bridge reported a problem. Choose Reconnect to start it again.';
        expect(message('gatt_failed', 'brand_new_stage')).toBe(unknown);
        expect(errorMessage(failure('gatt_failed', 'brand_new_stage'))).toBe(unknown);
    });

    it.each([
        [{ userAgentData: { platform: 'Windows' } }, 'windows'],
        [{ platform: 'Win32' }, 'windows'],
        [{ platform: 'MacIntel' }, 'macos'],
        [{ userAgentData: { platform: 'macOS' }, platform: 'Win32' }, 'macos'],
        [{ platform: 'Linux x86_64' }, 'other'],
        [{}, 'other'],
    ])('reads the system from %o', (browser, system) => {
        expect(browserSystem(browser)).toBe(system);
    });
});

describe('panels and notices', () => {
    const names = new Map([['peer-1', { label: 'Pixel 8', fingerprint: null }]]);
    const device: FoundDevice = { handle: 'b1', label: 'Pixel', canConnect: true, trial: null };
    const closed = { step: 'closed' } as const;
    const nothing =
        'No phone found yet. Open Veles on the phone, turn sharing on and keep the phone near.';

    it('is closed without a search or a pairing', () => {
        expect(searchPanel(null, false, { pairing: closed, devices: [], names }).open).toBe(false);
    });

    it('asks for the searched phone', () => {
        const panel = (devices: FoundDevice[]) =>
            searchPanel({ kind: 'phone', peerId: 'peer-1' }, true, {
                pairing: closed,
                devices,
                names,
            });
        expect(panel([])).toMatchObject({
            open: true,
            byUser: true,
            title: 'Find Pixel 8',
            text: nothing,
        });
        expect(panel([device])).toMatchObject({
            text: 'Choose Pixel 8 from the list.',
            devices: [device],
        });
    });

    it.each([
        [['trying'], 'Trying the phones nearby to find Pixel 8…'],
        [['failed', 'next'], 'Trying the phones nearby to find Pixel 8…'],
        [
            ['failed', 'failed'],
            'Pixel 8 was not among these phones. Check that sharing is on in Veles, or choose a phone to try it again.',
        ],
        [['failed', null], 'Choose Pixel 8 from the list.'],
    ] as const)('words a search with the tries %o', (trials, text) => {
        const devices = trials.map((trial) => ({ ...device, trial }));
        const target = { kind: 'phone', peerId: 'peer-1' } as const;
        expect(searchPanel(target, true, { pairing: closed, devices, names })).toMatchObject({
            text,
        });
    });

    it.each([
        [{ step: 'choose' } as const, nothing],
        [
            { step: 'code', device: 'Pixel', invalid: false } as const,
            'Type the six digits that the phone shows.',
        ],
        [{ step: 'code', device: 'Pixel', invalid: true } as const, 'Enter exactly six digits.'],
        [{ step: 'running', device: 'Pixel' } as const, 'Pairing…'],
        [
            { step: 'paired', label: 'Pixel 8', fingerprint: '3D9F 07B2 C41A' } as const,
            'Pixel 8 is paired. Check that the phone shows the same fingerprint: 3D9F 07B2 C41A',
        ],
        [
            { step: 'failed' } as const,
            'Pairing did not work. Check that the phone shows a code, remove the phone from the list if it is already there, and try again.',
        ],
    ])('words the pairing step %o', (pairing, text) => {
        expect(searchPanel(null, true, { pairing, devices: [], names })).toMatchObject({
            open: true,
            title: 'Pair a phone',
            text,
        });
    });

    it('words the notices', () => {
        expect(noticeText(null)).toBeNull();
        expect(noticeText({ kind: 'code_expired' })).toBe('This code has expired.');
        expect(noticeText({ kind: 'removal_unconfirmed', label: 'Pixel 8' })).toBe(
            'Pixel 8 is removed here. It may still list this computer: remove this computer on the phone too.',
        );
        expect(noticeText({ kind: 'reset_failed' })).toBe(
            'The pairing data could not be reset. Reload this page and try again.',
        );
    });

    it('offers a reset only for unreadable pairing data', () => {
        expect(resetPanel('ok')).toBeNull();
        expect(resetPanel(undefined)).toBeNull();
        expect(resetPanel('re-pair-required')).toEqual({
            text: 'The pairing data of this computer cannot be read. Reload this page first. If this message stays, reset the pairing data.',
            actionLabel: 'Reset pairing data',
        });
    });
});
