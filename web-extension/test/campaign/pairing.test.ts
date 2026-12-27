import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

import { ClientMachine } from '../../src/pairing/client-machine';
import { PairingExecution, initPairingCore, openHandleCount } from '../../src/pairing/core';
import { PairingFrameType, encodePairingFrame } from '../../src/pairing/frames';
import { RecordType } from '../../src/session/wire';
import { SessionClock, createTestTrust, type TestTrust } from '../connector/session-harness';
import { PACKAGE_BYTES, PhonePeer, contextOf } from '../pairing/enrollment-harness';
import { CAMPAIGN_TIMEOUT_MS, SeededInput, campaign } from './seeded';

const SEED = 0x50414952;
const RUNS = 300;
const WASM_RUNS = 200;
const PHONE_STEPS = 5;
const CODE = '000042';

beforeAll(async () => {
    await initPairingCore(readFileSync(PACKAGE_BYTES));
});

/** The phone's messages of one enrollment, each made from what the client answered before. */
class Exchange {
    /** What the client answered to the last message. */
    out: Uint8Array[];

    private constructor(
        readonly machine: ClientMachine,
        readonly phone: PhonePeer,
        readonly trust: TestTrust,
    ) {
        this.out = [machine.start()];
    }

    static async create(): Promise<Exchange> {
        const clock = new SessionClock();
        const trust = await createTestTrust(clock);
        // The machine checks the MAC itself; the store's own verifier is not the subject here.
        trust.bindVerifier(async () => true);
        const phone = await PhonePeer.create({ code: CODE });
        const machine = new ClientMachine({
            core: PairingExecution,
            repo: trust.repository,
            clock: clock.now,
            code: CODE,
        });
        return new Exchange(machine, phone, trust);
    }

    private answer(index = 0): Uint8Array {
        const frame = this.out[index];
        if (frame === undefined) throw new Error('the client sent nothing');
        return frame;
    }

    async message(step: number): Promise<Uint8Array> {
        switch (step) {
            case 0:
                return this.phone.offerFor(this.answer());
            case 1:
                return encodePairingFrame(
                    PairingFrameType.CA,
                    this.phone.acceptPoint(this.answer()),
                );
            case 2:
                await this.phone.acceptConfirmB(this.answer());
                return this.phone.identityFrame();
            case 3:
                await this.phone.acceptClientIdentity(this.answer());
                return this.phone.prepareFrame();
            default:
                await this.phone.openClientRecord(await this.machine.commit());
                return this.phone.completeFrame();
        }
    }

    async deliver(message: Uint8Array): Promise<void> {
        this.out = await this.machine.onFrame(message);
    }

    async states(): Promise<string[]> {
        return (await this.trust.peers()).map((peer) => peer.state);
    }

    close(): void {
        this.phone.close();
    }
}

/** Steps after the changed one: the client must refuse one of them or take none at all. */
async function sendRest(exchange: Exchange, from: number): Promise<void> {
    for (let step = from; step < PHONE_STEPS && !exchange.machine.failed; step += 1) {
        const next = await exchange.message(step).catch(() => null);
        if (next === null) return;
        await exchange.deliver(next);
    }
}

async function expectRefused(exchange: Exchange, last: Uint8Array): Promise<void> {
    expect(exchange.machine.state).not.toBe('active');
    const states = await exchange.states();
    expect(states.filter((state) => state !== 'pending')).toEqual([]);
    expect(states.length).toBeLessThanOrEqual(1);
    if (!exchange.machine.failed) return;
    expect(exchange.machine.enrollmentKeysForTest()).toBeNull();
    await expect(exchange.machine.onFrame(last)).resolves.toEqual([]);
}

async function changedExchange(input: SeededInput, changed: number, repeat: boolean) {
    const exchange = await Exchange.create();
    let previous: Uint8Array = new Uint8Array(0);
    for (let step = 0; step < changed; step += 1) {
        previous = await exchange.message(step);
        await exchange.deliver(previous);
    }
    const valid = await exchange.message(changed);
    const hostile = repeat && changed > 0 ? previous : input.mutate(valid);
    await exchange.deliver(hostile);
    await sendRest(exchange, changed + 1);
    await expectRefused(exchange, hostile);
    await exchange.machine.onDisconnect();
    exchange.close();
    expect(openHandleCount()).toBe(0);
}

/** The whole exchange; returns the client's last acknowledgement. */
async function activate(exchange: Exchange): Promise<Uint8Array> {
    for (let step = 0; step < PHONE_STEPS; step += 1) {
        await exchange.deliver(await exchange.message(step));
    }
    return exchange.out[0] ?? new Uint8Array(0);
}

describe('the client machine takes hostile messages', () => {
    it('activates with the unchanged exchange', async () => {
        const exchange = await Exchange.create();
        await activate(exchange);
        expect(exchange.machine.state).toBe('active');
        exchange.close();
    });

    it(
        'keeps its record for the recovery when its last acknowledgement changes',
        async () => {
            await campaign('last-acknowledgement', SEED, RUNS, async (input) => {
                const exchange = await Exchange.create();
                const ack = await activate(exchange);
                await expect(exchange.phone.openClientRecord(input.mutate(ack))).rejects.toThrow();
                await expect(exchange.phone.openClientRecord(ack)).resolves.toBe(
                    RecordType.ACTIVATION_ACK,
                );
                await expect(exchange.states()).resolves.toEqual(['active_activation_pending']);
                expect(exchange.machine.enrollmentKeysForTest()).toBeNull();
                exchange.close();
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'never activates after a changed or repeated message',
        async () => {
            await campaign('pairing', SEED, RUNS, (input, run) =>
                changedExchange(input, run % PHONE_STEPS, input.int(4) === 0),
            );
        },
        CAMPAIGN_TIMEOUT_MS,
    );
});

/** A command of the core, refused with its documented error or answered. */
function answers(command: () => unknown): void {
    try {
        command();
    } catch (error) {
        expect((error as Error).message).toMatch(/^pairing (core|code|execution) /);
    }
}

describe('the WASM core takes hostile input', () => {
    it(
        'answers or refuses, and keeps no handle',
        async () => {
            const context = contextOf(
                new Uint8Array(16).fill(1),
                new Uint8Array(16).fill(2),
                new Uint8Array(16).fill(3),
                Uint8Array.of(1, 2),
                Uint8Array.of(1, 3),
            );
            await campaign('wasm', SEED, WASM_RUNS, (input) => {
                const { execution, point } = PairingExecution.start(CODE, context);
                try {
                    answers(() => execution.exchange(input.mutate(point)));
                    answers(() => execution.confirm(input.bytes(64)));
                    answers(() => execution.finish());
                    answers(() =>
                        PairingExecution.start(CODE, input.mutate(context)).execution.close(),
                    );
                } finally {
                    execution.close();
                }
                expect(openHandleCount()).toBe(0);
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );
});
