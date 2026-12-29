// A Native Messaging host for the browser checks, started by Chromium itself. It plays paired
// phones that sign in and deliver codes, and it reports to the test script over a Unix socket,
// which also gives it its phones and commands.
import { connect } from 'node:net';

import { decodeFrame } from '../../src/session/frames';
import { RecordType } from '../../src/session/wire';
import { eventBytes } from '../delivery/event-bytes';
import { TestPhone } from '../session/client-harness';
import { PhoneSide } from '../session/phone-side';

type Message = Record<string, unknown>;

interface Code {
    n: number;
    code: string;
    /** Seconds; 600 by default, 0 for a code that has expired. */
    lifetime?: number;
}

interface Phone {
    installationId: string;
    hint: string;
    privateKey: JsonWebKey;
    publicKey: JsonWebKey;
    /** The codes that the phone gives at the pull. */
    waiting: Code[];
}

const [, , socket = '', name = '', api = 'api=1'] = process.argv;
/** The API versions this host speaks, from the argument `api=<list>`. */
const SUPPORTED = api.slice('api='.length).split(',').map(Number);
let version = 1;
const control = connect(socket);
const links = new Map<string, Link>();
let phones: Phone[] = [];
let handles = 0;

const report = (event: Message): void => void control.write(`${JSON.stringify(event)}\n`);

function write(event: Message, done?: () => void): void {
    const body = Buffer.from(JSON.stringify({ envelope_version: 1, ...event }));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([length, body]), done);
}

const send = (event: Message): void => write({ api_version: version, ...event });

/** The highest version both speak; without one, the host's error and its end, as the real one. */
function negotiate({ request_id, api_versions }: Message): void {
    const offered = api_versions as number[];
    const common = SUPPORTED.filter((each) => offered.includes(each));
    if (common.length === 0) {
        // Before `ready` the extension takes an error only without an API version.
        write(
            {
                type: 'error',
                request_id,
                code: 'incompatible_api',
                recoverability: 'fatal',
                stage: 'negotiation',
            },
            () => process.exit(2),
        );
        return;
    }
    version = Math.max(...common);
    send({
        type: 'ready',
        request_id,
        bridge_version: `veles-bridge-${name}`,
        platform: 'windows',
        capabilities: ['veles_record_v1'],
    });
}

const bytes = (base64: unknown): Uint8Array =>
    Uint8Array.from(Buffer.from(base64 as string, 'base64'));

class Link {
    private readonly received: Uint8Array[] = [];
    private waiter: ((record: Uint8Array) => void) | null = null;
    private side: PhoneSide | null = null;
    private sequence = 1n;

    constructor(
        readonly handle: string,
        readonly phone: Phone,
    ) {}

    take(record: Uint8Array): void {
        const waiter = this.waiter;
        this.waiter = null;
        if (waiter === null) this.received.push(record);
        else waiter(record);
    }

    private next(): Promise<Uint8Array> {
        const record = this.received.shift();
        if (record !== undefined) return Promise.resolve(record);
        return new Promise((resolve) => (this.waiter = resolve));
    }

    private deliver(record: Uint8Array): void {
        send({
            type: 'message',
            connection_handle: this.handle,
            record_base64: Buffer.from(record).toString('base64'),
        });
    }

    private event({ n, code, lifetime = 600 }: Code): number[] {
        return eventBytes({
            phoneId: this.phone.installationId,
            n,
            code,
            merchant: 'Fixture Shop',
            lifetimeSeconds: lifetime,
        });
    }

    async signIn(): Promise<void> {
        const side = new PhoneSide(await identityOf(this.phone));
        this.side = side;
        this.deliver(await side.acceptClientHello(decodeFrame(await this.next()).payload, null));
        this.deliver(await side.signatureFrame());
        await side.acceptClientSignature(decodeFrame(await this.next()).payload);
        await this.next();
        this.deliver(await side.confirmFrame());
        await this.next();
        const events = this.phone.waiting.flatMap((code) => this.event(code));
        await this.application(RecordType.PULL_EVENTS, [this.phone.waiting.length, ...events]);
        report({ type: 'signed-in', phone: this.phone.hint });
    }

