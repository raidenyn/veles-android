import { readFileSync } from 'node:fs';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { OtpHistory } from '../../src/delivery/history';
import { PullClient } from '../../src/delivery/pull';
import { initPairingCore } from '../../src/pairing/core';
import type { ClientSessionEngine, SessionEffect } from '../../src/session/engine';
import { FrameType, RecordType } from '../../src/session/wire';

import { MemoryTrust } from '../gate-b/trust';
import {
    EVENT_CLOSED,
    command,
    deriveIdentity,
    hexOf,
    isEvent,
    isFrame,
    isProtectedRecord,
    newClientEngine,
    openSession,
    recordTypeOf,
    startPhone,
    type LoopbackProcess,
    type PhoneMessage,
} from '../gate-b/transport';

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
    consoleSpies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method));
});

afterEach(() => {
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
});

// OTP-14: the real phone coordinator, pull handler and session engine (DeliveryLoopbackMainKt)
// against the real client engine, pull client and history. Both clocks are manual and only
// `advance` moves them, together.
//
// Skipped only when the loopback classpath is unset; `VELES_LOOPBACK_REQUIRED=1`
// (set by sessionLoopbackCheck) turns that skip into a failure.

const CLASSPATH = process.env.VELES_LOOPBACK_CLASSPATH ?? '';
const REQUIRED = process.env.VELES_LOOPBACK_REQUIRED === '1';
const TIMEOUT_MS = 60_000;
const SEED = 'otp14-delivery';
const WALL_MILLIS = 1_700_000_000_000;

/** The client half: one history and pull client over one engine per session. */
class Client {
    private elapsed = 0;
    private sessions = 0;
    private engine: ClientSessionEngine | null = null;
    handle = '';
    /** Client frames written to the phone, in order. */
    readonly written: Uint8Array[] = [];
    dropWrites = false;

    readonly history = new OtpHistory({
        monotonic: () => this.elapsed,
        wall: () => WALL_MILLIS + this.elapsed,
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        onChange: () => undefined,
    });

    readonly pulls = new PullClient({
        history: this.history,
        send: async (_handle, type, body) =>
            this.apply(await this.session().sendApplication(type, body)),
        close: () => undefined,
        onChange: () => undefined,
        onFailed: () => undefined,
        onAnswered: () => undefined,
        onCopyable: () => undefined,
        setTimeout: () => 0,
        clearTimeout: () => undefined,
    });

    constructor(
        readonly phone: LoopbackProcess,
        private readonly trust: MemoryTrust,
        private readonly phoneId: string,
    ) {}

    private session(): ClientSessionEngine {
        if (this.engine === null) throw new Error('no session');
        return this.engine;
    }

    async command(text: string): Promise<void> {
        const cursor = this.phone.stderr().length;
        command(this.phone, text);
        await this.phone.waitForStderr(`delivery: ok ${text.split(' ')[0]}`, cursor);
    }

    async advance(seconds: number): Promise<void> {
        this.elapsed += seconds * 1_000;
        await this.command(`advance ${seconds}`);
    }

    async newEngine() {
        this.handle = `loopback-${(this.sessions += 1)}`;
        const bundle = await newClientEngine(
            this.trust.engineDeps(this.phoneId, {
                handler: this.pulls.handlerFor(this.handle, this.phoneId),
            }),
        );
        this.engine = bundle.engine;
        return bundle;
    }

    /** Opens a session; the client's opening pull leaves with the last handshake step. */
    async connect(): Promise<void> {
        const recorded: LoopbackProcess = {
            ...this.phone,
            send: (kind, payload) => {
                this.written.push(payload);
                this.phone.send(kind, payload);
            },
        };
        const session = await openSession(recorded, await this.newEngine());
        // As the connector does: the owner sends what the engine owes at open.
        for (const record of session.unprompted) {
            await this.apply(await session.engine.sendApplication(record.type, record.body));
        }
    }

    /**
     * The first two records of a full session, in either order: the phone's policy notice and the
     * answer to the opening pull. Returns the answer.
     */
    async settle(): Promise<PhoneMessage> {
        let answer: PhoneMessage | undefined;
        for (let n = 0; n < 2; n += 1) {
            const pulling = this.pulling();
            const message = await this.receive();
            if (pulling && !this.pulling()) answer = message;
        }
        if (answer === undefined) throw new Error('the opening pull was not answered');
        return answer;
    }

    private pulling(): boolean {
        return this.pulls.state(this.handle)?.kind === 'pulling';
    }

    /** The next record, which must be a push; it is not delivered yet. */
    async pushed(): Promise<PhoneMessage> {
        const message = await this.nextRecord();
        expect(recordTypeOf(message)).toBe(RecordType.PUSH_EVENT);
        return message;
    }

