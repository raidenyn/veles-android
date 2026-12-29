// A Native Messaging host for unit tests that repeats a recorded run of real devices: it answers a
// request with the recorded answer after the recorded delay, and ends links and ports at the
// recorded times. The record holds no message of a phone, so the test phones make fresh ones.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { decodeFrame } from '../../src/session/frames';
import { FrameType, RecordType } from '../../src/session/wire';
import type { TestPhone } from '../session/client-harness';
import { PhoneSide } from '../session/phone-side';
import type { MockNativePort } from './mock-port';
import { noCodes } from './search-harness';
import {
    createAppFixture,
    flush,
    type AppFixture,
    type AppFixtureOptions,
} from './session-harness';

const EVIDENCE = resolve(import.meta.dirname, '../../../docs/evidence');

export type Message = Record<string, unknown>;

export interface Line {
    at: number;
    port: number;
    dir: 'open' | 'out' | 'in' | 'end' | 'action' | 'page' | 'control';
    by: string;
    data: Message | string | null;
}

export interface ReplayOptions extends AppFixtureOptions {
    /** Which phone answers at an address that a search found: 0 or 1. */
    phoneAt?: Record<string, number>;
    /** Requests that the record does not answer and that may stay open, as `connect address-1`. */
    staysOpen?: string[];
    /**
     * Requests that the record answers too few times, each with the recorded request whose next
     * answer it gets, both as `connect address-1`.
     */
    answeredAs?: Record<string, string>;
    /** The body of the answer to the pull of a phone, by its number and its how-manieth link. */
    pull?: (phone: number, link: number) => Uint8Array;
}

interface Answer {
    delay: number;
    /** Absent for a request that the recorded host never answered. */
    event?: Message;
}

interface Unasked {
    at: number;
    event?: Message;
    end?: string;
}

interface Asked {
    at: number;
    answer: Answer;
}

interface Due {
    at: number;
    run: () => Promise<void>;
    /** The search that finds this device, so that its end drops the answer. */
    scan?: string;
}

const HANDLES = ['connection_handle', 'device_handle', 'scan_handle'] as const;

const body = (line: Line): Message =>
    typeof line.data === 'object' && line.data !== null ? line.data : {};

/** `connection-3` of a record as a handle of the contract. */
export function handleOf(alias: string): string {
    const [kind, number] = alias.split('-');
    const prefix = { connection: 'c', device: 'd', scan: 'a' }[kind as 'scan'] ?? 'f';
    return prefix + Number(number).toString(16).padStart(15, '0');
}

/** A recorded message with the handles that the contract allows. */
function live(event: Message): Message {
    const copy = { ...event };
    for (const field of HANDLES) {
        const alias = copy[field];
        if (typeof alias === 'string' && alias.includes('-')) copy[field] = handleOf(alias);
    }
    if (copy.label !== undefined) copy.label = 'Test phone';
    return copy;
}

/** What the page asks for, so that the same question at another time finds its answer. */
function keyOf(message: Message): string {
    const target =
        message.platform_hint ?? message.device_handle ?? message.connection_handle ?? '';
    return `${String(message.type)} ${String(target)}`;
}

/** The recorded answers of one port and what its host sent without a request. */
class RecordedPort {
    readonly answers = new Map<string, Answer[]>();
    readonly found = new Map<string, { delay: number; event: Message }[]>();
    readonly unasked: Unasked[] = [];

    constructor(lines: Line[]) {
        const asked = new Map<string, Asked>();
        const scans = new Map<string, number>();
        for (const line of lines) {
            if (line.dir === 'end' && line.by !== 'page') this.ended(line);
            else if (line.dir === 'out' && body(line).type !== 'send') this.ask(line, asked);
            else if (line.dir === 'in') this.hear(line, asked, scans);
        }
    }

    private ended(line: Line): void {
        const end = typeof line.data === 'string' ? line.data : 'Native host has exited.';
        this.unasked.push({ at: line.at, end });
    }