    private async application(type: number, body: number[]): Promise<void> {
        if (this.side === null) return;
        const record = await this.side.applicationFrame(type, this.sequence, Uint8Array.from(body));
        this.sequence += 1n;
        this.deliver(record);
    }

    push(code: Code): Promise<void> {
        return this.application(RecordType.PUSH_EVENT, this.event(code));
    }
}

async function identityOf(phone: Phone): Promise<TestPhone> {
    const curve = { name: 'ECDSA', namedCurve: 'P-256' };
    const load = (key: JsonWebKey, extractable: boolean, use: KeyUsage): Promise<CryptoKey> =>
        crypto.subtle.importKey('jwk', key, curve, extractable, [use]);
    return TestPhone.create({
        identity: {
            privateKey: await load(phone.privateKey, false, 'sign'),
            publicKey: await load(phone.publicKey, true, 'verify'),
        },
        installationId: Uint8Array.from(Buffer.from(phone.installationId, 'hex')),
    });
}

function open(requestId: unknown, hint: unknown): void {
    const phone = phones.find((candidate) => candidate.hint === hint);
    if (phone === undefined) {
        send({
            type: 'error',
            request_id: requestId,
            code: 'connect_failed',
            recoverability: 'retryable',
            stage: 'unreachable',
        });
        return;
    }
    handles += 1;
    const link = new Link(handles.toString(16).padStart(16, '0'), phone);
    links.set(link.handle, link);
    send({
        type: 'connected',
        request_id: requestId,
        connection_handle: link.handle,
        platform_hint: hint,
    });
    void link.signIn();
}

const ANSWERS: Record<string, (message: Message) => void> = {
    hello: negotiate,
    start_scan: ({ request_id }) =>
        send({ type: 'scan_state', request_id, scan_handle: 'a'.repeat(16), status: 'started' }),
    stop_scan: ({ request_id, scan_handle }) =>
        send({ type: 'scan_state', request_id, scan_handle, status: 'stopped' }),
    connect: ({ request_id, platform_hint }) => open(request_id, platform_hint),
    send: ({ request_id, connection_handle, record_base64 }) => {
        send({ type: 'sent', request_id, connection_handle });
        links.get(connection_handle as string)?.take(bytes(record_base64));
    },
    disconnect: ({ request_id, connection_handle }) => {
        links.delete(connection_handle as string);
        send({ type: 'disconnected', request_id, connection_handle });
    },
    shutdown: ({ request_id }) => send({ type: 'shutdown_complete', request_id }),
};

/** Calls `take` for each complete part of a stream; `split` returns the rest. */
function feed(stream: NodeJS.ReadableStream, split: (buffer: Buffer) => Buffer): void {
    let rest: Buffer = Buffer.alloc(0);
    stream.on('data', (chunk: Buffer) => {
        rest = split(Buffer.concat([rest, chunk]));
    });
}

function frames(buffer: Buffer): Buffer {
    let rest = buffer;
    while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32LE()) {
        const end = 4 + rest.readUInt32LE();
        const message = JSON.parse(rest.subarray(4, end).toString()) as Message;
        rest = rest.subarray(end);
        report({ type: 'posted', message: message.type });
        ANSWERS[message.type as string]?.(message);
    }
    return rest;
}

function command(message: Message): void {
    if (message.type === 'setup') {
        phones = message.phones as Phone[];
        // Chrome's first message waits in the pipe until the phones are known.
        feed(process.stdin, frames);
        return;
    }
    const link = [...links.values()].find((open) => open.phone.hint === message.phone);
    void link?.push(message as unknown as Code);
}

function lines(buffer: Buffer): Buffer {
    let rest = buffer;
    for (let at = rest.indexOf('\n'); at >= 0; at = rest.indexOf('\n')) {
        command(JSON.parse(rest.subarray(0, at).toString()) as Message);
        rest = rest.subarray(at + 1);
    }
    return rest;
}

feed(control, lines);
process.stdin.on('end', () => process.exit(0));
report({ type: 'started', pid: process.pid });
