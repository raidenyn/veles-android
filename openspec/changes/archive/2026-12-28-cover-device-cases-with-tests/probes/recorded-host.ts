// A Native Messaging host for unit tests that repeats a recorded run of real devices: it answers a
// request with the recorded answer after the recorded delay, and ends links at the recorded times.
// The record holds no message of a phone, so the test phones make fresh ones.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { decodeFrame } from '../../src/session/frames';
import { FrameType, RecordType } from '../../src/session/wire';
import type { TestPhone } from '../session/client-harness';
import { PhoneSide } from '../session/phone-side';
import type { MockNativePort } from './mock-port';
import {
    createAppFixture,
    flush,
    type AppFixture,
    type AppFixtureOptions,
} from './session-harness';
import { noCodes } from './search-harness';

const EVIDENCE = resolve(import.meta.dirname, '../../../docs/evidence');

type Message = Record<string, unknown>;
interface Line {
    at: number;
    port: number;
    dir: 'open' | 'out' | 'in' | 'end' | 'action' | 'page' | 'control';
    by: string;
    data: Message;
}
interface Answer {
    delay: number;
    /** Absent for a request that the recorded host never answered. */
    event?: Message;
}
interface Due {
    at: number;
    run: () => Promise<void>;
}

export interface ReplayOptions extends AppFixtureOptions {
    /** Which phone answers at an address that a search found: 0 or 1. */
    phoneAt?: Record<string, number>;
    /** The body of the answer to the pull of a phone, by its number and its how-manieth link. */
    pull?: (phone: number, link: number) => Uint8Array;
}

function readRecord(record: string): Line[] {
    return readFileSync(resolve(EVIDENCE, record, 'log.jsonl'), 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as Line);
}

/** What the page asks for, so that the same question at another time finds its answer. */
function keyOf(message: Message): string {
    const target =
        message.platform_hint ?? message.device_handle ?? message.connection_handle ?? '';
    return `${String(message.type)} ${String(target)}`;
}

const HANDLES = ['connection_handle', 'device_handle', 'scan_handle'] as const;

/** `connection-3` of a record as a handle of the contract. */
function handleOf(alias: string): string {
    const [kind, number] = alias.split('-');
    const prefix = { connection: 'c', device: 'd', scan: 'a' }[kind] ?? 'f';
    return prefix + Number(number).toString(16).padStart(15, '0');
}

function live(event: Message): Message {
    const copy = { ...event };
    for (const field of HANDLES) {
        if (typeof copy[field] === 'string') copy[field] = handleOf(copy[field]);
    }
    if (copy.label !== undefined) copy.label = 'Test phone';
    return copy;
}

class Link {
    private side: PhoneSide | null = null;
    private sequence = 1n;
    constructor(
        readonly handle: string,
        private readonly port: MockNativePort,
        private readonly phone: TestPhone,
        private readonly pull: Uint8Array,
    ) {}

    /** Answers one record of the page, as the phone would. */
    async take(record: Uint8Array): Promise<void> {
        if (record[0] === FrameType.RECONNECT_HELLO) {
            this.side = new PhoneSide(this.phone);
            await this.deliver(await this.side.acceptClientHello(decodeFrame(record).payload));
            await this.deliver(await this.side.signatureFrame());
        } else if (record[0] === FrameType.RECONNECT_SIGNATURE) {
            await this.side?.acceptClientSignature(decodeFrame(record).payload);
        } else {
            const type = ((record[3] ?? 0) << 8) | (record[4] ?? 0);
            if (type === RecordType.RECONNECT_CONFIRM && this.side !== null)
                await this.deliver(await this.side.confirmFrame());
            if (type === RecordType.PULL_REQUEST)
                await this.send(RecordType.PULL_EVENTS, this.pull);
        }
    }

    async send(type: number, body: Uint8Array): Promise<void> {
        if (this.side === null) throw new Error('this link has no session');
        const record = await this.side.applicationFrame(type, this.sequence, body);
        this.sequence += 1n;
        await this.deliver(record);
    }

    private deliver(record: Uint8Array): Promise<void> {
        return this.port.emit({
            envelope_version: 1,
            api_version: 1,
            type: 'message',
            connection_handle: this.handle,
            record_base64: Buffer.from(record).toString('base64'),
        });
    }
}

/** The recorded answers of one port and what the host sent without a request. */
class RecordedPort {
    readonly answers = new Map<string, Answer[]>();
    readonly found = new Map<string, { delay: number; event: Message }[]>();
    readonly unasked: { at: number; event?: Message; end?: string }[] = [];