    private ask(line: Line, asked: Map<string, Asked>): void {
        const message = body(line);
        const answer: Answer = { delay: 0 };
        const key = keyOf(live(message));
        this.answers.set(key, [...(this.answers.get(key) ?? []), answer]);
        asked.set(message.request_id as string, { at: line.at, answer });
    }

    private hear(line: Line, asked: Map<string, Asked>, scans: Map<string, number>): void {
        const data = body(line);
        const request = asked.get(data.request_id as string);
        if (request !== undefined) {
            request.answer.delay = line.at - request.at;
            request.answer.event = data;
            if (data.status === 'started') scans.set(data.scan_handle as string, line.at);
        } else if (data.type === 'device_found') {
            this.foundBy(data, line.at, scans);
        } else if (data.type !== 'message' && data.type !== 'sent') {
            this.unasked.push({ at: line.at, event: data });
        }
    }

    private foundBy(data: Message, at: number, scans: Map<string, number>): void {
        const scan = data.scan_handle as string;
        const delay = at - (scans.get(scan) ?? at);
        this.found.set(scan, [...(this.found.get(scan) ?? []), { delay, event: data }]);
    }
}

/** One port that the page opened, with what the record holds for it. */
interface PagePort {
    readonly number: number;
    readonly port: MockNativePort;
    readonly recorded: RecordedPort;
    /** How many of its posts were answered. */
    seen: number;
}

/** The phone half of one link. */
export class Link {
    private side: PhoneSide | null = null;
    private sequence = 1n;

    constructor(
        readonly handle: string,
        private readonly emit: (event: Message) => Promise<void>,
        private readonly phone: TestPhone,
        private readonly pull: Uint8Array,
    ) {}

    /** Answers one record of the page, as the phone would. */
    async take(record: Uint8Array): Promise<void> {
        if (record[0] === FrameType.RECONNECT_HELLO) await this.hello(record);
        else if (record[0] === FrameType.RECONNECT_SIGNATURE) await this.signature(record);
        else await this.answer(((record[3] ?? 0) << 8) | (record[4] ?? 0));
    }

    /** Sends one record of the phone. */
    async send(type: number, content: Uint8Array): Promise<void> {
        if (this.side === null) throw new Error('this link has no session');
        const record = await this.side.applicationFrame(type, this.sequence, content);
        this.sequence += 1n;
        await this.deliver(record);
    }

    private async hello(record: Uint8Array): Promise<void> {
        this.side = new PhoneSide(this.phone);
        await this.deliver(await this.side.acceptClientHello(decodeFrame(record).payload));
        await this.deliver(await this.side.signatureFrame());
    }

    private async signature(record: Uint8Array): Promise<void> {
        await this.side?.acceptClientSignature(decodeFrame(record).payload);
    }

    private async answer(type: number): Promise<void> {
        if (type === RecordType.RECONNECT_CONFIRM && this.side !== null) {
            await this.deliver(await this.side.confirmFrame());
        }
        if (type === RecordType.PULL_REQUEST) await this.send(RecordType.PULL_EVENTS, this.pull);
    }

    private deliver(record: Uint8Array): Promise<void> {
        return this.emit({
            envelope_version: 1,
            api_version: 1,
            type: 'message',
            connection_handle: this.handle,
            record_base64: Buffer.from(record).toString('base64'),
        });
    }
}

function readRecord(record: string): Line[] {
    return readFileSync(resolve(EVIDENCE, record, 'log.jsonl'), 'utf8')
        .split('\n')
        .filter((text) => text !== '')
        .map((text) => JSON.parse(text) as Line);
}

/** The first two addresses that the page asks for: those of the two remembered phones. */
function rememberedAddresses(lines: Line[]): string[] {
    const asked = lines
        .filter((line) => line.dir === 'out' && body(line).type === 'connect')
        .map((line) => body(line).platform_hint)
        .filter((hint): hint is string => typeof hint === 'string');
    return [...new Set(asked)].slice(0, 2);
}

