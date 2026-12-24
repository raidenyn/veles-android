// The stored form of the recent codes in `chrome.storage.session`. The connector page writes it and
// the service worker sweeps it, so this is the only module that knows the format.

import {
    CURRENCY,
    MAX_AMOUNT_SCALE,
    MAX_CODE_BYTES,
    MAX_EVENTS,
    MAX_LIFETIME_SECONDS,
    MAX_MERCHANT_BYTES,
    hasControlCharacter,
} from './event-bounds';
import type { OtpEventRecord } from './records';

/** Also the name of the Web Lock that guards every read-change-write. */
export const HISTORY_KEY = 'veles.history.v1';
/** A wall clock this far below the highest value seen means the time asleep cannot be bounded. */
export const WALL_STEP_TOLERANCE_MS = 2_000;

export interface StoredEntry {
    event: OtpEventRecord;
    wallExpiry: number;
}

export interface HistorySnapshot {
    highestWall: number;
    entries: readonly StoredEntry[];
}

export interface SessionArea {
    get(key: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(key: string): Promise<void>;
}

export type HistoryLock = <T>(operation: () => Promise<T>) => Promise<T>;

const EVENT_FIELDS =
    'amountMagnitude,amountScale,code,currency,eventId,merchant,phoneInstallationId,receiptEpochSeconds,remainingLifetime';
const HEX_ID = /^[0-9a-f]{32}$/;
const UNSIGNED = /^(0|[1-9][0-9]{0,19})$/;
const MAX_U64 = 2n ** 64n - 1n;
const utf8 = new TextEncoder();

export function serializeHistory(snapshot: HistorySnapshot): unknown {
    return {
        version: 1,
        highestWall: snapshot.highestWall,
        entries: snapshot.entries.map(({ event, wallExpiry }) => ({
            wallExpiry,
            event: {
                ...event,
                receiptEpochSeconds: event.receiptEpochSeconds.toString(),
                amountMagnitude: event.amountMagnitude.toString(),
            },
        })),
    };
}

function exactRecord(value: unknown, fields: string): Record<string, unknown> | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    if (Object.keys(value).sort().join(',') !== fields) return null;
    return value as Record<string, unknown>;
}

function isCount(value: unknown, max: number): value is number {
    return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max;
}

function isText(value: unknown, maxBytes: number): value is string {
    if (typeof value !== 'string' || utf8.encode(value).length > maxBytes) return false;
    return !hasControlCharacter(value);
}

function parseUnsigned64(value: unknown): bigint | null {
    if (typeof value !== 'string' || !UNSIGNED.test(value)) return null;
    const result = BigInt(value);
    return result > MAX_U64 ? null : result;
}

function isHexId(value: unknown): value is string {
    return typeof value === 'string' && HEX_ID.test(value);
}

/** The text and number fields of one event, or null when one is out of bounds. */
function parseBounded(value: Record<string, unknown>) {
    const { phoneInstallationId, eventId, remainingLifetime, code, merchant } = value;
    const { amountScale, currency } = value;
    if (!isHexId(phoneInstallationId) || !isHexId(eventId)) return null;
    if (!isCount(remainingLifetime, MAX_LIFETIME_SECONDS)) return null;
    if (!isText(code, MAX_CODE_BYTES) || code === '') return null;
    if (!isText(merchant, MAX_MERCHANT_BYTES)) return null;
    if (!isCount(amountScale, MAX_AMOUNT_SCALE)) return null;
    if (typeof currency !== 'string' || !CURRENCY.test(currency)) return null;
    return {
        phoneInstallationId,
        eventId,
        remainingLifetime,
        code,
        merchant,
        amountScale,
        currency,
    };
}

function parseEvent(value: unknown): OtpEventRecord | null {
    const record = exactRecord(value, EVENT_FIELDS);
    if (record === null) return null;
    const bounded = parseBounded(record);
    const receiptEpochSeconds = parseUnsigned64(record.receiptEpochSeconds);
    const amountMagnitude = parseUnsigned64(record.amountMagnitude);
    if (bounded === null || receiptEpochSeconds === null || amountMagnitude === null) return null;
    return { ...bounded, receiptEpochSeconds, amountMagnitude };
}

function parseEntry(value: unknown, highestWall: number): StoredEntry | null {
    const record = exactRecord(value, 'event,wallExpiry');
    if (record === null) return null;
    const { wallExpiry } = record;
    if (!isCount(wallExpiry, highestWall + MAX_LIFETIME_SECONDS * 1_000)) return null;
    const event = parseEvent(record.event);
    return event === null ? null : { event, wallExpiry };
}

/** Null when anything is off: a damaged store is discarded as a whole. */
export function parseHistory(value: unknown): HistorySnapshot | null {
    const record = exactRecord(value, 'entries,highestWall,version');
    if (record === null || record.version !== 1) return null;
    const { highestWall, entries: raw } = record;
    if (!isCount(highestWall, Number.MAX_SAFE_INTEGER)) return null;
    if (!Array.isArray(raw) || raw.length > MAX_EVENTS) return null;
    const entries: StoredEntry[] = [];
    const ids = new Set<string>();
    for (const item of raw) {
        const entry = parseEntry(item, highestWall);
        if (entry === null) return null;
        ids.add(`${entry.event.phoneInstallationId}:${entry.event.eventId}`);
        entries.push(entry);
    }
    return ids.size === entries.length ? { highestWall, entries } : null;
}

export function sweep(
    stored: HistorySnapshot | null,
    wall: number,
): { live: HistorySnapshot | null; count: number; earliest: number | null } {
    const trusted = stored !== null && wall >= stored.highestWall - WALL_STEP_TOLERANCE_MS;
    const entries = trusted ? stored.entries.filter((entry) => wall < entry.wallExpiry) : [];
    if (!trusted || entries.length === 0) return { live: null, count: 0, earliest: null };
    return {
        live: { highestWall: Math.max(stored.highestWall, wall), entries },
        count: entries.length,
        earliest: Math.min(...entries.map((entry) => entry.wallExpiry)),
    };
}

/** Reads and sweeps under no lock of its own, and removes what is damaged or expired. */
export async function readLive(area: SessionArea, wall: number): Promise<ReturnType<typeof sweep>> {
    const raw = (await area.get(HISTORY_KEY))[HISTORY_KEY];
    const stored = parseHistory(raw);
    const result = sweep(stored, wall);
    if (raw === undefined) return result;
    if (result.live === null) await area.remove(HISTORY_KEY);
    else if (result.count < (stored?.entries.length ?? 0)) await writeHistory(area, result.live);
    return result;
}

export async function writeHistory(area: SessionArea, snapshot: HistorySnapshot): Promise<void> {
    if (snapshot.entries.length === 0) await area.remove(HISTORY_KEY);
    else await area.set({ [HISTORY_KEY]: serializeHistory(snapshot) });
}
