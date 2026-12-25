/**
 * Hashes of the protected records of the page, for checks with several phones. Development
 * builds only: it keeps sizes, directions, link handles and hashes, never record bytes.
 */

export interface TraceEntry {
    at: number;
    direction: 'in' | 'out';
    handle: string;
    bytes: number;
    sha256: string;
}

export interface Trace {
    marker: 'veles-debug-trace';
    entries: TraceEntry[];
    truncated: boolean;
    phones: Record<string, string>;
}

export interface TracedController {
    onRecord(
        listener: (record: { connectionHandle: string; bytes: Uint8Array }) => void,
    ): () => void;
    send(handle: string, record: Uint8Array): Promise<unknown>;
}

export const TRACE_MAX = 4096;

export class RecordTrace {
    private entries: TraceEntry[] = [];
    private digests: Promise<void>[] = [];
    private truncated = false;
    private recording = false;
    private readonly original: TracedController['send'];
    private readonly stopRecords: () => void;

    constructor(
        private readonly controller: TracedController,
        private readonly digest: (bytes: Uint8Array) => Promise<string>,
        private readonly wall: () => number,
    ) {
        this.original = controller.send;
        controller.send = (handle, record) => {
            this.add('out', handle, record);
            return this.original.call(controller, handle, record);
        };
        this.stopRecords = controller.onRecord((record) => {
            this.add('in', record.connectionHandle, record.bytes);
        });
    }

    /** Clears, and records from now on. */
    start(): void {
        this.entries = [];
        this.digests = [];
        this.truncated = false;
        this.recording = true;
    }

    /** Waits for the digests that still run. */
    async read(phones: Record<string, string>): Promise<Trace> {
        // A record that arrives during the wait has no hash yet: it is left out.
        const entries = this.entries.slice();
        await Promise.all(this.digests);
        return {
            marker: 'veles-debug-trace',
            entries: entries.map((entry) => ({ ...entry })),
            truncated: this.truncated,
            phones,
        };
    }

    /** Gives `send` back. */
    dispose(): void {
        this.recording = false;
        this.controller.send = this.original;
        this.stopRecords();
    }

    private add(direction: TraceEntry['direction'], handle: string, record: Uint8Array): void {
        if (!this.recording) return;
        if (this.entries.length >= TRACE_MAX) {
            this.truncated = true;
            return;
        }
        // The caller may erase its bytes right after the call.
        const copy = record.slice();
        const entry = { at: this.wall(), direction, handle, bytes: copy.length, sha256: '' };
        this.entries.push(entry);
        this.digests.push(
            this.digest(copy).then((sha256) => {
                entry.sha256 = sha256;
            }),
        );
    }
}
