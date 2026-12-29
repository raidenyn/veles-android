// What the page knows about each paired phone, and the row that shows it.

import { fullName } from './code-cards';
import { phoneFailureText } from './page-text';
import type { FailureLike, PullSessionView } from './view-model';
import { shortFingerprint } from './phone-directory';
import type { PeerSummary } from './revocation';

export type SearchTarget = { kind: 'phone'; peerId: string } | { kind: 'pair' };

/** `capacity`: a connection limit is full. `link`: a disconnect was not confirmed. */
export type PhoneFailureScope = 'address' | 'phone' | 'capacity' | 'link';

export interface PhoneFailure {
    scope: PhoneFailureScope;
    failure: FailureLike;
    inARow: number;
}

/** The part of a row that lives in the page, outside the trust store. */
export interface PhoneLive {
    connectionHandle: string | null;
    sessionFull: boolean;
    connecting: boolean;
    reconnecting: boolean;
    searching: boolean;
    removing: boolean;
    /** A search could not start by itself. */
    chooseConnect: boolean;
}

export interface PhoneFacts extends PhoneLive {
    peerId: string;
    label: string;
    fingerprint: string;
    record: string;
    failure: PhoneFailure | null;
}

export class PhoneStates {
    /** The phones that this page does not connect by itself. */
    readonly heldBack = new Set<string>();
    /** The phones whose row says to choose Connect: a search could not start by itself. */
    readonly chooseConnect = new Set<string>();
    /** The phones whose search may start by itself later, the next one first. */
    readonly waiting = new Set<string>();
    private readonly failures = new Map<string, PhoneFailure>();
    private readonly cycles = new Map<string, string[]>();
    private readonly renewed = new Set<string>();

    /** Records what one attempt of the running reconnect cycle failed at. */
    attempted(peerId: string, scope: string): void {
        this.cycles.set(peerId, [...(this.cycles.get(peerId) ?? []), scope]);
    }

    /** Ends the cycle's record; true when each of its three attempts was about the address. */
    endCycle(peerId: string): boolean {
        const scopes = this.cycles.get(peerId) ?? [];
        this.cycles.delete(peerId);
        return scopes.length === 3 && scopes.every((scope) => scope === 'address');
    }

    /** True once for each phone and port; the record of the cycle's attempts then starts anew. */
    renewOnce(peerId: string): boolean {
        if (this.renewed.has(peerId)) return false;
        this.renewed.add(peerId);
        this.endCycle(peerId);
        return true;
    }

    /** The link of this phone is gone, so a disconnect of it is no longer to repeat. */
    linkEnded(peerId: string): void {
        if (this.failedAt(peerId, 'link')) this.failures.delete(peerId);
    }

    /** A port ended: what was about its links, searches and cycles is gone. */
    forgetPort(): void {
        for (const peerId of [...this.failures.keys()]) this.linkEnded(peerId);
        this.chooseConnect.clear();
        this.waiting.clear();
        this.cycles.clear();
        this.renewed.clear();
    }

    /** The row says to choose Connect, and the search may start by itself later. */
    wait(peerId: string, first = false): void {
        this.chooseConnect.add(peerId);
        if (!first) {
            this.waiting.add(peerId);
            return;
        }
        const rest = [...this.waiting].filter((other) => other !== peerId);
        this.waiting.clear();
        for (const each of [peerId, ...rest]) this.waiting.add(each);
    }

    stopWaiting(peerId: string): void {
        this.chooseConnect.delete(peerId);
        this.waiting.delete(peerId);
    }

    fail(peerId: string, scope: PhoneFailureScope, failure: FailureLike): void {
        const counts = scope === 'address' || scope === 'phone';
        const inARow = (this.failures.get(peerId)?.inARow ?? 0) + (counts ? 1 : 0);
        this.failures.set(peerId, { scope, failure, inARow });
    }

    /** Whether the last failure of this phone is of this kind. */
    failedAt(peerId: string, scope: PhoneFailureScope): boolean {
        return this.failures.get(peerId)?.scope === scope;
    }

    succeeded(peerId: string): void {
        this.failures.delete(peerId);
    }

    facts(phones: readonly PeerSummary[], live: (peerId: string) => PhoneLive): PhoneFacts[] {
        return phones.map((phone) => ({
            peerId: phone.installationId,
            label: phone.label,
            fingerprint: shortFingerprint(phone.fingerprint),
            record: phone.state,
            failure: this.failures.get(phone.installationId) ?? null,
            ...live(phone.installationId),
        }));
    }
}

export type PhoneState =
    | 'connected'
    | 'connecting'
    | 'reconnecting'
    | 'searching'
    | 'not_connected'
    | 'unfinished'
    | 'limited';

/** `label` is the accessible name. */
export interface RowAction {
    visible: boolean;
    enabled: boolean;
    label: string;
}

export interface PhoneRow {
    peerId: string;
    name: string;
    fingerprint: string;
    showFingerprint: boolean;
    state: PhoneState;
    stateText: string;
    pullText: string | null;
    note: string | null;
    connectionHandle: string | null;
    connect: RowAction;
    disconnect: RowAction;
    refresh: RowAction;
    remove: RowAction;
}

