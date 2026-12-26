// What a recorded log of the port shows. Pure functions; the only judge of the contract is the
// auditor that the unit tests use.

import { createHash } from 'node:crypto';

import { OutgoingAudit, type AuditViolation } from '../connector/contract-oracle.ts';
import type { LogEntry } from './tap.ts';

export interface Judgement {
    violations: AuditViolation[];
    /** Posts that crossed the end of their handle: the host refused them or the port ended. */
    crossed: number[];
    /** No terminal event, and the port lives on. */
    unfinished: number[];
    /** No terminal event before the port ended; not a fault. */
    openAtEnd: number[];
    endedTwice: number[];
    repeatedSends: number[];
    beforeReady: number[];
    /** From the loss of the link or the end of the last attempt. */
    connectWaits: { target: string; waits: number[] }[];
}

type Message = Record<string, unknown>;

const CROSSING_MS = 250;
const TERMINAL = new Set([
    'ready',
    'scan_state',
    'connected',
    'disconnected',
    'sent',
    'shutdown_complete',
    'error',
]);
const HANDLE_FIELDS = ['connection_handle', 'scan_handle'] as const;

const fields = (data: unknown): Message =>
    typeof data === 'object' && data !== null ? (data as Message) : {};

interface Request {
    index: number;
    message: Message;
    end: { at: number; event: Message } | null;
}

interface PortState {
    requests: Map<string, Request>;
    ready: boolean;
    ended: boolean;
    /** Handle to the time its end was delivered. */
    gone: Map<unknown, number>;
}

interface Target {
    name: string;
    /** When the loss or the last attempt ended; null while nothing waits. */
    since: number | null;
    waits: number[];
}

class Judging {
    readonly result: Judgement = {
        violations: [],
        crossed: [],
        unfinished: [],
        openAtEnd: [],
        endedTwice: [],
        repeatedSends: [],
        beforeReady: [],
        connectWaits: [],
    };
    private readonly ports = new Map<number, { audit: OutgoingAudit; state: PortState }>();
    private readonly sent = new Set<string>();
    private readonly targets = new Map<unknown, Target>();
    private readonly links = new Map<string, Target>();
    /** Handle violations of posts that may turn out to have crossed. */
    private readonly crossing: { request: Request; state: PortState; violation: AuditViolation }[] =
        [];

    take(entry: LogEntry, index: number): void {
        if (entry.port === 0) return;
        if (entry.dir === 'out') this.out(entry, index);
        else if (entry.dir === 'in') this.in(entry, index);
        else if (entry.dir === 'end') this.end(entry);
    }

    finish(): Judgement {
        for (const { state } of this.ports.values()) this.openRequests(state);
        for (const { request, state, violation } of this.crossing) {
            const refused = request.end?.event.type === 'error' || (!request.end && state.ended);
            if (refused) this.result.crossed.push(request.index);
            else this.result.violations.push(violation);
        }
        this.result.connectWaits = [...this.targets.values()]
            .filter((target) => target.waits.length > 0)
            .map((target) => ({ target: target.name, waits: target.waits }));
        this.result.unfinished.sort((a, b) => a - b);
        this.result.openAtEnd.sort((a, b) => a - b);
        return this.result;
    }

    private openRequests(state: PortState): void {
        const list = state.ended ? this.result.openAtEnd : this.result.unfinished;
        for (const request of state.requests.values()) {
            if (request.end === null) list.push(request.index);
        }
    }

    private port(id: number): { audit: OutgoingAudit; state: PortState } {
        let port = this.ports.get(id);
        if (port === undefined) {
            const state = { requests: new Map(), ready: false, ended: false, gone: new Map() };
            port = { audit: new OutgoingAudit(), state };
            this.ports.set(id, port);
        }
        return port;
    }

    private out(entry: LogEntry, index: number): void {
        const { audit, state } = this.port(entry.port);
        const message = fields(entry.data);
        const request: Request = { index, message, end: null };
        if (typeof message.request_id === 'string') {
            state.requests.set(message.request_id, request);
        }
        audit.posted(entry.data);
        for (const violation of audit.violations.splice(0)) {
            if (violation.kind === 'handle' && this.justGone(state, message, entry.at)) {
                this.crossing.push({ request, state, violation });
            } else this.result.violations.push(violation);
        }
        if (message.type !== 'hello' && !state.ready) this.result.beforeReady.push(index);
        if (message.type === 'send') this.record(message, index);
        if (message.type === 'connect') this.attempt(message, entry.at);
    }

    private justGone(state: PortState, message: Message, at: number): boolean {
        return HANDLE_FIELDS.some((field) => {
            const gone = state.gone.get(message[field]);
            return gone !== undefined && at - gone < CROSSING_MS;
        });
    }

    private record(message: Message, index: number): void {
        const record = JSON.stringify(message.record_base64);
        if (this.sent.has(record)) this.result.repeatedSends.push(index);
        this.sent.add(record);
    }

    private target(message: Message): Target {
        const key = message.platform_hint ?? message.device_handle;
        let target = this.targets.get(key);
        if (target === undefined) {
            target = { name: `target-${this.targets.size + 1}`, since: null, waits: [] };
            this.targets.set(key, target);
        }
        return target;
    }

    private attempt(message: Message, at: number): void {
        const target = this.target(message);
        if (target.since !== null) target.waits.push(at - target.since);
        target.since = null;
    }

