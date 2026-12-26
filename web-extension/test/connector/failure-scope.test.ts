import { describe, expect, it } from 'vitest';

import {
    connectFailureScope,
    isRadioFailure,
    isBluetoothFailure,
    linkFailure,
} from '../../src/connector/failure-scope';
import type { ConnectorFailure, ConnectorFailureCode } from '../../src/connector/errors';

const failure = (code: ConnectorFailureCode, stage: string): ConnectorFailure => ({
    type: 'error',
    code,
    recoverability: 'retryable',
    stage,
    synthesized: true,
});

const ADDRESS_STAGES = [
    'device_lookup',
    'unreachable',
    'device_not_connected',
    'gatt_connect',
    'setup_timeout',
];
const BLUETOOTH_STAGES = [
    'radio_off',
    'radio_disabled',
    'radio_unknown',
    'no_adapter',
    'adapter_unavailable',
    'le_unsupported',
    'unsupported',
    'access_denied',
    'access_denied_user',
    'access_denied_system',
    'consent_required',
    'disabled_by_user',
    'disabled_by_policy',
    'permission_pending',
];

describe('connectFailureScope', () => {
    it.each([
        ...ADDRESS_STAGES.map((stage) => ['connect_failed', stage, 'address'] as const),
        ['invalid_request', 'unsupported_target', 'address'] as const,
        ['busy', 'already_connected', 'occupied'] as const,
        ...BLUETOOTH_STAGES.map((stage) => ['connect_failed', stage, 'bluetooth'] as const),
        ...BLUETOOTH_STAGES.map((stage) => ['scan_failed', stage, 'bluetooth'] as const),
        ['connect_failed', 'resource_in_use', 'phone'] as const,
        ['connect_failed', 'some_new_stage', 'phone'] as const,
        ['authentication_failed', 'authentication', 'phone'] as const,
        ['pull_failed', 'pull', 'phone'] as const,
        ['busy', 'other', 'bridge'] as const,
        ['invalid_request', 'other', 'bridge'] as const,
        ['timeout', 'connections', 'phone'] as const,
        ['timeout', 'requests', 'phone'] as const,
        ['timeout', 'cap_exceeded', 'phone'] as const,
        ['cap_exceeded', 'connections', 'capacity'] as const,
        ['cap_exceeded', 'requests', 'capacity'] as const,
        ['cap_exceeded', 'cap_exceeded', 'capacity'] as const,
        ['send_failed', 'post', 'bridge'] as const,
        ['internal', 'port_closed', 'bridge'] as const,
        ['protocol_violation', 'envelope', 'bridge'] as const,
        ['scan_failed', 'start', 'bridge'] as const,
    ])('%s at %s is scope %s', (code, stage, scope) => {
        expect(connectFailureScope(failure(code, stage), 'address')).toBe(scope);
        expect(connectFailureScope(failure(code, stage), 'device')).toBe(scope);
    });

    it('puts an unknown handle on the found phone, and on the bridge for an address', () => {
        const unknown = failure('unknown_handle', 'device_handle');

        expect(connectFailureScope(unknown, 'device')).toBe('phone');
        expect(connectFailureScope(unknown, 'address')).toBe('bridge');
    });
});

describe('isBluetoothFailure', () => {
    it('is true for both failed operations at a Bluetooth stage only', () => {
        expect(isBluetoothFailure(failure('scan_failed', 'radio_off'))).toBe(true);
        expect(isBluetoothFailure(failure('connect_failed', 'access_denied'))).toBe(true);
        expect(isBluetoothFailure(failure('connect_failed', 'unreachable'))).toBe(false);
        expect(isBluetoothFailure(failure('internal', 'radio_off'))).toBe(false);
        expect(isBluetoothFailure(null)).toBe(false);
    });
});

describe('linkFailure', () => {
    it('takes a Windows access_denied of a connect as the link of that phone', () => {
        const denied = failure('connect_failed', 'access_denied');

        expect(connectFailureScope(linkFailure(denied, 'windows'), 'address')).toBe('phone');
    });

    it.each([
        ['macos', 'connect_failed', 'access_denied'],
        ['windows', 'scan_failed', 'access_denied'],
        ['windows', 'connect_failed', 'access_denied_system'],
    ])('leaves a %s %s %s about the computer', (platform, code, stage) => {
        const given = failure(code as ConnectorFailureCode, stage);

        expect(linkFailure(given, platform)).toBe(given);
    });
});

describe('isRadioFailure', () => {
    it.each(['radio_off', 'radio_disabled', 'radio_unknown', 'no_adapter', 'adapter_unavailable'])(
        'is true for a failed scan or connect at %s',
        (stage) => {
            expect(isRadioFailure(failure('scan_failed', stage))).toBe(true);
            expect(isRadioFailure(failure('connect_failed', stage))).toBe(true);
        },
    );

    it.each([
        ['scan_failed', 'access_denied'],
        ['connect_failed', 'permission_pending'],
        ['connect_failed', 'le_unsupported'],
        ['busy', 'radio_off'],
    ] as const)('is false for %s at %s', (code, stage) => {
        expect(isRadioFailure(failure(code, stage))).toBe(false);
    });

    it('is false for no failure', () => {
        expect(isRadioFailure(null)).toBe(false);
    });
});