    /** Ends the phone's session and the client's, as a lost link does. */
    async drop(): Promise<void> {
        await this.command('new-session');
        await this.closed();
    }

    /** Waits for the phone to close, discarding what it wrote for this session before that. */
    async closed(): Promise<void> {
        let message: PhoneMessage;
        do {
            message = await this.phone.next(
                (each) => isProtectedRecord(each) || isEvent(each, EVENT_CLOSED),
            );
        } while (!isEvent(message, EVENT_CLOSED));
        this.pulls.sessionClosed(this.handle, 'link_lost');
    }

    nextRecord(): Promise<PhoneMessage> {
        return this.phone.next(isProtectedRecord);
    }

    async deliver(bytes: Uint8Array): Promise<SessionEffect[]> {
        const effects = await this.session().onInbound(bytes);
        await this.apply(effects);
        return effects;
    }

    async receive(): Promise<PhoneMessage> {
        const message = await this.nextRecord();
        await this.deliver(message.payload);
        return message;
    }

    async refresh(): Promise<void> {
        const pulled = this.pulls.pull(this.handle);
        await this.receive();
        await pulled;
    }

    codes(): string[] {
        return this.history
            .entries()
            .map((event) => event.code)
            .sort();
    }

    ids(): string[] {
        return this.history
            .entries()
            .map((event) => event.eventId)
            .sort();
    }

    private async apply(effects: SessionEffect[]): Promise<void> {
        for (const effect of effects) {
            if (effect.kind !== 'send') continue;
            if (!this.dropWrites) {
                this.written.push(effect.bytes);
                this.phone.send(0, effect.bytes);
            }
            if (effect.completionToken !== undefined) {
                await this.apply(await this.session().onSendComplete(effect.completionToken, true));
            }
        }
    }
}

/** How often the phone has logged [fragment]. */
function times(phone: LoopbackProcess, fragment: string): number {
    return phone.stderr().split(fragment).length - 1;
}

/** Waits until the phone has logged [count] accepted acknowledgements. */
async function acknowledged(phone: LoopbackProcess, count: number): Promise<void> {
    let cursor = 0;
    for (let index = 0; index < count; index += 1) {
        await phone.waitForStderr('delivery-log: ack', cursor);
        cursor = phone.stderr().indexOf('delivery-log: ack', cursor) + 1;
    }
}