    constructor(lines: Line[]) {
        const asked = new Map<string, { at: number; answer: Answer }>();
        const scans = new Map<string, number>();
        for (const line of lines) {
            const { data } = line;
            if (line.dir === 'end' && line.by !== 'page')
                this.unasked.push({
                    at: line.at,
                    end: String(line.data ?? 'Native host has exited.'),
                });
            else if (line.dir === 'out' && data.type !== 'send') this.ask(line, asked);
            else if (line.dir === 'in') this.hear(line, asked, scans);
        }
    }

    private ask(line: Line, asked: Map<string, { at: number; answer: Answer }>): void {
        const answer: Answer = { delay: 0 };
        const key = keyOf(line.data);
        this.answers.set(key, [...(this.answers.get(key) ?? []), answer]);
        asked.set(line.data.request_id as string, { at: line.at, answer });
    }

    private hear(
        line: Line,
        asked: Map<string, { at: number; answer: Answer }>,
        scans: Map<string, number>,
    ): void {
        const { data } = line;
        const request = asked.get(data.request_id as string);
        if (request !== undefined) {
            request.answer.delay = line.at - request.at;
            request.answer.event = data;
            if (data.status === 'started') scans.set(data.scan_handle as string, line.at);
        } else if (data.type === 'device_found') {
            const scan = data.scan_handle as string;
            const delay = line.at - (scans.get(scan) ?? line.at);
            this.found.set(scan, [...(this.found.get(scan) ?? []), { delay, event: data }]);
        } else if (data.type !== 'message' && data.type !== 'sent') {
            this.unasked.push({ at: line.at, event: data });
        }
    }
}

export class RecordedRun {
    readonly links = new Map<string, Link>();
    private readonly opened: number[] = [];
    private readonly due: Due[] = [];
    private readonly seen: number[] = [];
    private readonly count = [0, 0];
    private base = 0;

    private constructor(
        readonly record: string,
        private readonly lines: Line[],
        private readonly ports: RecordedPort[],
        readonly fixture: AppFixture,
        private readonly addresses: Map<string, number>,
        private readonly options: ReplayOptions,
    ) {}

    static async start(record: string, options: ReplayOptions = {}): Promise<RecordedRun> {
        const lines = readRecord(record);
        const last = Math.max(...lines.map((line) => line.port));
        const ports = Array.from(
            { length: last },
            (_, index) => new RecordedPort(lines.filter((line) => line.port === index + 1)),
        );
        const asked = lines
            .filter((line) => line.dir === 'out' && line.data.type === 'connect')
            .map((line) => line.data.platform_hint as string);
        const [first, second] = [...new Set(asked)];
        const fixture = await createAppFixture({
            automatic: true,
            codes: noCodes(),
            extraPhones: 1,
            hint: first,
            extraHints: [second],
            ...options,
        });
        const addresses = new Map(Object.entries({ [first]: 0, [second]: 1, ...options.phoneAt }));
        const run = new RecordedRun(record, lines, ports, fixture, addresses, options);
        run.base = lines.find((line) => line.dir === 'open')!.at - fixture.clock.now();
        void fixture.app.start();
        await run.settle();
        return run;
    }

    /** The recorded time of the nth message of the page or host with these fields, from 1. */
    time(fields: Message, nth = 1, dir: Line['dir'] = 'out'): number {
        const found = this.lines.filter(
            (line) =>
                line.dir === dir &&
                Object.entries(fields).every(([key, value]) => line.data?.[key] === value),
        )[nth - 1];
        if (found === undefined)
            throw new Error(`${this.record} has no ${nth}. ${JSON.stringify(fields)}`);
        return found.at;
    }

    /** How many messages of the page have these fields in the record. */
    recorded(fields: Message): number {
        return this.lines.filter(
            (line) =>
                line.dir === 'out' &&
                Object.entries(fields).every(([key, value]) => line.data[key] === value),
        ).length;
    }

    get now(): number {
        return this.fixture.clock.now() + this.base;
    }
    get end(): number {
        return this.lines.at(-1)!.at;
    }

    /** Runs the page and the recorded host up to this recorded time. */
    async until(at: number): Promise<void> {
        await this.settle();
        for (;;) {
            const next = Math.min(
                this.fixture.clock.nextDue + this.base,
                ...this.due.map((entry) => entry.at),
            );
            if (next > at) break;
            await this.moveTo(next);
        }
        await this.moveTo(at);
    }

