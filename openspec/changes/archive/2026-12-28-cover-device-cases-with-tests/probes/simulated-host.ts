import { connect } from 'node:net';
import { decodeFrame } from '../../src/session/frames';
import { RecordType } from '../../src/session/wire';
import { eventBytes } from '../../test/delivery/event-bytes';
import { TestPhone } from '../../test/session/client-harness';
import { PhoneSide } from '../../test/session/phone-side';

type Message = Record<string, unknown>;
interface Phone {
    installationId: string;
    hint: string;
    privateKey: JsonWebKey;
    publicKey: JsonWebKey;
    waiting: { n: number; code: string }[];
    absent?: boolean;
}
interface Setup {
    name: string;
    phones: Phone[];
}

const BASE = { envelope_version: 1, api_version: 1 };
function send(event: Message): void {
    const body = Buffer.from(JSON.stringify({ ...BASE, ...event }));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([length, body]));
}
const control = connect(process.argv[2]);
const report = (event: Message): void => void control.write(JSON.stringify(event) + '\n');
let setup: Setup;
class Link {
    private queue: Uint8Array[] = [];
    private waiter: ((b: Uint8Array) => void) | null = null;
    private side!: PhoneSide;
    private sequence = 1n;
    constructor(
        readonly handle: string,
        readonly phone: Phone,
    ) {}
    take(bytes: Uint8Array): void {
        const w = this.waiter;
        if (w) {
            this.waiter = null;
            w(bytes);
        } else this.queue.push(bytes);
    }
    next(): Promise<Uint8Array> {
        const b = this.queue.shift();
        return b ? Promise.resolve(b) : new Promise((r) => (this.waiter = r));
    }
    deliver(record: Uint8Array): void {
        send({
            type: 'message',
            connection_handle: this.handle,
            record_base64: Buffer.from(record).toString('base64'),
        });
    }
    event(n: number, code: string): number[] {
        return eventBytes({
            phoneId: this.phone.installationId,
            n,
            code,
            merchant: 'Fixture Shop',
            lifetimeSeconds: 600,
        });
    }
    async signIn(): Promise<void> {
        const curve = { name: 'ECDSA', namedCurve: 'P-256' };
        const identity = {
            privateKey: await crypto.subtle.importKey('jwk', this.phone.privateKey, curve, false, [
                'sign',
            ]),
            publicKey: await crypto.subtle.importKey('jwk', this.phone.publicKey, curve, true, [
                'verify',
            ]),
        } as CryptoKeyPair;
        const side = new PhoneSide(
            await TestPhone.create({
                identity,
                installationId: Uint8Array.from(Buffer.from(this.phone.installationId, 'hex')),
            }),
        );
        this.side = side;
        this.deliver(await side.acceptClientHello(decodeFrame(await this.next()).payload, null));
        this.deliver(await side.signatureFrame());
        await side.acceptClientSignature(decodeFrame(await this.next()).payload);
        await this.next();
        this.deliver(await side.confirmFrame());
        await this.next();
        const events = this.phone.waiting.flatMap((e) => this.event(e.n, e.code));
        await this.app(RecordType.PULL_EVENTS, [this.phone.waiting.length, ...events]);
        report({ type: 'signed-in', phone: this.phone.hint });
    }
    async app(type: number, body: number[]): Promise<void> {
        this.deliver(await this.side.applicationFrame(type, this.sequence, Uint8Array.from(body)));
        this.sequence += 1n;
    }
    push(n: number, code: string): Promise<void> {
        return this.app(RecordType.PUSH_EVENT, this.event(n, code));
    }
}
const links = new Map<string, Link>();
let next = 1;
const handleOf = (): string => (next++).toString(16).padStart(16, '0');
const ANSWERS: Record<string, (m: Message) => void> = {
    hello: ({ request_id }) =>
        send({
            type: 'ready',
            request_id,
            bridge_version: 'veles-bridge-' + setup.name,
            platform: 'windows',
            capabilities: ['veles_record_v1'],
        }),
    start_scan: ({ request_id }) =>
        send({ type: 'scan_state', request_id, scan_handle: 'a'.repeat(16), status: 'started' }),
    stop_scan: ({ request_id, scan_handle }) =>
        send({ type: 'scan_state', request_id, scan_handle, status: 'stopped' }),
    connect: ({ request_id, platform_hint }) => {
        const phone = setup.phones.find((p) => p.hint === platform_hint);
        if (phone === undefined || phone.absent) {
            send({
                type: 'error',
                request_id,
                code: 'connect_failed',
                recoverability: 'retryable',
                stage: 'unreachable',
            });
            return;
        }
        const link = new Link(handleOf(), phone);
        links.set(link.handle, link);
        send({ type: 'connected', request_id, connection_handle: link.handle, platform_hint });
        void link.signIn();
    },
    send: ({ request_id, connection_handle, record_base64 }) => {
        send({ type: 'sent', request_id, connection_handle });
        links
            .get(connection_handle as string)
            ?.take(Uint8Array.from(Buffer.from(record_base64 as string, 'base64')));
    },
    disconnect: ({ request_id, connection_handle }) => {
        links.delete(connection_handle as string);
        send({ type: 'disconnected', request_id, connection_handle });
    },
    shutdown: ({ request_id }) => send({ type: 'shutdown_complete', request_id }),
};
function read(chunk: Buffer): void {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 4 && buffered.length >= 4 + buffered.readUInt32LE()) {
        const end = 4 + buffered.readUInt32LE();
        const message = JSON.parse(buffered.subarray(4, end).toString()) as Message;
        buffered = buffered.subarray(end);
        report({ type: 'posted', message: message.type });
        ANSWERS[message.type as string]?.(message);
    }
}
let buffered = Buffer.alloc(0);
let lines = '';
control.on('data', (chunk) => {
    lines += chunk.toString();
    for (let at = lines.indexOf('\n'); at >= 0; at = lines.indexOf('\n')) {
        const command = JSON.parse(lines.slice(0, at)) as Message;
        lines = lines.slice(at + 1);
        if (command.type === 'setup') {
            setup = command.setup as Setup;
            process.stdin.on('data', read);
        }
        if (command.type === 'push')
            void [...links.values()]
                .find((l) => l.phone.hint === command.phone)
                ?.push(command.n as number, command.code as string);
    }
});
process.stdin.on('end', () => process.exit(0));
report({ type: 'started', pid: process.pid });
