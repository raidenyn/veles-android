// The watch's protocol side, driven step by step over stdin (design.md, "Step protocol").
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { ActivationEngine } from '../../../web-extension/src/pairing/activation';
import { ClientMachine } from '../../../web-extension/src/pairing/client-machine';
import { initPairingCore, PairingExecution } from '../../../web-extension/src/pairing/core';
import { ProofRegistry } from '../../../web-extension/src/pairing/proofs';
import type { ApplicationHandler, SessionEffect } from '../../../web-extension/src/session/engine';
import { RecordType } from '../../../web-extension/src/session/wire';
import {
    deriveIdentity,
    hexOf,
    isProtectedRecord,
    newClientEngine,
    openSession,
    parseEvent,
    parsePullEvents,
    sendEffects,
    type EngineBundle,
    type OpenSession,
    type PulledEvent,
} from '../../../web-extension/test/gate-b/transport';
import { MemoryTrust } from '../../../web-extension/test/gate-b/trust';

import { Link, type Received } from './link';

const PHONE_DISCONNECT_MS = 5_000;
const LABEL = 'Watch';

type Request = { do: string; mtu?: number; code?: string };
type Reply = Record<string, unknown>;

const APPLICATION: ApplicationHandler = {
    handles: (type) =>
        type === RecordType.PULL_EVENTS ||
        type === RecordType.PUSH_EVENT ||
        type === RecordType.PHONE_POLICY_STATE,
    handle: async () => undefined,
};

function delivery(
    effects: SessionEffect[],
    type: number,
): Uint8Array | null {
    for (const effect of effects) {
        if (effect.kind === 'deliver' && effect.type === type) return effect.body;
    }
    return null;
}

class Watch {
    #proofs = new ProofRegistry();
    #session: OpenSession | null = null;
    #prefix: Uint8Array | null = null;
    #pushed: PulledEvent | null = null;
    #found = 0;

    constructor(
        private readonly link: Link,
        private readonly trust: MemoryTrust,
        private readonly localId: string,
    ) {}

    async run(request: Request): Promise<Reply> {
        const steps: Record<string, () => Promise<Reply>> = {
            hello: async () => ({ installation_id: this.localId }),
            connect: () => this.#connect(request.mtu ?? 0),
            enroll: () => this.#enroll(request.code ?? ''),
            session: () => this.#open(),
            pull: () => this.#pull(),
            push: () => this.#push(),
            ack: () => this.#ack(),
            rejected: () => this.#rejected(),
            disconnect: () => this.#disconnect(),
        };
        const step = steps[request.do];
        if (step === undefined) throw new Error('unknown request');
        return step();
    }