if (CLASSPATH === '' && REQUIRED) {
    describe('delivery loopback', () => {
        it('fails when VELES_LOOPBACK_REQUIRED is set without a classpath', () => {
            expect(
                CLASSPATH,
                'VELES_LOOPBACK_CLASSPATH is required when VELES_LOOPBACK_REQUIRED=1',
            ).not.toBe('');
        });
    });
} else if (CLASSPATH === '') {
    describe.skip('delivery loopback (VELES_LOOPBACK_CLASSPATH unset)', () => {
        it('skips without a Kotlin classpath', () => undefined);
    });
} else {
    describe('delivery loopback', { timeout: TIMEOUT_MS }, () => {
        let phone: LoopbackProcess;
        let client: Client;

        beforeAll(async () => {
            await initPairingCore(
                readFileSync(new URL('../../rust-wasm/pkg/veles_crypto_bg.wasm', import.meta.url)),
            );
        });

        beforeEach(async () => {
            const phoneIdentity = await deriveIdentity(
                'Veles loopback phone identity v1',
                'Veles loopback phone installation v1',
                SEED,
            );
            const trust = await MemoryTrust.withActivePeer(
                await deriveIdentity(
                    'Veles loopback client identity v1',
                    'Veles loopback client installation v1',
                    SEED,
                ),
                phoneIdentity,
            );
            phone = startPhone({ seed: SEED, main: 'delivery' });
            client = new Client(phone, trust, hexOf(phoneIdentity.installationId));
        }, TIMEOUT_MS);

        afterEach(async () => {
            await phone.stop();
        });

        it('pulls and acknowledges the offered events', async () => {
            await client.command('offer 111111');
            await client.command('offer 222222');
            await client.connect();
            await client.settle();

            expect(client.codes()).toEqual(['111111', '222222']);
            for (const event of client.history.entries()) {
                expect(event).toMatchObject({
                    merchant: 'Test Shop',
                    amountMagnitude: 10050n,
                    amountScale: 2,
                    currency: 'THB',
                });
            }
            await acknowledged(phone, 2);
        });

        it('repeats a pull without a duplicate or a later expiry', async () => {
            await client.command('offer 111111');
            await client.connect();
            await client.settle();
            await client.advance(10);
            await client.refresh();

            expect(client.codes()).toEqual(['111111']);
            await client.advance(590);
            expect(client.codes()).toEqual([]);
        });

        it('sends nothing protected while blocked, and the same event once unlocked', async () => {
            await client.command('phone true false');
            await client.command('offer 111111');
            await client.connect();
            const answer = await client.settle();

            expect(recordTypeOf(answer)).toBe(RecordType.PHONE_POLICY_STATE);
            expect(client.pulls.state(client.handle)).toEqual({ kind: 'blocked', policy: 0 });
            expect(client.codes()).toEqual([]);

            await client.command('phone true true');
            await client.refresh();
            const first = client.ids();
            expect(client.codes()).toEqual(['111111']);
            await client.refresh();
            expect(client.ids()).toEqual(first);
        });

        it('answers empty when nothing was offered', async () => {
            await client.command('policy always');
            await client.connect();
            await client.settle();

            expect(client.pulls.state(client.handle)).toEqual({ kind: 'empty' });
        });

        it('keeps the five newest events', async () => {
            for (let n = 1; n <= 6; n += 1) await client.command(`offer 00000${n}`);
            await client.connect();
            await client.settle();

            expect(client.codes()).toEqual(['000002', '000003', '000004', '000005', '000006']);
        });

        it('has nothing after the lifetime', async () => {
            await client.command('offer 111111');
            await client.connect();
            await client.settle();
            await client.advance(600);

            expect(client.codes()).toEqual([]);
            await client.refresh();
            expect(client.pulls.state(client.handle)).toEqual({ kind: 'empty' });
        });

        it('repairs a lost answer with the next session', async () => {
            await client.command('offer 111111');
            await client.connect();
            await client.nextRecord();
            await client.drop();
            await client.connect();
            await client.settle();

            expect(client.codes()).toEqual(['111111']);
        });

        it('keeps one entry when the acknowledgements are lost', async () => {
            await client.command('offer 111111');
            await client.connect();
            client.dropWrites = true;
            await client.settle();
            const first = client.ids();
            client.dropWrites = false;
            await client.drop();
            await client.connect();
            await client.settle();

            expect(client.ids()).toEqual(first);
            expect(phone.stderr().split('delivery-log: ack').length - 1).toBeLessThanOrEqual(1);
        });

        it('refuses a record of an earlier session at both ends', async () => {
            await client.command('offer 111111');
            await client.connect();
            const request = client.written.at(-1) as Uint8Array;
            const answer = await client.settle();
            await client.drop();

            await client.connect();
            await client.nextRecord();
            const effects = await client.deliver(answer.payload);
            expect(effects.map((effect) => effect.kind)).toContain('close');
            expect(client.codes()).toEqual(['111111']);
            await client.drop();

            await client.connect();
            await client.settle();
            await acknowledged(phone, 1);
            phone.send(0, request);
            const next = await phone.next(
                (message) => isProtectedRecord(message) || isEvent(message, EVENT_CLOSED),
            );
            expect(isEvent(next, EVENT_CLOSED)).toBe(true);
        });

        it('closes the session when sharing is turned off', async () => {
            await client.command('offer 111111');
            await client.connect();
            await client.settle();
            await client.command('sharing off');
            await client.closed();

            await client.connect();
            const next = await phone.next(
                (message) => isProtectedRecord(message) || isEvent(message, EVENT_CLOSED),
            );
            expect(isEvent(next, EVENT_CLOSED)).toBe(true);
            expect(phone.stderr()).toContain('delivery-log: pull disabled');
        });

        it('rejects an unknown peer before any protected record', async () => {
            await client.command('offer 111111');
            await client.command('forget-peer');
            const bundle = await client.newEngine();
            for (const effect of await bundle.engine.start()) {
                if (effect.kind === 'send') phone.send(0, effect.bytes);
            }
            const answer = await phone.next((message) => message.kind === 0);

            expect(isFrame(answer, FrameType.PREAUTH_REJECT)).toBe(true);
            expect(client.codes()).toEqual([]);
        });

        /** A full session with nothing to pull, ready for pushes. */
        async function ready(): Promise<void> {
            await client.connect();
            await client.settle();
        }

        it('pushes an offered event without a request', async () => {
            await ready();

            await client.command('offer 111111');
            await client.deliver((await client.pushed()).payload);

            expect(client.codes()).toEqual(['111111']);
            expect(client.pulls.state(client.handle)).toEqual({ kind: 'pushed' });
            await phone.waitForStderr('delivery-log: push acked');
        });

        it('keeps the second push until the first is acknowledged', async () => {
            await ready();
            client.dropWrites = true;
            await client.command('offer 111111');
            await client.command('offer 222222');
            await client.deliver((await client.pushed()).payload);

            await client.advance(10);
            await client.pushed();

            expect(client.codes()).toEqual(['111111']);
            expect(times(phone, 'push repeated')).toBe(1);
            expect(times(phone, 'push sent')).toBe(1);
        });

        it('repairs a lost push with the next session', async () => {
            await ready();
            await client.command('offer 111111');
            await client.pushed();

            await client.advance(10);
            const effects = await client.deliver((await client.pushed()).payload);
            expect(effects.map((effect) => effect.kind)).toContain('close');
            expect(client.codes()).toEqual([]);

            await client.drop();
            await ready();
            expect(client.codes()).toEqual(['111111']);
        });

        it('keeps one entry when the acknowledgement of a push is lost', async () => {
            await ready();
            client.dropWrites = true;
            await client.command('offer 111111');
            await client.deliver((await client.pushed()).payload);
            const first = client.ids();

            client.dropWrites = false;
            await client.advance(10);
            await client.deliver((await client.pushed()).payload);
            await client.closed();
            // The phone's dead engine goes too, so that the next hello starts a new session.
            await client.drop();

            await ready();
            expect(client.ids()).toEqual(first);
        });

        it('ends the session on a repeated push record', async () => {
            await ready();
            await client.command('offer 111111');
            const push = await client.pushed();
            await client.deliver(push.payload);

            const effects = await client.deliver(push.payload);

            expect(effects.map((effect) => effect.kind)).toContain('close');
            expect(client.codes()).toEqual(['111111']);
        });

        it('stores nothing of records in the wrong order', async () => {
            await ready();
            // A changed policy makes the push follow a new notice: two records.
            await client.command('policy always');
            await client.command('offer 111111');
            await client.nextRecord();
            const push = await client.pushed();

            const effects = await client.deliver(push.payload);

            expect(effects.map((effect) => effect.kind)).toContain('close');
            expect(client.codes()).toEqual([]);
        });

        it('drops an event that is never acknowledged and keeps the session', async () => {
            await ready();
            client.dropWrites = true;
            await client.command('offer 111111');
            await client.pushed();
            for (let n = 0; n < 3; n += 1) {
                await client.advance(10);
                await client.pushed();
            }

            await client.advance(10);
            await phone.waitForStderr('delivery-log: push dropped=unacknowledged');

            await client.command('offer 222222');
            await client.pushed();
            expect(phone.stderr()).not.toContain('delivery: terminated');
        });

        it('repeats nothing to a phone that locked in between', async () => {
            await ready();
            await client.command('offer 111111');
            const push = await client.pushed();
            await client.command('phone false false');
            await client.advance(10);
            await phone.waitForStderr('delivery-log: push dropped=blocked');

            await client.command('phone true true');
            await client.command('offer 222222');
            await client.deliver(push.payload);
            // Had a repeat left the phone, it would be the next record instead.
            await client.deliver((await client.pushed()).payload);

            expect(client.codes()).toEqual(['111111', '222222']);
        });

        it('keeps an event offered while locked for a later refresh', async () => {
            await ready();
            await client.command('phone false false');
            await client.command('offer 111111');
            await phone.waitForStderr('delivery-log: push skipped=blocked');

            await client.command('phone true true');
            await client.refresh();

            expect(client.codes()).toEqual(['111111']);
            expect(phone.stderr()).not.toContain('push sent');
        });

        it('sends no push of an event that expired while waiting', async () => {
            await ready();
            client.dropWrites = true;
            await client.command('offer 111111');
            await client.command('offer 222222');
            await client.pushed();

            await client.advance(600);
            await phone.waitForStderr('delivery-log: push dropped=gone');
            client.dropWrites = false;
            await client.drop();
            await ready();

            expect(times(phone, 'push sent')).toBe(1);
            expect(client.pulls.state(client.handle)).toEqual({ kind: 'empty' });
        });

        it('closes on an acknowledgement of an earlier session', async () => {
            await ready();
            await client.command('offer 111111');
            await client.deliver((await client.pushed()).payload);
            await phone.waitForStderr('delivery-log: push acked');
            const acknowledgement = client.written.at(-1) as Uint8Array;
            await client.drop();
            await client.connect();
            await client.settle();
            client.dropWrites = true;
            await client.command('offer 222222');
            await client.pushed();

            phone.send(0, acknowledgement);
            await client.closed();

            expect(times(phone, 'push acked')).toBe(1);
        });

        it('closes the session of a forgotten computer with a push unanswered', async () => {
            await ready();
            await client.command('offer 111111');
            await client.pushed();

            await client.command('forget-peer');
            await client.closed();

            const bundle = await client.newEngine();
            for (const effect of await bundle.engine.start()) {
                if (effect.kind === 'send') phone.send(0, effect.bytes);
            }
            const answer = await phone.next((message) => message.kind === 0);
            expect(isFrame(answer, FrameType.PREAUTH_REJECT)).toBe(true);
        });
    });
}