    private in(entry: LogEntry, index: number): void {
        const { audit, state } = this.port(entry.port);
        const event = fields(entry.data);
        audit.received(entry.data);
        if (event.type === 'ready') state.ready = true;
        this.gone(entry, state, event);
        const request = state.requests.get(event.request_id as string);
        if (request === undefined || !TERMINAL.has(event.type as string)) return;
        if (request.end !== null) {
            this.result.endedTwice.push(index);
            return;
        }
        request.end = { at: entry.at, event };
        if (request.message.type === 'connect') this.connectEnded(entry, request.message, event);
    }

    private gone(entry: LogEntry, state: PortState, event: Message): void {
        if (event.type === 'scan_state' && event.status === 'stopped') {
            state.gone.set(event.scan_handle, entry.at);
        }
        if (event.type !== 'disconnected') return;
        state.gone.set(event.connection_handle, entry.at);
        const link = `${entry.port} ${String(event.connection_handle)}`;
        const target = this.links.get(link);
        this.links.delete(link);
        // A requested disconnect is deliberate: nothing waits for a new attempt.
        if (target !== undefined && event.request_id === undefined) target.since = entry.at;
    }

    private connectEnded(entry: LogEntry, message: Message, event: Message): void {
        const target = this.target(message);
        if (event.type === 'connected') {
            this.links.set(`${entry.port} ${String(event.connection_handle)}`, target);
        } else if (event.code !== 'busy') {
            // A repeat after `busy` belongs to the same attempt.
            target.since = entry.at;
        }
    }

    private end(entry: LogEntry): void {
        const { audit, state } = this.port(entry.port);
        audit.ended();
        state.ended = true;
        for (const request of state.requests.values()) {
            if (request.end === null && request.message.type === 'connect') {
                this.target(request.message).since = entry.at;
            }
        }
        for (const [link, target] of this.links) {
            if (!link.startsWith(`${entry.port} `)) continue;
            this.links.delete(link);
            target.since = entry.at;
        }
    }
}

export function judge(entries: readonly LogEntry[]): Judgement {
    const judging = new Judging();
    entries.forEach((entry, index) => judging.take(entry, index));
    return judging.finish();
}

export function isClean(judgement: Judgement): boolean {
    return [
        judgement.violations,
        judgement.unfinished,
        judgement.endedTwice,
        judgement.repeatedSends,
        judgement.beforeReady,
    ].every((list) => list.length === 0);
}

const ALIASED: Record<string, string> = {
    scan_handle: 'scan',
    device_handle: 'device',
    connection_handle: 'connection',
    platform_hint: 'address',
    platformHint: 'address',
};
/** Installation ids and key fingerprints, wherever a page or an error shows one. */
const LONG_HEX = /\b[0-9a-f]{32,}\b/gi;
const HIDDEN = new Set(['label', 'local_name']);
const HASHED = new Set(['record_base64', 'advertisement']);

const digest = (value: string): { size: number; sha256: string } => ({
    size: Buffer.from(value, 'base64').length,
    sha256: createHash('sha256').update(value).digest('hex'),
});

/** The aliases of all handles and addresses of a log, and the texts that must not be stored. */
class Redaction {
    private readonly aliases = new Map<string, string>();
    private readonly counts = new Map<string, number>();
    private readonly secrets: string[];

    constructor(secrets: readonly string[]) {
        this.secrets = secrets.filter((secret) => secret !== '');
    }

    learn(value: unknown): void {
        if (typeof value !== 'object' || value === null) return;
        for (const [key, inner] of Object.entries(value)) {
            if (typeof inner !== 'string') this.learn(inner);
            else if (Object.hasOwn(ALIASED, key)) this.alias(ALIASED[key], inner);
            else if (HIDDEN.has(key)) this.secrets.push(inner);
        }
    }

    private alias(kind: string, value: string): void {
        if (this.aliases.has(value)) return;
        const count = (this.counts.get(kind) ?? 0) + 1;
        this.counts.set(kind, count);
        this.aliases.set(value, `${kind}-${count}`);
    }

    clean(value: unknown, key = ''): unknown {
        if (typeof value === 'string') return this.text(value, key);
        if (Array.isArray(value)) return value.map((inner) => this.clean(inner));
        if (typeof value !== 'object' || value === null) return value;
        return Object.fromEntries(
            Object.entries(value).map(([name, inner]) => [name, this.clean(inner, name)]),
        );
    }

    private text(value: string, key: string): unknown {
        if (HIDDEN.has(key)) return '[redacted]';
        if (HASHED.has(key)) return digest(value);
        let text = value.replace(LONG_HEX, '[hex]');
        for (const [raw, alias] of this.aliases) text = text.replaceAll(raw, alias);
        for (const secret of this.secrets) text = text.replaceAll(secret, '[redacted]');
        return text;
    }
}

export function redact(entries: readonly LogEntry[], secrets: readonly string[]): LogEntry[] {
    const redaction = new Redaction(secrets);
    for (const entry of entries) redaction.learn(entry.data);
    return entries.map((entry) => ({ ...entry, data: redaction.clean(entry.data) }));
}

/** The stored trust record with the address of one phone changed. */
export function withHint<T extends { peers: { installationId: string; platformHint?: string }[] }>(
    stored: T,
    installationId: string,
    platformHint: string,
): T {
    const peers = stored.peers.map((peer) =>
        peer.installationId === installationId ? { ...peer, platformHint } : peer,
    );
    return { ...stored, peers };
}
