// What the log of a running case shows: a message, a forbidden one, the rest of a quiet window.

import type { Step } from './case.ts';
import type { LogEntry } from './tap.ts';

const fields = (entry: LogEntry): { type?: string; action?: unknown } =>
    typeof entry.data === 'object' && entry.data !== null ? entry.data : {};

/** The place of the message at or after `from`, or -1. */
export function nextMessage(
    entries: LogEntry[],
    from: number,
    wanted: { dir: 'in' | 'out'; type: string; port: number },
): number {
    const { dir, type, port } = wanted;
    return entries.findIndex(
        (entry, index) =>
            index >= from && entry.dir === dir && entry.port >= port && fields(entry).type === type,
    );
}

/** The first posted message of a type that must not appear. */
export function forbidden(entries: LogEntry[], from: number, none: string[]): LogEntry | null {
    const found = entries
        .slice(from)
        .find((entry) => entry.dir === 'out' && none.includes(fields(entry).type ?? ''));
    return found ?? null;
}

/** The milliseconds left until `seconds` after the last `ready` or the named mark. */
export function quietLeft(
    entries: LogEntry[],
    now: number,
    window: { seconds: number; since: string },
): number {
    const { seconds, since } = window;
    const from = entries[quietFrom(entries, since)];
    return Math.max(0, from.at + seconds * 1000 - now);
}

/** The pulled session of a handle; null without an open session, as for a link that still connects. */
export async function openSession(pulled: Promise<string>): Promise<string | null> {
    try {
        return await pulled;
    } catch (error) {
        if (String(error).includes('is not an open full session')) return null;
        throw error;
    }
}

interface Pairing {
    installationId: string;
    state: string;
}

/** The phone that a pairing added: one that is active now and was not before. */
export function pairedPeer(before: Pairing[], after: Pairing[]): string | undefined {
    const active = (peers: Pairing[]) =>
        peers.filter((peer) => peer.state !== 'pending').map((peer) => peer.installationId);
    const known = new Set(active(before));
    return active(after).find((id) => !known.has(id));
}

/** The steps that only look or wait; a message that one of them waits for may be older than it. */
const READS = new Set([
    ...['event', 'posted', 'text', 'rowText', 'phones', 'codeShown', 'codeAbsent', 'sample'],
    ...['delay', 'quiet', 'mark', 'tabs', 'screenshot', 'pause', 'keepDevice'],
    ...['phoneState', 'expectState', 'expectAddress'],
]);

/**
 * Where the waits for a message begin: after the last one found, and never before the last step
 * that did something, so that a message from before a disturbance cannot answer for it.
 */
export class MessageWaits {
    private floor: number;
    private readonly cursors = new Map<string, number>();

    /** No message before `first` answers a wait, such as one of the case before. */
    constructor(first = 0) {
        this.floor = first;
    }

    before(step: Step, length: number): void {
        if (!READS.has(step.do)) this.floor = length;
    }

    /** Takes the next such message, when there is one. */
    take(entries: LogEntry[], wanted: { dir: 'in' | 'out'; type: string; port: number }): boolean {
        const key = `${wanted.dir} ${wanted.type} ${wanted.port}`;
        const from = Math.max(this.floor, this.cursors.get(key) ?? 0);
        const found = nextMessage(entries, from, wanted);
        if (found < 0) return false;
        this.cursors.set(key, found + 1);
        return true;
    }
}

/** The place in the log that a window counts from: the named mark or the last `ready`. */
export function quietFrom(entries: LogEntry[], since: string): number {
    const found = entries.findLastIndex((entry) =>
        since === 'ready'
            ? entry.dir === 'in' && fields(entry).type === 'ready'
            : entry.dir === 'action' && fields(entry).action === since,
    );
    if (found < 0) throw new Error(`nothing in the log to count from: "${since}"`);
    return found;
}

/**
 * Whether the pulled codes now are of another session than before. Null is no link, an empty list
 * is a link that holds no code, which says nothing about its session.
 */
export function sessionChange(
    before: string[] | null,
    now: string[] | null,
): 'same' | 'other' | 'unknown' {
    if (before === null || before.length === 0) return 'unknown';
    if (now === null) return 'other';
    if (now.length === 0) return 'unknown';
    return now.some((session) => before.includes(session)) ? 'same' : 'other';
}