function matches(message: Message, fields: Message): boolean {
    return Object.entries(fields).every(([key, value]) => message[key] === value);
}

export class RecordedRun {
    readonly links = new Map<string, Link>();
    /** What the page was sent, to send it again. */
    readonly delivered: { port: number; message: Message }[] = [];
    private readonly sent: { at: number; message: Message }[] = [];
    private readonly pages: PagePort[] = [];
    private readonly due: Due[] = [];
    private readonly count = new Map<number, number>();
    private opened = 0;
    private base = 0;

    private constructor(
        readonly name: string,
        private readonly lines: Line[],
        private readonly ports: RecordedPort[],
        readonly fixture: AppFixture,
        private readonly addresses: Map<string, number>,
        private readonly options: ReplayOptions,
    ) {}

    /** Starts the page against the record in this folder below `docs/evidence`. */
    static start(record: string, options: ReplayOptions = {}): Promise<RecordedRun> {
        return RecordedRun.play(record, readRecord(record), options);
    }

    static async play(
        name: string,
        lines: Line[],
        options: ReplayOptions = {},
    ): Promise<RecordedRun> {
        const last = Math.max(...lines.map((line) => line.port));
        const ports = Array.from(
            { length: last },
            (_, index) => new RecordedPort(lines.filter((line) => line.port === index + 1)),
        );
        const [first, second] = rememberedAddresses(lines);
        const fixture = await createAppFixture({
            automatic: true,
            codes: noCodes(),
            extraPhones: 1,
            hint: first,
            extraHints: second === undefined ? [] : [second],
            ...options,
        });
        const known = [first, second].flatMap((hint, index) =>
            hint === undefined ? [] : [[hint, index] as const],
        );
        const addresses = new Map([...known, ...Object.entries(options.phoneAt ?? {})]);
        const run = new RecordedRun(name, lines, ports, fixture, addresses, options);
        run.base = (lines.find((line) => line.dir === 'open')?.at ?? 0) - fixture.clock.now();
        void fixture.app.start();
        await run.settle();
        return run;
    }

    /** The recorded time of the nth message of the page or host with these fields, from 1. */
    time(fields: Message, nth = 1, dir: 'out' | 'in' = 'out'): number {
        const found = this.lines.filter((line) => line.dir === dir && matches(body(line), fields));
        const line = found[nth - 1];
        if (line === undefined) {
            throw new Error(`${this.name} has no ${nth}. ${JSON.stringify(fields)}`);
        }
        return line.at;
    }

    /** How many messages of the page have these fields in the record. */
    recorded(fields: Message): number {
        return this.lines.filter((line) => line.dir === 'out' && matches(body(line), fields))
            .length;
    }

    /** When the page posted the nth message with these fields in this replay, from 1. */
    postedAt(fields: Message, nth = 1): number {
        const found = this.sent.filter(({ message }) => matches(message, fields))[nth - 1];
        if (found === undefined) throw new Error(`no post ${JSON.stringify(fields)}`);
        return found.at;
    }

    /** What the page posted on all ports; without a type, all but the records to phones. */
    posts(type?: string): Message[] {
        return this.fixture.ports
            .flatMap((port) => port.posted as Message[])
            .filter((message) =>
                type === undefined ? message.type !== 'send' : message.type === type,
            );
    }

    get now(): number {
        return this.fixture.clock.now() + this.base;
    }

    get end(): number {
        return Math.max(...this.lines.map((line) => line.at));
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
        const [ready] = this.due
            .filter((entry) => entry.at <= this.now)
            .sort((a, b) => a.at - b.at);
        if (ready === undefined) return false;
        this.due.splice(this.due.indexOf(ready), 1);
        await ready.run();
        return true;
    }

    private readPosts(): boolean {
        let news = false;
        this.fixture.ports.forEach((port, index) => {
            const page = this.pages[index] ?? this.open(port, index);
            const posted = port.posted as Message[];
            for (const message of posted.slice(page.seen)) {
                news = true;
                this.sent.push({ at: this.now, message });
                this.answer(page, message);
                page.seen += 1;
            }
        });
        return news;
    }

