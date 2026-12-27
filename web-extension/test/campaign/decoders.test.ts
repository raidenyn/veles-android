import { beforeAll, describe, expect, it } from 'vitest';

import { validateInbound } from '../../src/connector/protocol';
import { decodeOtpEvent, decodePolicyState, decodePullEvents } from '../../src/delivery/records';
import {
    EnrollmentReject,
    IdentityRole,
    DeviceType,
    createIdentityRecord,
    decodeIdentityRecord,
    encodeIdentityRecord,
} from '../../src/pairing/enrollment';
import {
    PairingFrameReject,
    PairingFrameType,
    decodePairingFrame,
    encodePairingFrame,
} from '../../src/pairing/frames';
import {
    decodeFrame,
    decodeSignatureFrame,
    encodeFrame,
    encodeSignatureFrame,
} from '../../src/session/frames';
import { decodeHello } from '../../src/session/hello';
import { openRecord, sealRecord } from '../../src/session/record';
import { SessionReject } from '../../src/session/reject';
import { Direction, FrameType, RecordType, Role } from '../../src/session/wire';
import {
    connectedEvent,
    deviceFoundEvent,
    disconnectedEvent,
    messageEvent,
    pendingOf,
    preReadyContext,
    readyContext,
    readyEvent,
    scanStartedEvent,
    sentEvent,
    shutdownCompleteEvent,
    wireErrorEvent,
} from '../connector/fixtures';
import { eventBytes } from '../delivery/event-bytes';
import { TestPhone } from '../session/client-harness';
import { CAMPAIGN_TIMEOUT_MS, SeededInput, campaign } from './seeded';

const SEED = 0x44454344;
const RUNS = 20_000;
const PHONE_ID = 'aa'.repeat(16);

function hostile(input: SeededInput, valid: Uint8Array): Uint8Array {
    return input.int(4) === 0 ? input.bytes(512) : input.mutate(valid);
}

/** A value or the documented reject; anything else fails the campaign. */
function decodes(reject: abstract new () => Error, decode: () => unknown): void {
    try {
        decode();
    } catch (error) {
        if (!(error instanceof reject)) throw error;
    }
}

describe('decoders take hostile input', () => {
    let hello: Uint8Array;

    beforeAll(async () => {
        hello = (await TestPhone.create()).helloPayload();
    });

    it(
        'bridge messages give a value or a named refusal',
        async () => {
            const valid = [
                readyEvent(),
                deviceFoundEvent(),
                scanStartedEvent(),
                connectedEvent(),
                disconnectedEvent(),
                sentEvent(),
                messageEvent(),
                shutdownCompleteEvent(),
                wireErrorEvent(),
            ];
            const pending = pendingOf({ 'req-1': { kind: 'connect' } });
            const contexts = [
                preReadyContext(),
                readyContext(),
                readyContext({ pending, connections: new Map() }),
            ];
            await campaign('bridge', SEED, RUNS, (input) => {
                const message = input.value(valid[input.int(valid.length)]);
                const result = validateInbound(
                    message,
                    contexts[input.int(contexts.length)] ?? readyContext(),
                );
                if (!result.ok) {
                    expect(['invalid_event', 'unexpected_correlation']).toContain(result.code);
                }
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'first messages give a value or their reject',
        async () => {
            const signature = encodeSignatureFrame({
                role: Role.PHONE,
                signature: new Uint8Array(64).fill(7),
            });
            const frame = encodeFrame(FrameType.RECONNECT_HELLO, hello);
            await campaign('first-messages', SEED, RUNS, (input) => {
                decodes(SessionReject, () => decodeFrame(hostile(input, frame)));
                decodes(SessionReject, () => decodeHello(hostile(input, hello), Role.PHONE));
                decodes(SessionReject, () =>
                    decodeSignatureFrame(hostile(input, signature), Role.PHONE),
                );
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'a changed record never opens',
        async () => {
            const key = await crypto.subtle.importKey(
                'raw',
                new Uint8Array(32).fill(1),
                { name: 'AES-GCM' },
                false,
                ['encrypt', 'decrypt'],
            );
            const prefix = new Uint8Array(4).fill(2);
            const session = new Uint8Array(8).fill(3);
            const direction = Direction.PHONE_TO_CLIENT;
            const valid = await sealRecord(
                key,
                prefix,
                session,
                direction,
                RecordType.APP_HEARTBEAT,
                5n,
                new Uint8Array(0),
            );
            await campaign('record', SEED, RUNS, async (input) => {
                const record = hostile(input, valid);
                const open = openRecord(key, prefix, session, direction, 5n, record);
                await expect(open).rejects.toBeInstanceOf(SessionReject);
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'pairing frames and enrollment records give a value or their reject',
        async () => {
            const frame = encodePairingFrame(PairingFrameType.CA, new Uint8Array(32));
            const identity = await createIdentityRecord(
                {
                    installationId: new Uint8Array(16).fill(1),
                    label: 'Phone',
                    deviceType: DeviceType.PHONE,
                    identityPubkey: (await TestPhone.create()).publicKey,
                    nonce: new Uint8Array(16).fill(2),
                },
                IdentityRole.PHONE,
            );
            const body = encodeIdentityRecord(identity, IdentityRole.PHONE);
            await campaign('pairing-decoders', SEED, RUNS, (input) => {
                decodes(PairingFrameReject, () => decodePairingFrame(hostile(input, frame)));
                decodes(EnrollmentReject, () =>
                    decodeIdentityRecord(hostile(input, body), IdentityRole.PHONE),
                );
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'event bodies give a value or their reject',
        async () => {
            const event = Uint8Array.from(
                eventBytes({
                    phoneId: PHONE_ID,
                    n: 1,
                    code: '123456',
                    merchant: 'Shop',
                    lifetimeSeconds: 60,
                }),
            );
            const pull = Uint8Array.from([1, ...event]);
            const policy = Uint8Array.of(0, 0x07);
            const empty = Uint8Array.of(0);
            await campaign('events', SEED, RUNS, (input) => {
                decodes(SessionReject, () => decodeOtpEvent(hostile(input, event), PHONE_ID));
                const body = input.int(8) === 0 ? empty : pull;
                decodes(SessionReject, () => decodePullEvents(hostile(input, body), PHONE_ID));
                decodes(SessionReject, () => decodePolicyState(hostile(input, policy)));
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );
});
