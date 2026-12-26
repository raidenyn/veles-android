// The words for failures: the page-wide guidance, the alert line and the failure of one phone.
// No text holds a code, a merchant, an amount, key material, an installation id or a handle.

import type { FailureLike, Guidance } from './view-model';
import type { PhoneFailureScope } from './phones';

export type System = 'windows' | 'macos' | 'other';

export interface GuidanceContext {
    platform?: 'windows' | 'macos' | null;
    /** The browser's system, used while no bridge has named its own. */
    system?: System;
    macPermissionDenied?: boolean;
}

/** The part of `navigator` that names the system. */
export interface NavigatorSystem {
    platform?: string;
    userAgentData?: { platform?: string };
}

export function browserSystem(browser: NavigatorSystem): System {
    const name = (browser.userAgentData?.platform ?? browser.platform ?? '').toLowerCase();
    if (name.startsWith('win')) return 'windows';
    return name.startsWith('mac') ? 'macos' : 'other';
}

const SYSTEM_NAMES: ReadonlyMap<System, string> = new Map([
    ['windows', 'Windows'],
    ['macos', 'macOS'],
]);

const BRIDGE_STOPPED = 'The Veles Native Bridge stopped. Choose Reconnect to start it again.';
const UNKNOWN_PROBLEM = 'The bridge reported a problem. Choose Reconnect to start it again.';
const BLUETOOTH_OFF = 'Turn Bluetooth on. This page notices it and connects again.';
const NO_ADAPTER = 'This computer has no Bluetooth adapter that Chrome can use.';
const NO_LOW_ENERGY =
    'The Bluetooth adapter of this computer does not support Bluetooth Low Energy.';
const ACCESS_DENIED =
    'Allow Bluetooth access for the Veles Native Bridge in the system settings, then try again.';
const MAC_ACCESS_DENIED =
    'macOS blocked Bluetooth access for the Veles Native Bridge. In System Settings > Privacy & Security > Bluetooth, allow Bluetooth access for the Veles Native Bridge on this Mac, then choose Retry.';

const BLUETOOTH_STAGES: ReadonlyMap<string, string> = new Map([
    ...['radio_off', 'radio_disabled', 'radio_unknown'].map(
        (stage) => [stage, BLUETOOTH_OFF] as const,
    ),
    ...['no_adapter', 'adapter_unavailable'].map((stage) => [stage, NO_ADAPTER] as const),
    ...['le_unsupported', 'unsupported'].map((stage) => [stage, NO_LOW_ENERGY] as const),
    ...[
        'access_denied',
        'access_denied_user',
        'access_denied_system',
        'consent_required',
        'disabled_by_user',
        'disabled_by_policy',
        'permission_pending',
    ].map((stage) => [stage, ACCESS_DENIED] as const),
]);

/** The fields of a guidance that differ between kinds; the rest keeps these defaults. */
function guidance(
    text: Pick<Guidance, 'kind' | 'title' | 'message'> & Partial<Guidance>,
): Guidance {
    return {
        actionLabel: 'Retry',
        canRetry: true,
        bleControlsEnabled: false,
        noAutomaticReplay: false,
        installLink: false,
        ...text,
    };
}

function systemName(context: GuidanceContext): string | undefined {
    return SYSTEM_NAMES.get(context.platform ?? context.system ?? 'other');
}

function incompatibleGuidance(context: GuidanceContext): Guidance {
    const name = systemName(context);
    const bridge =
        name === undefined ? 'Veles Native Bridge' : `Veles Native Bridge package for ${name},`;
    return guidance({
        kind: 'incompatible_api',
        title: 'Update required',
        message: `Update the ${bridge} or this extension, then choose Retry. Your phones stay paired.`,
        installLink: true,
    });
}

