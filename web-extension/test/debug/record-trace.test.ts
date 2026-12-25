import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { RecordTrace, TRACE_MAX, type TracedController } from '../../src/debug/record-trace';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const INSTALLATION_ID = '00112233445566778899aabbccddeeff';

function setup() {
    let listener: ((record: { connectionHandle: string; bytes: Uint8Array }) => void) | null = null;
    const sent: string[] = [];
    const result = Promise.resolve('the result');
    const controller: TracedController = {
        onRecord(next) {
            listener = next;
            return () => {
                listener = null;
            };
        },
        send(handle) {
            sent.push(handle);
            return result;
        },
    };
    const first = controller.send;
    const trace = new RecordTrace(
        controller,
        async (bytes) => sha(bytes),
        () => 7,
    );
    const receive = (handle: string, bytes: Uint8Array) =>
        listener?.({ connectionHandle: handle, bytes });
    return { controller, first, trace, receive, sent, result };
}

describe('record trace', () => {
    it('records nothing before it starts', async () => {
        const { controller, trace, receive } = setup();

        receive('c1', Uint8Array.of(1));
        await controller.send('c1', Uint8Array.of(2));

        expect((await trace.read({})).entries).toEqual([]);
    });

    it('keeps size, direction, link and hash of each record, also of erased bytes', async () => {
        const { controller, trace, receive } = setup();
        trace.start();
        const inbound = Uint8Array.of(1, 2, 3);
        const outbound = Uint8Array.of(4, 5);

        receive('c1', inbound);
        inbound.fill(0);
        void controller.send('c2', outbound);
        outbound.fill(0);

        expect((await trace.read({ c1: 'Pixel 8' })).entries).toEqual([
            { at: 7, direction: 'in', handle: 'c1', bytes: 3, sha256: sha(Uint8Array.of(1, 2, 3)) },
            { at: 7, direction: 'out', handle: 'c2', bytes: 2, sha256: sha(Uint8Array.of(4, 5)) },
        ]);
    });

    it('returns no record that arrived while it waited for the hashes', async () => {
        const waiting: (() => void)[] = [];
        let listener: ((record: { connectionHandle: string; bytes: Uint8Array }) => void) | null =
            null;
        const trace = new RecordTrace(
            {
                onRecord(next) {
                    listener = next;
                    return () => {
                        listener = null;
                    };
                },
                send: () => Promise.resolve(),
            },
            (bytes) => new Promise((done) => waiting.push(() => done(sha(bytes)))),
            () => 7,
        );
        trace.start();
        const receive = (byte: number) =>
            listener?.({ connectionHandle: 'c1', bytes: Uint8Array.of(byte) });
        receive(1);

        const reading = trace.read({});
        receive(2);
        waiting[0]();

        expect((await reading).entries.map((entry) => entry.sha256)).toEqual([
            sha(Uint8Array.of(1)),
        ]);
    });

    it('drops the record past its limit and says so', async () => {
        const { trace, receive } = setup();
        trace.start();

        for (let n = 0; n < TRACE_MAX; n += 1) receive('c1', Uint8Array.of(1));
        expect((await trace.read({})).truncated).toBe(false);
        receive('c1', Uint8Array.of(1));

        const read = await trace.read({});
        expect(read.entries).toHaveLength(TRACE_MAX);
        expect(read.truncated).toBe(true);
    });

    it('hands the send on once, with its own result', () => {
        const { controller, sent, result, trace } = setup();
        trace.start();

        expect(controller.send('c1', Uint8Array.of(1))).toBe(result);
        expect(sent).toEqual(['c1']);
    });

    it('gives send back when it is disposed', () => {
        const { controller, first, trace } = setup();
        expect(controller.send).not.toBe(first);

        trace.dispose();

        expect(controller.send).toBe(first);
    });

    it('holds no installation id and no record bytes', async () => {
        const { trace, receive } = setup();
        trace.start();
        receive('c1', new TextEncoder().encode('424242 secret'));

        const json = JSON.stringify(await trace.read({ c1: 'Pixel 8' }));

        expect(json).not.toContain(INSTALLATION_ID);
        expect(json).not.toContain('424242 secret');
        expect(json).toContain('veles-debug-trace');
    });
});
