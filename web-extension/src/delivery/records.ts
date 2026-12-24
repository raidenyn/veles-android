import { SessionReject } from '../session/reject';
import { bytes, hex } from '../trust/model';

/** One strictly decoded OTP event (OTP2-REC-030). */
export interface OtpEventRecord {
    phoneInstallationId: string;
    eventId: string;
    /** u64: kept as `bigint` so no precision is lost above 2^53. */
    receiptEpochSeconds: bigint;
    remainingLifetime: number;
    code: string;
    merchant: string;
    /** u64 minor units: kept as `bigint`. */
    amountMagnitude: bigint;
    amountScale: number;
    currency: string;
}

/** A `phone_policy_state` record (OTP2-REC-031). */
export interface PolicyState {
    policy: 0 | 1 | 2;
    interactive: boolean;
    unlocked: boolean;
    eligible: boolean;
    responseToPull: boolean;
}

const INSTALLATION_ID_BYTES = 16;
const EVENT_ID_BYTES = 16;
const MAX_LIFETIME_SECONDS = 600;
const MAX_CODE_BYTES = 16;
const MAX_MERCHANT_BYTES = 64;
const MAX_AMOUNT_SCALE = 8;
const CURRENCY_BYTES = 3;
const MAX_PULL_EVENTS = 5;
const POLICY_UNLOCKED_ONLY = 0;
const POLICY_DISPLAY_ON = 1;
const POLICY_ALWAYS = 2;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Every rejection carries no record byte; the engine ends the session on it. */
function reject(): never {
    throw new SessionReject();
}

class Cursor {
    private offset = 0;

    constructor(private readonly value: Uint8Array) {}

    u8(): number {
        if (this.remaining() < 1) reject();
        return this.value[this.offset++] ?? 0;
    }

    u16(): number {
        return (this.u8() << 8) | this.u8();
    }

    u32(): number {
        let result = 0;
        for (let index = 0; index < 4; index += 1) result = result * 256 + this.u8();
        return result;
    }

    u64(): bigint {
        let result = 0n;
        for (let index = 0; index < 8; index += 1) result = (result << 8n) | BigInt(this.u8());
        return result;
    }

    take(size: number): Uint8Array {
        if (this.remaining() < size) reject();
        return this.value.slice(this.offset, (this.offset += size));
    }

    remaining(): number {
        return this.value.length - this.offset;
    }

    end(): void {
        if (this.remaining() !== 0) reject();
    }
}

function decodeText(value: Uint8Array, max: number, allowEmpty: boolean): string {
    if (value.length > max || (!allowEmpty && value.length === 0)) reject();
    let text: string;
    try {
        text = utf8.decode(value);
    } catch {
        reject();
    }
    if (Array.from(text).some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)) {
        reject();
    }
    return text;
}

function decodeCurrency(value: Uint8Array): string {
    if (value.length !== CURRENCY_BYTES) reject();
    const text = String.fromCharCode(...value);
    if (!/^[A-Z]{3}$/.test(text)) reject();
    return text;
}

function readEvent(cursor: Cursor, phoneId: string): OtpEventRecord {
    const phoneInstallationId = hex(cursor.take(INSTALLATION_ID_BYTES));
    if (phoneInstallationId !== phoneId) reject();
    const eventId = hex(cursor.take(EVENT_ID_BYTES));
    const receiptEpochSeconds = cursor.u64();
    const remainingLifetime = cursor.u32();
    if (remainingLifetime > MAX_LIFETIME_SECONDS) reject();
    const code = decodeText(cursor.take(cursor.u16()), MAX_CODE_BYTES, false);
    const merchant = decodeText(cursor.take(cursor.u16()), MAX_MERCHANT_BYTES, true);
    const amountMagnitude = cursor.u64();
    const amountScale = cursor.u8();
    if (amountScale > MAX_AMOUNT_SCALE) reject();
    const currency = decodeCurrency(cursor.take(CURRENCY_BYTES));
    return {
        phoneInstallationId,
        eventId,
        receiptEpochSeconds,
        remainingLifetime,
        code,
        merchant,
        amountMagnitude,
        amountScale,
        currency,
    };
}

/** One `push_event` body from the authenticated phone [phoneId]. */
export function decodeOtpEvent(body: Uint8Array, phoneId: string): OtpEventRecord {
    const cursor = new Cursor(body);
    const event = readEvent(cursor, phoneId);
    cursor.end();
    return event;
}

/**
 * A whole `pull_events` body with 0..5 events. The count must match the payload exactly and no
 * event id may repeat; any violation rejects the record before the caller uses one event.
 */
export function decodePullEvents(body: Uint8Array, phoneId: string): OtpEventRecord[] {
    const cursor = new Cursor(body);
    const count = cursor.u8();
    if (count > MAX_PULL_EVENTS) reject();
    const events: OtpEventRecord[] = [];
    const eventIds = new Set<string>();
    for (let index = 0; index < count; index += 1) {
        const event = readEvent(cursor, phoneId);
        if (eventIds.has(event.eventId)) reject();
        eventIds.add(event.eventId);
        events.push(event);
    }
    cursor.end();
    return events;
}

/** The eligible flag must equal the policy evaluated over the observed bits. */
export function decodePolicyState(body: Uint8Array): PolicyState {
    const cursor = new Cursor(body);
    const policy = cursor.u8();
    const flags = cursor.u8();
    cursor.end();
    if (policy > POLICY_ALWAYS || (flags & 0xf0) !== 0) reject();
    const interactive = (flags & 0x01) !== 0;
    const unlocked = (flags & 0x02) !== 0;
    const eligible = (flags & 0x04) !== 0;
    const allowed =
        policy === POLICY_UNLOCKED_ONLY
            ? interactive && unlocked
            : policy === POLICY_DISPLAY_ON
              ? interactive
              : true;
    if (eligible !== allowed) reject();
    return {
        policy: policy as PolicyState['policy'],
        interactive,
        unlocked,
        eligible,
        responseToPull: (flags & 0x08) !== 0,
    };
}

export function encodeEventAck(phoneId: string, eventId: string): Uint8Array {
    const body = new Uint8Array(INSTALLATION_ID_BYTES + EVENT_ID_BYTES);
    body.set(bytes(phoneId, INSTALLATION_ID_BYTES));
    body.set(bytes(eventId, EVENT_ID_BYTES), INSTALLATION_ID_BYTES);
    return body;
}