function missingHostGuidance(context: GuidanceContext): Guidance {
    const name = systemName(context);
    return guidance({
        kind: 'missing_host',
        title: 'Native bridge not installed',
        message:
            name === undefined
                ? 'The Veles Native Bridge is available for Windows and macOS only.'
                : `Install the Veles Native Bridge package for ${name}, then choose Retry. Your phones stay paired.`,
        installLink: name !== undefined,
    });
}

/** Failures that end one phone's session; the user can connect to it again. */
const SESSION_GUIDANCE: ReadonlyMap<string, Pick<Guidance, 'title' | 'message'>> = new Map([
    [
        'authentication_failed',
        {
            title: 'Could not authenticate',
            message:
                'The phone and this connector could not complete a verified reconnect session. No record was sent or replayed. Choose Connect again, or re-pair the phone if it keeps failing.',
        },
    ],
    [
        'pull_failed',
        { title: 'Could not get recent codes', message: 'Connect to the phone again to retry.' },
    ],
]);

function sessionGuidance(failure: FailureLike): Guidance | null {
    const text = SESSION_GUIDANCE.get(failure.code);
    if (text === undefined) return null;
    return guidance({
        kind: 'retryable',
        ...text,
        bleControlsEnabled: true,
        noAutomaticReplay: true,
    });
}

function macPermissionGuidance(): Guidance {
    return guidance({
        kind: 'macos_permission',
        title: 'Allow Bluetooth access on this Mac',
        message: MAC_ACCESS_DENIED,
        // Retry performs a real scan/access probe, and Search can be used as
        // an explicit probe while this guidance remains sticky.
        bleControlsEnabled: true,
    });
}

function macDenied(failure: FailureLike | null, context: GuidanceContext): boolean {
    if (context.platform !== 'macos') return false;
    if (context.macPermissionDenied === true) return true;
    return failure?.stage === 'access_denied' || failure?.stage === 'permission_pending';
}

function bluetoothGuidance(failure: FailureLike): Guidance | null {
    const message = BLUETOOTH_STAGES.get(failure.stage);
    if (message === undefined) return null;
    return guidance({
        kind: 'bluetooth',
        title: 'Bluetooth is not available',
        message,
        bleControlsEnabled: failure.recoverability === 'retryable',
    });
}

function portClosed(failure: FailureLike): boolean {
    if (failure.code === 'port_closed') return true;
    return failure.code === 'internal' && failure.stage === 'port_closed';
}

function unconfirmed(failure: FailureLike): boolean {
    if (failure.code === 'timeout') return true;
    if (failure.code !== 'send_failed') return false;
    return failure.stage === 'timeout' || failure.stage === 'ambiguous_send';
}

function operationGuidance(failure: FailureLike): Guidance {
    if (portClosed(failure)) {
        return guidance({
            kind: 'port_closed',
            title: 'Native bridge disconnected',
            message: BRIDGE_STOPPED,
            actionLabel: 'Reconnect',
            noAutomaticReplay: true,
        });
    }
    if (unconfirmed(failure)) {
        return guidance({
            kind: failure.code === 'timeout' ? 'timeout' : 'ambiguous_send',
            title: 'Delivery state unknown',
            message:
                'The bridge did not confirm this operation. The request was not replayed automatically. Choose Reconnect or search again; do not assume delivery.',
            actionLabel: 'Reconnect',
            noAutomaticReplay: true,
        });
    }
    if (failure.code === 'cap_exceeded' || failure.code === 'busy') {
        return guidance({
            kind: 'busy',
            title: 'Bridge is busy',
            message:
                'The bridge temporarily has no room for another operation. Wait a moment, then try again.',
            bleControlsEnabled: true,
        });
    }
    const retryable = failure.recoverability === 'retryable';
    return guidance({
        kind: retryable ? 'retryable' : 'fatal',
        title: retryable ? 'Operation failed' : 'Bridge error',
        message: UNKNOWN_PROBLEM,
        bleControlsEnabled: retryable,
        noAutomaticReplay: true,
    });
}

