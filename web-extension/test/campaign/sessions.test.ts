import { describe, expect, it } from 'vitest';

import { decodeFrame } from '../../src/session/frames';
import type { SessionEffect } from '../../src/session/engine';
import { RecordType } from '../../src/session/wire';
import { PhoneHarness, sendBytes, completionToken } from '../session/client-harness';
import { PhoneSide } from '../session/phone-side';
import { CAMPAIGN_TIMEOUT_MS, SeededInput, campaign } from './seeded';

const SEED = 0x53455353;
const RUNS = 300;
const STEPS = 4;
const OPENING_STEPS = 3;

/** The phone's messages of one exchange, each made when the client's answers are in. */
class Exchange {
    private helloPayload: Uint8Array = new Uint8Array(0);

    private constructor(
        readonly harness: PhoneHarness,
        private readonly side: PhoneSide,
    ) {}

    static async create(): Promise<Exchange> {
        const harness = await PhoneHarness.create();
        const exchange = new Exchange(harness, new PhoneSide(harness.phone));
        exchange.helloPayload = (await harness.start()).clientHelloPayload;
        return exchange;
    }

    async message(step: number): Promise<Uint8Array> {
        switch (step) {
            case 0:
                return this.side.acceptClientHello(this.helloPayload);
            case 1:
                return this.side.signatureFrame();
            case 2:
                return this.side.confirmFrame();
            default:
                return this.side.applicationFrame(RecordType.APP_HEARTBEAT, 1n);
        }
    }

    /** Gives the engine a valid message and takes its answer. */
    async deliver(step: number, message: Uint8Array): Promise<void> {
        const effects = await this.harness.engine.onInbound(message);
        expect(effects.map((effect) => effect.kind)).not.toContain('close');
        if (step === 1) await this.answerSignature(effects);
    }

    private async answerSignature(effects: SessionEffect[]): Promise<void> {
        await this.side.acceptClientSignature(decodeFrame(sendBytes(effects)).payload);
        await this.harness.engine.onSendComplete(completionToken(effects, 1), true);
    }
}

/** Sends a message after the change and says whether the engine ended; it never opens. */
async function hostileStep(exchange: Exchange, message: Uint8Array): Promise<boolean> {
    const { engine } = exchange.harness;
    const effects = await engine.onInbound(message);
    const kinds = effects.map((effect) => effect.kind);
    expect(kinds).not.toContain('authenticated');
    expect(kinds).not.toContain('deliver');
    for (const effect of effects) {
        if (effect.kind === 'send' && effect.completionToken !== undefined) {
            await engine.onSendComplete(effect.completionToken, true);
        }
    }
    if (!kinds.includes('close')) return false;
    await expectEnded(exchange, message);
    return true;
}

/** After the terminal result the keys are gone and nothing more is processed. */
async function expectEnded(exchange: Exchange, message: Uint8Array): Promise<void> {
    const { engine, calls } = exchange.harness;
    await expect(engine.onInbound(message)).resolves.toEqual([]);
    expect(engine.isOpen).toBe(false);
    expect(engine.sessionClass).toBeNull();
    expect(engine.sessionIdPrefix).toBeNull();
    expect(engine.verifiedPhoneConfirm).toBeNull();
    expect(calls.upgrade).toEqual([]);
}

/** The messages that the phone can still make after a change; its own checks may stop it. */
async function sendRest(exchange: Exchange, from: number): Promise<void> {
    for (let step = from; step < OPENING_STEPS; step += 1) {
        const next = await exchange.message(step).catch(() => null);
        if (next === null || (await hostileStep(exchange, next))) return;
    }
}

/**
 * Runs an exchange with one change at `changed`, or the previous message in its place, and sends
 * the rest of it.
 */
async function changedExchange(input: SeededInput, changed: number, repeat: boolean) {
    const exchange = await Exchange.create();
    let previous: Uint8Array = new Uint8Array(0);
    for (let step = 0; step < changed; step += 1) {
        previous = await exchange.message(step);
        await exchange.deliver(step, previous);
    }
    const valid = await exchange.message(changed);
    const hostile = repeat && changed > 0 ? previous : input.mutate(valid);
    if (await hostileStep(exchange, hostile)) return;
    // Only the unsigned hello can pass at once: a later signature covers it.
    expect(changed).toBeLessThan(OPENING_STEPS);
    await sendRest(exchange, changed + 1);
    expect(exchange.harness.engine.isOpen).toBe(false);
}

describe('the session engine takes hostile messages', () => {
    it('opens with the unchanged exchange', async () => {
        const exchange = await Exchange.create();
        for (let step = 0; step < STEPS; step += 1) {
            await exchange.deliver(step, await exchange.message(step));
        }
        expect(exchange.harness.engine.isOpen).toBe(true);
    });

    it(
        'never opens or stays open after a changed or repeated message',
        async () => {
            await campaign('engine', SEED, RUNS, (input, run) =>
                changedExchange(input, run % STEPS, input.int(4) === 0),
            );
        },
        CAMPAIGN_TIMEOUT_MS,
    );
});
