// The panels and messages of the page that are not about one row or card.

import { fullName } from './code-cards';
import type { PairingView } from './pairing-flow';
import type { PhoneName, SearchTarget } from './phones';
import type { TrustStatus } from './revocation';
import type { TrialState } from './search-trials';
import type { Notice } from './view-model';

export interface FoundDevice {
    handle: string;
    label: string;
    canConnect: boolean;
    /** What the page does with the device of a search by itself. */
    trial: TrialState | null;
}

export interface SearchPanel {
    open: boolean;
    byUser: boolean;
    /** The name of the phone that is searched for; null while pairing or closed. */
    phone: string | null;
    title: string;
    text: string;
    devices: FoundDevice[];
}

export interface ResetPanel {
    text: string;
    actionLabel: string;
}

const NOTHING_FOUND =
    'No phone found yet. Open Veles on the phone, turn sharing on and keep the phone near.';

const CLOSED: SearchPanel = {
    open: false,
    byUser: false,
    phone: null,
    title: '',
    text: '',
    devices: [],
};

export interface PanelContext {
    pairing: PairingView;
    devices: FoundDevice[];
    names: ReadonlyMap<string, PhoneName>;
}

function pairingText(pairing: PairingView, found: number): string {
    switch (pairing.step) {
        case 'closed':
        case 'choose':
            return found === 0 ? NOTHING_FOUND : 'Choose the phone from the list.';
        case 'code':
            return pairing.invalid
                ? 'Enter exactly six digits.'
                : 'Type the six digits that the phone shows.';
        case 'running':
            return 'Pairing…';
        case 'paired':
            return `${pairing.label} is paired. Check that the phone shows the same fingerprint: ${pairing.fingerprint}`;
        case 'failed':
            return 'Pairing did not work. Check that the phone shows a code, remove the phone from the list if it is already there, and try again.';
    }
}

function pairingPanel(byUser: boolean, context: PanelContext): SearchPanel {
    const choosing = context.pairing.step === 'choose' || context.pairing.step === 'code';
    return {
        open: true,
        byUser,
        phone: null,
        title: 'Pair a phone',
        text: pairingText(context.pairing, context.devices.length),
        devices: choosing ? context.devices : [],
    };
}

function searchText(name: string, devices: readonly FoundDevice[]): string {
    if (devices.length === 0) return NOTHING_FOUND;
    if (devices.some((each) => each.trial === 'trying' || each.trial === 'next')) {
        return `Trying the phones nearby to find ${name}…`;
    }
    if (devices.every((each) => each.trial === 'failed')) {
        return `${name} was not among these phones. Check that sharing is on in Veles, or choose a phone to try it again.`;
    }
    return `Choose ${name} from the list.`;
}

export function searchPanel(
    target: SearchTarget | null,
    byUser: boolean,
    context: PanelContext,
): SearchPanel {
    if (context.pairing.step !== 'closed' || target?.kind === 'pair') {
        return pairingPanel(byUser, context);
    }
    if (target === null) return CLOSED;
    const phone = context.names.get(target.peerId);
    const name = phone === undefined ? 'the phone' : fullName(phone);
    return {
        open: true,
        byUser,
        phone: name,
        title: `Find ${name}`,
        text: searchText(name, context.devices),
        devices: context.devices,
    };
}

export function resetPanel(status: TrustStatus | undefined): ResetPanel | null {
    if (status !== 're-pair-required') return null;
    return {
        text: 'The pairing data of this computer cannot be read. Reload this page first. If this message stays, reset the pairing data.',
        actionLabel: 'Reset pairing data',
    };
}

export function noticeText(notice: Notice | null): string | null {
    switch (notice?.kind) {
        case undefined:
            return null;
        case 'code_expired':
            return 'This code has expired.';
        case 'removal_unconfirmed':
            return `${notice.label} is removed here. It may still list this computer: remove this computer on the phone too.`;
        case 'reset_failed':
            return 'The pairing data could not be reset. Reload this page and try again.';
        case 'setting_not_saved':
            return notice.on
                ? 'Automatic copy stays off: the setting could not be saved. Try again.'
                : 'Automatic copy is off on this page, but the setting could not be saved. It may be on again after a reload.';
    }
}