export function guidanceFor(
    failure: FailureLike | null | undefined,
    context: GuidanceContext = {},
): Guidance | null {
    if (failure?.code === 'missing_host') return missingHostGuidance(context);
    if (failure?.code === 'incompatible_api') return incompatibleGuidance(context);
    if (macDenied(failure ?? null, context)) return macPermissionGuidance();
    if (failure === null || failure === undefined) return null;
    return sessionGuidance(failure) ?? bluetoothGuidance(failure) ?? operationGuidance(failure);
}

const MESSAGES: ReadonlyMap<string, string> = new Map([
    ['missing_host', 'The Veles Native Bridge host is not installed or registered.'],
    [
        'incompatible_api',
        'The Veles Native Bridge API version is incompatible with this extension.',
    ],
    ['port_closed', 'The Native Messaging port closed.'],
    ['timeout', 'The bridge did not answer before the request timed out.'],
    ['send_failed', 'The bridge could not send the operation.'],
    ['scan_failed', 'The bridge could not complete the phone search.'],
    ['connect_failed', 'The bridge could not connect to the selected phone.'],
    ['cap_exceeded', 'The bridge or connector is at its operation limit.'],
    ['unknown_handle', 'The selected phone is no longer connected.'],
    ['protocol_violation', 'The bridge sent an unexpected or correlated-invalid message.'],
    ['authentication_failed', 'Could not authenticate — re-pair required.'],
    ['pull_failed', 'A phone gave no usable answer, so its connection was closed.'],
    ['internal', 'The connector encountered an internal bridge error.'],
]);

/** A code whose stage says more than the code. */
const STAGE_MESSAGES: ReadonlyMap<string, string> = new Map([
    [
        'send_failed:ambiguous_send',
        'Delivery could not be confirmed; the request was not replayed.',
    ],
    ['internal:port_closed', 'The Native Messaging port closed.'],
]);

/** The text of the alert line. */
export function errorMessage(failure: FailureLike): string {
    return (
        BLUETOOTH_STAGES.get(failure.stage) ??
        STAGE_MESSAGES.get(`${failure.code}:${failure.stage}`) ??
        MESSAGES.get(failure.code) ??
        UNKNOWN_PROBLEM
    );
}

const PHONE_LIMIT_HINT = 'A phone connects to at most 8 devices at once.';

export interface PhoneFailureContext {
    /** `address`: the phone did not answer at its saved address. */
    scope: PhoneFailureScope;
    /** The user chose this device in a search. */
    chosen: boolean;
    /** The pairing of this phone did not finish. */
    unfinished: boolean;
}

function refusedText(name: string, context: PhoneFailureContext): string {
    if (context.chosen) {
        return `This was not ${name}, or it no longer trusts this computer. Choose another device, or remove ${name} here and pair it again.`;
    }
    if (context.unfinished) {
        return `${name} does not know this computer. Remove it here and pair it again.`;
    }
    return `${name} could not be verified. Remove it here and pair it again if this happens again.`;
}

export function phoneFailureText(
    name: string,
    failure: FailureLike,
    context: PhoneFailureContext,
): string {
    if (context.scope === 'capacity') {
        return `There is no room for another connection. Disconnect a phone, then connect ${name} again.`;
    }
    if (context.scope === 'link') {
        return `${name} did not confirm the disconnect. Disconnect it again.`;
    }
    const bluetooth = BLUETOOTH_STAGES.get(failure.stage);
    if (bluetooth !== undefined) return bluetooth;
    if (failure.code === 'authentication_failed') return refusedText(name, context);
    if (failure.code === 'pull_failed')
        return `${name} gave no usable answer. Connect to it again.`;
    if (context.scope === 'address') {
        return `${name} did not answer. Check that it is near, that Bluetooth is on and that sharing is on in Veles. ${PHONE_LIMIT_HINT}`;
    }
    return `Could not connect to ${name}. Try again. ${PHONE_LIMIT_HINT}`;
}
