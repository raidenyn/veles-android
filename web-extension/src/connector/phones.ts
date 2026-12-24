// What the page knows about each paired phone, without wording: the view model turns these facts
// into rows.

import type { FailureLike } from './view-model';
import { shortFingerprint } from './phone-directory';
import type { PeerSummary } from './revocation';

export type SearchTarget = { kind: 'phone'; peerId: string } | { kind: 'pair' };

export interface PhoneFailure {
    scope: 'address' | 'phone';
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
    private readonly failures = new Map<string, PhoneFailure>();
    private readonly cycles = new Map<string, string[]>();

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

    /** A port ended: what was about its searches and cycles is gone. */
    forgetPort(): void {
        this.chooseConnect.clear();
        this.cycles.clear();
    }

    fail(peerId: string, scope: PhoneFailure['scope'], failure: FailureLike): void {
        const inARow = (this.failures.get(peerId)?.inARow ?? 0) + 1;
        this.failures.set(peerId, { scope, failure, inARow });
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
