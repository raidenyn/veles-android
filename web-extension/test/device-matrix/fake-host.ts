// A made-up Native Messaging host for a local run of the device tool. It answers like the contract,
// finds one device and never answers a connect to it. Test tool, not product code.

type Message = Record<string, unknown>;

const SCAN = 'a'.repeat(16);
const DEVICE = 'b'.repeat(16);
const BASE = { envelope_version: 1, api_version: 1 };

function send(event: Message): void {
    const body = Buffer.from(JSON.stringify({ ...BASE, ...event }));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(body.length);
    process.stdout.write(Buffer.concat([length, body]));
}

const scanState = (request_id: unknown, status: string): void =>
    send({ type: 'scan_state', request_id, scan_handle: SCAN, status });

const ANSWERS: Record<string, (message: Message) => void> = {
    hello: ({ request_id }) =>
        send({
            type: 'ready',
            request_id,
            bridge_version: 'veles-bridge-fake',
            platform: 'windows',
            capabilities: ['veles_record_v1'],
        }),
    start_scan: ({ request_id }) => {
        scanState(request_id, 'started');
        send({
            type: 'device_found',
            scan_handle: SCAN,
            device_handle: DEVICE,
            label: 'Made-up phone',
        });
    },
    stop_scan: ({ request_id }) => scanState(request_id, 'stopped'),
    shutdown: ({ request_id }) => send({ type: 'shutdown_complete', request_id }),
};

let buffered = Buffer.alloc(0);

process.stdin.on('data', (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk]);
    while (buffered.length >= 4 && buffered.length >= 4 + buffered.readUInt32LE()) {
        const end = 4 + buffered.readUInt32LE();
        const message = JSON.parse(buffered.subarray(4, end).toString()) as Message;
        buffered = buffered.subarray(end);
        ANSWERS[message.type as string]?.(message);
    }
});
process.stdin.on('end', () => process.exit(0));
