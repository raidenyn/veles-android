// What a failed connect affects (design D4): the saved address, a link the host still holds, the
// computer's Bluetooth, this phone, or the bridge itself.

import type { FailureLike } from './view-model';

export type FailureScope = 'address' | 'occupied' | 'bluetooth' | 'phone' | 'capacity' | 'bridge';

const ADDRESS_STAGES: ReadonlySet<string> = new Set([
    'device_lookup',
    'unreachable',
    'device_not_connected',
    'gatt_connect',
    'setup_timeout',
]);

/** A radio that is off or missing: time, or the user, can bring it back. */
const RADIO_STAGES: ReadonlySet<string> = new Set([
    'radio_off',
    'radio_disabled',
    'radio_unknown',
    'no_adapter',
    'adapter_unavailable',
]);

const BLUETOOTH_STAGES: ReadonlySet<string> = new Set([
    ...RADIO_STAGES,
    'le_unsupported',
    'unsupported',
    'access_denied',
    'access_denied_user',
    'access_denied_system',
    'consent_required',
    'disabled_by_user',
    'disabled_by_policy',
    'permission_pending',
]);

/**
 * Windows says `access_denied` when it refuses one phone's GATT link. macOS says it for the
 * permission of the whole computer, and there it stays as it is.
 */
export function linkFailure(failure: FailureLike, platform: string | undefined): FailureLike {
    const { code, stage } = failure;
    if (platform !== 'windows' || code !== 'connect_failed' || stage !== 'access_denied') {
        return failure;
    }
    return { ...failure, stage: 'link_denied' };
}

/** Also the failure of a scan: it says the same about the computer. */
export function isBluetoothFailure(failure: FailureLike | null): boolean {
    if (failure === null) return false;
    const { code, stage } = failure;
    return (code === 'connect_failed' || code === 'scan_failed') && BLUETOOTH_STAGES.has(stage);
}

/** A Bluetooth failure that may end by itself, so the page looks again. */
export function isRadioFailure(failure: FailureLike | null): boolean {
    return isBluetoothFailure(failure) && RADIO_STAGES.has(failure?.stage ?? '');
}

function connectFailedScope(failure: FailureLike): FailureScope {
    if (isBluetoothFailure(failure)) return 'bluetooth';
    return ADDRESS_STAGES.has(failure.stage) ? 'address' : 'phone';
}

export function connectFailureScope(
    failure: FailureLike,
    target: 'address' | 'device',
): FailureScope {
    switch (failure.code) {
        case 'connect_failed':
            return connectFailedScope(failure);
        case 'cap_exceeded':
            return 'capacity';
        case 'scan_failed':
            return isBluetoothFailure(failure) ? 'bluetooth' : 'bridge';
        case 'invalid_request':
            // The host cannot read this address.
            return failure.stage === 'unsupported_target' ? 'address' : 'bridge';
        case 'busy':
            return failure.stage === 'already_connected' ? 'occupied' : 'bridge';
        case 'unknown_handle':
            return target === 'device' ? 'phone' : 'bridge';
        case 'timeout':
        case 'authentication_failed':
        case 'pull_failed':
            return 'phone';
        default:
            return 'bridge';
    }
}