    /** Posts of the page on all ports, without the records to phones. */
    posts(type?: string): Message[] {
        return this.fixture.ports
            .flatMap((port) => port.posted as Message[])
            .filter((message) =>
                type === undefined ? message.type !== 'send' : message.type === type,
            );
    }

    private async moveTo(at: number): Promise<void> {
        this.fixture.clock.advance(Math.max(0, at - this.now));
        await this.settle();
    }

    private async settle(): Promise<void> {
        for (let quiet = false; !quiet; ) {
            await flush(3);
            quiet = !this.readPosts() && !(await this.runDue());
        }
    }

    private async runDue(): Promise<boolean> {
        const ready = this.due
            .filter((entry) => entry.at <= this.now)
            .sort((a, b) => a.at - b.at)[0];
        if (ready === undefined) return false;
        this.due.splice(this.due.indexOf(ready), 1);
        await ready.run();
        return true;
    }

    private readPosts(): boolean {
        let news = false;
        this.fixture.ports.forEach((port, index) => {
            if (this.opened[index] === undefined) this.open(port, index);
            const posted = port.posted as Message[];
            for (; this.seen[index]! < posted.length; this.seen[index]! += 1) {
                news = true;
                this.answer(port, index, posted[this.seen[index]!]!);
            }
        });
        return news;
    }

    private open(port: MockNativePort, index: number): void {
        if (this.ports[index] === undefined)
            throw new Error(
                `${this.record}: the page opened port ${index + 1}, which was not recorded`,
            );
        this.opened[index] = this.now;
        this.seen[index] = 0;
        for (const { at, event, end } of this.ports[index].unasked) {
            this.due.push({
                at,
                run: () => (event === undefined ? port.disconnect(end) : port.emit(live(event))),
            });
        }
    }

    private answer(port: MockNativePort, index: number, message: Message): void {
        if (message.type === 'send') return this.answerSend(port, message);
        const recorded = this.ports[index]!;
        const key = [...recorded.answers.keys()].find(
            (each) =>
                each === keyOf(message) ||
                each
                    .split(' ')
                    .map((part) =>
                        /^(connection|device|scan)-/.test(part) ? handleOf(part) : part,
                    )
                    .join(' ') === keyOf(message),
        );
        const answer = key === undefined ? undefined : recorded.answers.get(key)!.shift();
        if (answer === undefined)
            throw new Error(
                `${this.record}: no recorded answer to ${keyOf(message)} on port ${index + 1} at ${this.now - this.opened[0]!} ms`,
            );
        const { event } = answer;
        if (event === undefined) return;
        this.due.push({
            at: this.now + answer.delay,
            run: () => this.reply(port, recorded, message, event),
        });
    }

    private async reply(
        port: MockNativePort,
        recorded: RecordedPort,
        request: Message,
        event: Message,
    ): Promise<void> {
        if (event.type === 'connected') this.link(port, event);
        if (event.status === 'started') {
            for (const { delay, event: found } of recorded.found.get(event.scan_handle as string) ??
                []) {
                this.due.push({ at: this.now + delay, run: () => port.emit(live(found)) });
            }
        }
        await port.emit({ ...live(event), request_id: request.request_id });
    }

    private link(port: MockNativePort, event: Message): void {
        const number = this.addresses.get(event.platform_hint as string);
        if (number === undefined)
            throw new Error(`${this.record}: which phone is at ${String(event.platform_hint)}?`);
        const { fixture } = this;
        const phone = number === 0 ? fixture.phone : fixture.extra[number - 1]!.phone;
        this.count[number]! += 1;
        const body = this.options.pull?.(number, this.count[number]!) ?? Uint8Array.of(0);
        const handle = handleOf(event.connection_handle as string);
        this.links.set(handle, new Link(handle, port, phone, body));
    }

    private answerSend(port: MockNativePort, message: Message): void {
        const handle = message.connection_handle as string;
        const record = Uint8Array.from(Buffer.from(message.record_base64 as string, 'base64'));
        this.due.push({
            at: this.now,
            run: async () => {
                await port.emit({
                    envelope_version: 1,
                    api_version: 1,
                    type: 'sent',
                    request_id: message.request_id,
                    connection_handle: handle,
                });
                await this.links.get(handle)?.take(record);
            },
        });
    }
}