    async #connect(mtu: number): Promise<Reply> {
        this.#session = null;
        return this.link.connect(mtu);
    }

    async #disconnect(): Promise<Reply> {
        await this.link.disconnect();
        return {};
    }

    #machine(code: string): ClientMachine {
        return new ClientMachine({
            core: PairingExecution,
            repo: this.trust,
            proofs: this.#proofs,
            clock: () => Date.now(),
            code,
            label: LABEL,
            nonce: () => new Uint8Array(randomBytes(16)),
            identityNonce: () => new Uint8Array(randomBytes(16)),
        });
    }

    async #exchange(machine: ClientMachine): Promise<void> {
        let outbound: Uint8Array[] = [machine.start()];
        let committed = false;
        for (;;) {
            for (const frame of outbound) this.link.send(0, frame);
            if (machine.closed) return;
            const message = await this.link.next();
            outbound = await machine.onFrame(message.payload);
            if (!machine.closed && machine.state === 'verified_prepare_ready' && !committed) {
                committed = true;
                outbound.push(await machine.commit());
            }
        }
    }

    async #enroll(code: string): Promise<Reply> {
        const machine = this.#machine(code);
        let dropped = false;
        try {
            await this.#exchange(machine);
        } catch (error) {
            // A refusal may end the link before the machine closes; anything else is a fault.
            if (!(error instanceof Error) || error.message !== 'the link was lost') throw error;
            dropped = true;
        }
        const failed = machine.failed || dropped;
        const ended = failed ? null : await this.#endedBy();
        return {
            state: machine.state,
            failed,
            peers: (await this.trust.peers()).length,
            ended_by: ended,
            fingerprint: failed ? null : machine.fingerprint(),
        };
    }

    async #endedBy(): Promise<'phone' | 'client'> {
        if (await this.link.lostWithin(PHONE_DISCONNECT_MS)) return 'phone';
        await this.link.disconnect();
        return 'client';
    }

    async #peerId(): Promise<string> {
        const [peer] = await this.trust.peers();
        if (peer === undefined) throw new Error('no phone is enrolled');
        return peer.installationId;
    }

    async #bundle(handler: ApplicationHandler): Promise<EngineBundle> {
        return newClientEngine(this.trust.engineDeps(await this.#peerId(), { handler }));
    }

    async #open(): Promise<Reply> {
        const handler =
            this.#prefix === null
                ? new ActivationEngine({ trust: this.trust, proofs: this.#proofs })
                : APPLICATION;
        const bundle = await this.#bundle(handler);
        const record = await this.trust.lookup(await this.#peerId());
        const session = await openSession(this.link, bundle, record?.et ?? null);
        for (const owed of session.unprompted) {
            sendEffects(this.link, await session.engine.sendApplication(owed.type, owed.body));
        }
        const previous = this.#prefix;
        this.#prefix = session.prefix;
        this.#session = session;
        return {
            class: session.engine.sessionClass,
            prefix_changed: previous === null ? null : hexOf(previous) !== hexOf(session.prefix),
        };
    }

    #engine(): OpenSession['engine'] {
        if (this.#session === null) throw new Error('there is no session');
        return this.#session.engine;
    }

    /** Every record goes through the engine, in order, until one of `type` is delivered. */
    async #await(type: number): Promise<{ body: Uint8Array; record: Received }> {
        for (;;) {
            const record = await this.link.next(isProtectedRecord);
            const effects = await this.#engine().onInbound(record.payload);
            sendEffects(this.link, effects);
            const body = delivery(effects, type);
            if (body !== null) return { body, record };
            if (!this.#engine().isOpen) throw new Error('the session ended');
        }
    }

    async #send(type: number, body: Uint8Array): Promise<void> {
        sendEffects(this.link, await this.#engine().sendApplication(type, body));
    }

    async #pull(): Promise<Reply> {
        await this.#send(RecordType.PULL_REQUEST, new Uint8Array(0));
        const { body, record } = await this.#await(RecordType.PULL_EVENTS);
        const events = parsePullEvents(body);
        return {
            count: events.length,
            events: events.map((event) => event.id),
            bytes: record.payload.length,
            fragments: record.fragments,
        };
    }

    async #push(): Promise<Reply> {
        const { body } = await this.#await(RecordType.PUSH_EVENT);
        this.#pushed = parseEvent(body);
        return { event: this.#pushed.id, lifetime: this.#pushed.remainingLifetime };
    }

    async #ack(): Promise<Reply> {
        if (this.#pushed === null) throw new Error('nothing to acknowledge');
        const body = new Uint8Array(32);
        body.set(Buffer.from(await this.#peerId(), 'hex'), 0);
        body.set(this.#pushed.idBytes, 16);
        await this.#send(RecordType.EVENT_ACK, body);
        return {};
    }

    /** The revoked reconnect: one rejection frame, no protected record, a closed engine. */
    async #rejected(): Promise<Reply> {
        const { engine } = await this.#bundle(APPLICATION);
        sendEffects(this.link, await engine.start());
        const seen = { frame_type: 0, protected_records: 0, closed: false };
        while (!seen.closed) {
            const message = await this.link.next();
            if (isProtectedRecord(message)) {
                seen.protected_records += 1;
                continue;
            }
            seen.frame_type ||= message.payload[0] ?? 0;
            const effects = await engine.onInbound(message.payload);
            seen.closed =
                !engine.isOpen &&
                effects.some((effect) => effect.kind === 'close' || effect.kind === 'terminated');
        }
        return seen;
    }
}

export interface Options {
    repo: string;
    linkArgv: string[];
}

export async function serve({ repo, linkArgv }: Options): Promise<void> {
    await initPairingCore(
        readFileSync(join(repo, 'web-extension/rust-wasm/pkg/veles_crypto_bg.wasm')),
    );
    const seed = randomBytes(16).toString('hex');
    const identity = await deriveIdentity('watch identity', 'watch installation', seed);
    const link = new Link(linkArgv);
    const watch = new Watch(link, new MemoryTrust(identity), hexOf(identity.installationId));
    await link.ready();
    for await (const line of createInterface({ input: process.stdin })) {
        let reply: Reply;
        try {
            reply = { ok: true, ...(await watch.run(JSON.parse(line) as Request)) };
        } catch (error) {
            reply = { ok: false, error: error instanceof Error ? error.message : 'the step failed' };
        }
        process.stdout.write(`${JSON.stringify({ ...reply, link: link.drain() })}\n`);
    }
    await link.stop();
}
