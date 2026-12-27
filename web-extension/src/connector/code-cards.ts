// The stored codes as cards: who sent it, how old it is and how long it stays.

import { MAX_LIFETIME_SECONDS } from '../delivery/event-bounds';
import type { LiveEvent } from '../delivery/history';
import type { OtpEventRecord } from '../delivery/records';
import type { PhoneName } from './phones';
import type { CopyState } from './view-model';

export interface CodeCard {
    key: string;
    phone: string;
    /** Only while two phones have this name. */
    fingerprint: string | null;
    code: string;
    merchant: string | null;
    amount: string;
    age: string;
    left: string;
    copyLabel: string;
    copyResult: string | null;
}

/** How long the phone lets a code live (OTP2-REC-014). */
export const UNKNOWN_PHONE: PhoneName = { label: 'Paired phone', fingerprint: null };
const COPY_RESULTS = {
    copied: 'Copied',
    failed: 'Could not copy. Select the code and copy it yourself.',
} as const;

/** The amount from its integer minor units and scale, without any floating-point number. */
export function formatAmount(magnitude: bigint, scale: number): string {
    const digits = magnitude.toString().padStart(scale + 1, '0');
    if (scale === 0) return digits;
    return `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

function ageText(seconds: number): string {
    return seconds < 60 ? 'just now' : `${Math.floor(seconds / 60)} min ago`;
}

function leftText(seconds: number): string {
    return seconds < 60 ? 'less than a minute left' : `${Math.floor(seconds / 60)} min left`;
}

function amountText(event: OtpEventRecord): string {
    const value = formatAmount(event.amountMagnitude, event.amountScale);
    return event.currency === '' ? value : `${value} ${event.currency}`;
}

function copyText(key: string, copy: CopyState): string | null {
    return copy?.key === key ? COPY_RESULTS[copy.result] : null;
}

/** In the order of `live()`. `names` holds the paired phones by installation id. */
export function codeCards(
    events: readonly LiveEvent[],
    names: ReadonlyMap<string, PhoneName>,
    copy: CopyState,
): CodeCard[] {
    const perPhone = new Map<string, number>();
    for (const { event } of events) {
        const id = event.phoneInstallationId;
        perPhone.set(id, (perPhone.get(id) ?? 0) + 1);
    }
    return events.map(({ event, remainingMillis }) => {
        const key = `${event.phoneInstallationId}:${event.eventId}`;
        const phone = names.get(event.phoneInstallationId) ?? UNKNOWN_PHONE;
        const remaining = Math.floor(remainingMillis / 1_000);
        const age = ageText(Math.max(0, MAX_LIFETIME_SECONDS - remaining));
        const several = (perPhone.get(event.phoneInstallationId) ?? 0) > 1;
        const from = `Copy code from ${fullName(phone)}`;
        return {
            key,
            phone: phone.label,
            fingerprint: phone.fingerprint,
            code: event.code,
            merchant: event.merchant === '' ? null : event.merchant,
            amount: amountText(event),
            age,
            left: leftText(remaining),
            copyLabel: several ? `${from}, ${age}` : from,
            copyResult: copyText(key, copy),
        };
    });
}

/** The name in the accessible names of buttons. */
export function fullName(phone: PhoneName): string {
    return phone.fingerprint === null ? phone.label : `${phone.label}, ${phone.fingerprint}`;
}