/** A phone's name, with the fingerprint only while another phone has the same one. */
export interface PhoneName {
    label: string;
    fingerprint: string | null;
}

export function phoneNames(phones: readonly PhoneFacts[]): ReadonlyMap<string, PhoneName> {
    const count = new Map<string, number>();
    for (const phone of phones) count.set(phone.label, (count.get(phone.label) ?? 0) + 1);
    return new Map(
        phones.map((phone) => [
            phone.peerId,
            {
                label: phone.label,
                fingerprint: (count.get(phone.label) ?? 0) > 1 ? phone.fingerprint : null,
            },
        ]),
    );
}

export interface RowContext {
    /** True while the page may start a Bluetooth action. */
    ble: boolean;
    pairing: boolean;
    windows: boolean;
    /** The link of this handle can still be told to disconnect. */
    canDisconnect(handle: string): boolean;
    /** The connected link of this handle can be asked for codes. */
    canRefresh(handle: string): boolean;
    pullText(session: PullSessionView | undefined): string | null;
    sessions: ReadonlyMap<string, PullSessionView>;
    /** The phone whose device the user chose in a search and that failed. */
    chosenFailure: string | null;
}

const STATE_TEXT: Readonly<Record<PhoneState, string>> = {
    connected: 'Connected',
    connecting: 'Connecting…',
    reconnecting: 'Reconnecting…',
    searching: 'Searching…',
    not_connected: 'Not connected',
    unfinished: 'Setup is not finished',
    limited: 'Connected without codes. Disconnect and connect again to get codes.',
};

const WINDOWS_HINT_AFTER = 3;

function phoneState(phone: PhoneFacts): PhoneState {
    if (phone.connecting) return 'connecting';
    if (phone.connectionHandle !== null) return phone.sessionFull ? 'connected' : 'limited';
    if (phone.reconnecting) return 'reconnecting';
    if (phone.searching) return 'searching';
    return phone.record === 'active' ? 'not_connected' : 'unfinished';
}

function failureNote(phone: PhoneFacts, name: string, context: RowContext): string | null {
    if (phone.failure === null) return null;
    return phoneFailureText(name, phone.failure.failure, {
        scope: phone.failure.scope,
        chosen: context.chosenFailure === phone.peerId,
        unfinished: phone.record !== 'active',
    });
}

function windowsHint(phone: PhoneFacts, name: string, context: RowContext): string | null {
    if (!context.windows || (phone.failure?.inARow ?? 0) < WINDOWS_HINT_AFTER) return null;
    return `If this keeps happening, remove ${name} from the Bluetooth devices in Windows settings.`;
}

/** No link and nothing under way: the row offers Connect. */
function isIdle(phone: PhoneFacts): boolean {
    return phone.connectionHandle === null && !phone.connecting && !phone.searching;
}

function rowNote(phone: PhoneFacts, name: string, context: RowContext): string | null {
    const parts = [
        failureNote(phone, name, context),
        // Only while the row offers Connect.
        phone.chooseConnect && isIdle(phone) ? 'Choose Connect to search for this phone.' : null,
        windowsHint(phone, name, context),
    ].filter((part) => part !== null);
    return parts.length === 0 ? null : parts.join(' ');
}

function rowActions(
    phone: PhoneFacts,
    name: string,
    context: RowContext,
): Pick<PhoneRow, 'connect' | 'disconnect' | 'refresh' | 'remove'> {
    const handle = phone.connectionHandle;
    const free = !phone.removing;
    const idle = isIdle(phone);
    return {
        connect: {
            visible: idle,
            enabled: idle && free && context.ble && !context.pairing,
            label: `Connect ${name}`,
        },
        disconnect: {
            visible: handle !== null,
            enabled: handle !== null && free && context.canDisconnect(handle),
            label: `Disconnect ${name}`,
        },
        refresh: {
            visible: handle !== null && phone.sessionFull,
            enabled: handle !== null && free && context.canRefresh(handle),
            label: `Refresh codes from ${name}`,
        },
        remove: { visible: true, enabled: free, label: `Remove ${name}` },
    };
}

export function phoneRows(phones: readonly PhoneFacts[], context: RowContext): PhoneRow[] {
    const names = phoneNames(phones);
    return phones.map((phone) => {
        const own = names.get(phone.peerId) ?? { label: phone.label, fingerprint: null };
        const name = fullName(own);
        const state = phoneState(phone);
        const handle = phone.connectionHandle;
        return {
            peerId: phone.peerId,
            name: phone.label,
            fingerprint: phone.fingerprint,
            showFingerprint: own.fingerprint !== null,
            state,
            stateText: STATE_TEXT[state],
            pullText: context.pullText(handle === null ? undefined : context.sessions.get(handle)),
            note: rowNote(phone, name, context),
            connectionHandle: handle,
            ...rowActions(phone, name, context),
        };
    });
}
