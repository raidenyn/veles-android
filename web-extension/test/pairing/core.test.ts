import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// The WASM package is generated, git-ignored output of `./gradlew rustWasm`.
const PACKAGE_BYTES = new URL('../../rust-wasm/pkg/veles_crypto_bg.wasm', import.meta.url);

interface Fixture {
    id: string;
    expected: { outputs: { ctx: string } };
}

/** The frozen public pairing context from the shared OTP-02 fixture. */
function pairingContext(): Uint8Array {
    const document = JSON.parse(
        readFileSync(new URL('../../../protocol/v1/fixtures/crypto.json', import.meta.url), 'utf8'),
    ) as { fixtures: Fixture[] };
    const fixture = document.fixtures.find((entry) => entry.id === 'veles-pairing-code-000000');
    if (fixture === undefined) throw new Error('missing veles-pairing-code-000000 fixture');
    return Uint8Array.from(
        (fixture.expected.outputs.ctx.slice(2).match(/../g) ?? []).map((byte) =>
            Number.parseInt(byte, 16),
        ),
    );
}

describe('pairing core', () => {
    it('loads_wasm_and_round_trips_start_close', async () => {
        const { initPairingCore, PairingExecution, openHandleCount } =
            await import('../../src/pairing/core');
        await initPairingCore(readFileSync(PACKAGE_BYTES));

        expect(openHandleCount()).toBe(0);
        const { execution, point } = PairingExecution.start('000042', pairingContext());
        expect(point).toHaveLength(65);
        expect(point[0]).toBe(4);
        expect(openHandleCount()).toBe(1);

        execution.close();
        execution.close();
        expect(openHandleCount()).toBe(0);
    });

    it('missing_package_gives_clear_error', async () => {
        // A fresh module instance so the successful initialization above cannot
        // satisfy this loader.
        vi.resetModules();
        const { initPairingCore } = await import('../../src/pairing/core');
        await expect(
            initPairingCore(new URL('./missing-package/veles_crypto_bg.wasm', import.meta.url)),
        ).rejects.toThrow(/rustWasm/);
    });

    it('start_closes_the_allocated_handle_when_the_payload_is_malformed', async () => {
        // The core allocated a handle before answering; an unusable payload must not leak it
        // (only eight handles exist, and every exit path must close the one it allocated).
        const handle = [1, 2, 3, 4, 5, 6, 7, 8];
        // The wrapper erases each command, so the test keeps a copy.
        const sent: number[][] = [];
        const pairingCommand = vi.fn((command: Uint8Array) => {
            sent.push(Array.from(command));
            if (command[1] === 1) return Uint8Array.from([0, ...handle]);
            return Uint8Array.from([0]);
        });
        vi.doMock('../../rust-wasm/pkg/veles_crypto.js', () => ({
            default: async () => Promise.resolve(),
            pairing_command: pairingCommand,
        }));
        vi.resetModules();
        try {
            const { PairingExecution, openHandleCount } = await import('../../src/pairing/core');
            expect(() => PairingExecution.start('000042', pairingContext())).toThrow(
                /start returned 8 bytes/,
            );
            expect(sent).toEqual([
                // start: protocol version, OP_START, role B, six code bytes, context
                expect.arrayContaining([1, 1, 2]),
                // close: protocol version, OP_CLOSE, the leaked handle
                [1, 5, ...handle],
            ]);
            expect(openHandleCount()).toBe(0);
        } finally {
            vi.doUnmock('../../rust-wasm/pkg/veles_crypto.js');
            vi.resetModules();
        }
    });

    /** A core that keeps every array it got and returned. */
    async function recordedCore(startAnswer: number[]) {
        const kept: Uint8Array[] = [];
        const answers: Record<number, number[]> = {
            1: startAnswer,
            2: [0],
            3: [0, ...new Array<number>(32).fill(7)],
            4: [0, ...new Array<number>(16).fill(9)],
            5: [0],
        };
        vi.doMock('../../rust-wasm/pkg/veles_crypto.js', () => ({
            default: async () => Promise.resolve(),
            pairing_command: (command: Uint8Array) => {
                const response = Uint8Array.from(answers[command[1]]);
                kept.push(command, response);
                return response;
            },
        }));
        vi.resetModules();
        const core = await import('../../src/pairing/core');
        return { PairingExecution: core.PairingExecution, kept };
    }

    const zeros = (arrays: Uint8Array[]) =>
        arrays.every((array) => array.every((byte) => byte === 0));
    const START = [0, ...new Array<number>(8).fill(1), ...new Array<number>(65).fill(4)];

    async function inRecordedCore(
        startAnswer: number[],
        use: (core: Awaited<ReturnType<typeof recordedCore>>) => void,
    ) {
        try {
            use(await recordedCore(startAnswer));
        } finally {
            vi.doUnmock('../../rust-wasm/pkg/veles_crypto.js');
            vi.resetModules();
        }
    }

    it('erases every command and response of a whole pairing', async () => {
        await inRecordedCore(START, ({ PairingExecution, kept }) => {
            const { execution, point } = PairingExecution.start('000042', pairingContext());
            expect(zeros(kept)).toBe(true);
            execution.exchange(new Uint8Array(65).fill(2));
            const confirmation = execution.confirm(new Uint8Array(32).fill(3));
            const key = execution.finish();
            execution.close();

            expect(kept).toHaveLength(10);
            expect(zeros(kept)).toBe(true);
            expect(point).toEqual(new Uint8Array(65).fill(4));
            expect(confirmation).toEqual(new Uint8Array(32).fill(7));
            expect(key).toEqual(new Uint8Array(16).fill(9));
        });
    });

    it.each([
        ['status 1', [1]],
        ['status 2', [2]],
        ['status 4', [4]],
        ['a wrong length', [0, ...new Array<number>(8).fill(1)]],
    ])('erases the buffers of a start answered with %s', async (_name, answer) => {
        await inRecordedCore(answer, ({ PairingExecution, kept }) => {
            expect(() => PairingExecution.start('000042', pairingContext())).toThrow();
            expect(kept.length).toBeGreaterThan(0);
            expect(zeros(kept)).toBe(true);
        });
    });
});
