// The paired phones as the page last read them. Nothing reads on a timer: a caller asks.

import type { PeerSummary } from './revocation';

const SHORT_HEX_CHARS = 12;

/** A phone whose activation is not yet mirrored is paired too. */
export function isActiveFamily(state: string): boolean {
    return state === 'active' || state === 'active_activation_pending';
}

/** The first 6 bytes of a fingerprint as `XXXX XXXX XXXX`, as pairing shows it. */
export function shortFingerprint(hex: string): string {
    const groups = hex
        .slice(0, SHORT_HEX_CHARS)
        .toUpperCase()
        .match(/.{1,4}/g);
    return groups?.join(' ') ?? '';
}

function byCreation(a: PeerSummary, b: PeerSummary): number {
    return (
        a.createdAtMillis - b.createdAtMillis || a.installationId.localeCompare(b.installationId)
    );
}

export class PhoneDirectory {
    private list: readonly PeerSummary[] = [];
    private running: Promise<readonly PeerSummary[]> | null = null;
    private following: Promise<readonly PeerSummary[]> | null = null;

    constructor(
        private readonly read: () => Promise<PeerSummary[]>,
        private readonly onChange: () => void,
    ) {}

    /** The last successful read, sorted by creation time, then id. */
    get phones(): readonly PeerSummary[] {
        return this.list;
    }

    find(peerId: string): PeerSummary | undefined {
        return this.list.find((phone) => phone.installationId === peerId);
    }

    /**
     * Joins calls made during a read into one following read; resolves after a
     * read that began after the call. Rejects when that read failed.
     */
    refresh(): Promise<readonly PeerSummary[]> {
        if (this.running === null) return this.start();
        const after = (): Promise<readonly PeerSummary[]> => {
            this.following = null;
            return this.start();
        };
        this.following ??= this.running.then(after, after);
        return this.following;
    }

    private start(): Promise<readonly PeerSummary[]> {
        const run = this.load();
        this.running = run;
        const done = (): void => {
            if (this.running === run && this.following === null) this.running = null;
        };
        void run.then(done, done);
        return run;
    }

    private async load(): Promise<readonly PeerSummary[]> {
        const phones = await this.read();
        this.list = [...phones].sort(byCreation);
        this.onChange();
        return this.list;
    }
}