    private open(port: MockNativePort, index: number): PagePort {
        const number = index + 1;
        const recorded = this.ports[index];
        if (recorded === undefined) {
            throw new Error(`${this.name}: the page opened port ${number}, not recorded`);
        }
        const page: PagePort = { number, port, recorded, seen: 0 };
        this.pages[index] = page;
        if (index === 0) this.opened = this.now;
        for (const { at, event, end } of recorded.unasked) {
            const run = (): Promise<void> =>
                event === undefined ? port.disconnect(end) : this.emit(page, live(event));
            this.due.push({ at, run });
        }
        return page;
    }

    private emit(page: PagePort, message: Message): Promise<void> {
        this.delivered.push({ port: page.number, message });
        return page.port.emit(message);
    }

    private answer(page: PagePort, message: Message): void {
        if (message.type === 'send') {
            this.answerSend(page, message);
            return;
        }
        const key = keyOf(message);
        const answer = this.nextAnswer(page, key);
        if (answer === undefined) this.fail(`no recorded answer to ${key}`, page);
        const { event } = answer;
        if (event === undefined) {
            if (this.options.staysOpen?.includes(key)) return;
            this.fail(`the record does not answer ${key}`, page);
        }
        this.due.push({
            at: this.now + answer.delay,
            run: () => this.reply(page, message, event),
        });
    }

    private nextAnswer(page: PagePort, key: string): Answer | undefined {
        const { answers } = page.recorded;
        const own = answers.get(key)?.shift();
        const lender = this.options.answeredAs?.[key];
        if (own !== undefined || lender === undefined) return own;
        return answers.get(lender)?.shift();
    }

    private fail(what: string, page: PagePort): never {
        const at = this.now - this.opened;
        throw new Error(`${this.name}: ${what} on port ${page.number} at ${at} ms`);
    }

    private async reply(page: PagePort, request: Message, event: Message): Promise<void> {
        if (event.type === 'connected') this.link(page, event);
        if (event.status === 'started') this.scan(page, event.scan_handle as string);
        if (event.status === 'stopped') this.drop(event.scan_handle as string);
        await this.emit(page, { ...live(event), request_id: request.request_id });
    }

    private scan(page: PagePort, scan: string): void {
        for (const { delay, event } of page.recorded.found.get(scan) ?? []) {
            const run = (): Promise<void> => this.emit(page, live(event));
            this.due.push({ at: this.now + delay, run, scan });
        }
    }

    /** A host finds nothing for a search that is stopped, whenever the record found it. */
    private drop(scan: string): void {
        const rest = this.due.filter((entry) => entry.scan !== scan);
        this.due.splice(0, this.due.length, ...rest);
    }

    private link(page: PagePort, event: Message): void {
        const number = this.addresses.get(event.platform_hint as string);
        const { fixture } = this;
        const phones = [fixture.phone, ...fixture.extra.map((extra) => extra.phone)];
        const phone = number === undefined ? undefined : phones[number];
        if (number === undefined || phone === undefined) {
            throw new Error(`${this.name}: which phone is at ${String(event.platform_hint)}?`);
        }
        const count = (this.count.get(number) ?? 0) + 1;
        this.count.set(number, count);
        const pull = this.options.pull?.(number, count) ?? Uint8Array.of(0);
        const handle = handleOf(event.connection_handle as string);
        const emit = (message: Message): Promise<void> => this.emit(page, message);
        this.links.set(handle, new Link(handle, emit, phone, pull));
    }

    private answerSend(page: PagePort, message: Message): void {
        const handle = message.connection_handle as string;
        const record = Uint8Array.from(Buffer.from(message.record_base64 as string, 'base64'));
        this.due.push({
            at: this.now,
            run: async () => {
                await this.emit(page, {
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
