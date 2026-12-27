// What the log of a running case shows: a message, a forbidden one, the rest of a quiet window.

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
    const from = entries.findLast((entry) =>
        since === 'ready'
            ? entry.dir === 'in' && fields(entry).type === 'ready'
            : entry.dir === 'action' && fields(entry).action === since,
    );
    if (from === undefined) throw new Error(`nothing in the log to count from: "${since}"`);
    return Math.max(0, from.at + seconds * 1000 - now);
}

/** The pulled session of a handle; a link that is still connecting has none to pull from. */
export async function openSession(pulled: Promise<string>): Promise<string> {
    try {
        return await pulled;
    } catch (error) {
        if (String(error).includes('is not an open full session')) return '';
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
