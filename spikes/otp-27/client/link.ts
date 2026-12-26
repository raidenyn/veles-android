// The Bumble link as the transport the scripted client expects: whole records in and out.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

import type { LoopbackProcess, PhoneMessage } from '../../../web-extension/test/gate-b/transport';

const LIMIT_MS = 30_000;

interface LinkEvent {
    event: string;
    hex?: string;
    bytes?: number;
    fragments?: number;
    mtu?: number;
    text?: string;
}

export interface Received extends PhoneMessage {
    fragments: number;
}

/** What the evidence keeps of an event: never the bytes of a record. */
function logged(event: LinkEvent): Record<string, unknown> {
    if (event.event === 'record') {
        return {
            event: 'record',
            direction: 'phone-to-watch',
            bytes: (event.hex?.length ?? 0) / 2,
            fragments: event.fragments,
        };
    }
    if (event.event === 'sent') return { ...event, direction: 'watch-to-phone' };
    return { ...event };
}

export class Link implements LoopbackProcess {
    readonly child: ChildProcessWithoutNullStreams;
    #events: LinkEvent[] = [];
    #log: Record<string, unknown>[] = [];
    #wake: (() => void) | null = null;
    #exited = false;
    connected = false;

    constructor(argv: string[]) {
        const [program = '', ...rest] = argv;
        this.child = spawn(program, rest, { stdio: ['pipe', 'pipe', 'pipe'] });
        this.child.stderr.pipe(process.stderr, { end: false });
        createInterface({ input: this.child.stdout }).on('line', (line) => this.#receive(line));
        this.child.stdin.on('error', () => undefined);
        this.child.on('exit', () => {
            this.#exited = true;
            this.#wake?.();
        });
    }

    #receive(line: string): void {
        const event = JSON.parse(line) as LinkEvent;
        this.#log.push(logged(event));
        if (event.event === 'disconnected') this.connected = false;
        this.#events.push(event);
        this.#wake?.();
    }

    /** The events since the last call, for the evidence. */
    drain(): Record<string, unknown>[] {
        return this.#log.splice(0);
    }

    #request(request: Record<string, unknown>): void {
        this.child.stdin.write(`${JSON.stringify(request)}\n`);
    }

    #found(wanted: (event: LinkEvent) => boolean): LinkEvent | null {
        const index = this.#events.findIndex(wanted);
        if (index >= 0) return this.#events.splice(index, 1)[0] ?? null;
        const failure = this.#events.find((event) => event.event === 'error');
        if (failure !== undefined) throw new Error(`the link failed: ${failure.text}`);
        if (this.#exited) throw new Error('the link process ended');
        return null;
    }

    async #sleepUntilWoken(ms: number): Promise<boolean> {
        return new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), ms);
            this.#wake = () => {
                clearTimeout(timer);
                resolve(true);
            };
        });
    }

    async take(wanted: (event: LinkEvent) => boolean, ms = LIMIT_MS): Promise<LinkEvent> {
        for (;;) {
            const event = this.#found(wanted);
            if (event !== null) return event;
            if (!(await this.#sleepUntilWoken(ms))) throw new Error('the link gave no answer');
        }
    }

    async ready(): Promise<void> {
        await this.take((event) => event.event === 'ready');
    }

    async connect(mtu: number): Promise<{ found_ms: number; mtu: number }> {
        this.#events = [];
        const started = performance.now();
        this.#request({ op: 'connect', mtu });
        await this.take((event) => event.event === 'found');
        const foundMs = Math.round(performance.now() - started);
        const connected = await this.take((event) => event.event === 'connected');
        this.connected = true;
        return { found_ms: foundMs, mtu: connected.mtu ?? 0 };
    }

    /** True when the phone ended the link within `ms`. */
    async lostWithin(ms: number): Promise<boolean> {
        try {
            await this.take((event) => event.event === 'disconnected', ms);
            return true;
        } catch {
            return false;
        }
    }

    async disconnect(): Promise<void> {
        if (!this.connected) return;
        this.#request({ op: 'disconnect' });
        await this.take((event) => event.event === 'disconnected');
    }

    send(_kind: number, payload: Uint8Array): void {
        this.#request({ op: 'send', hex: Buffer.from(payload).toString('hex') });
    }

    /** The next record that matches; a lost link ends the wait. */
    async next(match: (message: PhoneMessage) => boolean = () => true): Promise<Received> {
        const message = (event: LinkEvent): Received => ({
            kind: 0,
            payload: new Uint8Array(Buffer.from(event.hex ?? '', 'hex')),
            fragments: event.fragments ?? 0,
        });
        const found = await this.take(
            (event) =>
                event.event === 'disconnected' ||
                (event.event === 'record' && match(message(event))),
        );
        if (found.event === 'disconnected') throw new Error('the link was lost');
        return message(found);
    }

    waitForStderr(): Promise<void> {
        return Promise.reject(new Error('the link has no phone log'));
    }

    stderr(): string {
        return '';
    }

    async stop(): Promise<void> {
        if (this.#exited) return;
        const exited = new Promise<void>((resolve) => this.child.once('exit', () => resolve()));
        this.child.stdin.end();
        await exited;
    }
}
