import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { decodeOtpEvent, decodePolicyState, decodePullEvents } from '../../src/delivery/records';
import { ClientReject, parseOffer } from '../../src/pairing/client-machine';
import { EnrollmentReject, IdentityRole, decodeIdentityRecord } from '../../src/pairing/enrollment';
import { PairingFrameReject, PairingFrameType, decodePairingFrame } from '../../src/pairing/frames';
import { confirmedPeerState } from '../../src/session/engine';
import { decodeFrame, decodeSignatureFrame } from '../../src/session/frames';
import { decodeHello } from '../../src/session/hello';
import { RECORD_HEADER_BYTES, requireBody, requireHeader } from '../../src/session/record';
import { SessionReject } from '../../src/session/reject';
import { Direction, RecordType, Role } from '../../src/session/wire';
import { hexOf } from './client-harness';

// Every shared example of `encoding.json` goes through the extension's product decoder of its layout.

interface Row {
    id: string;
    input: { layout: string; bytes: string };
    expected: { accepted: boolean; fields?: { role?: string } };
}

interface Example {
    bytes: Uint8Array;
    role: Role | null;
}

const ROWS = (
    JSON.parse(
        readFileSync(resolve(__dirname, '../../../protocol/v1/fixtures/encoding.json'), 'utf8'),
    ) as { fixtures: Row[] }
).fixtures;

const ID_BYTES = 16;

// The examples mark a point with placeholder coordinates, which the product decoders rightly refuse
// as off the curve. The P-256 generator stands for them, so that each example is refused only for
// its own defect.
const PLACEHOLDER_POINT = `04${'11'.repeat(32)}${'22'.repeat(32)}`;
const GENERATOR =
    '046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296' +
    '4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5';

function bytesOf(hex: string): Uint8Array {
    return Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}

function phoneIdAt(bytes: Uint8Array, offset: number): string {
    return hexOf(bytes.subarray(offset, offset + ID_BYTES));
}

function pairingPayload(example: Example, type: PairingFrameType): Uint8Array {
    const frame = decodePairingFrame(example.bytes);
    if (frame.type !== type) throw new PairingFrameReject();
    return frame.payload;
}

/** The header checks of a record; the body is not decrypted here. */
function header({ bytes }: Example): void {
    const direction = bytes[2] === Direction.PHONE_TO_CLIENT ? 2 : 1;
    const sequence = new DataView(bytes.buffer).getBigUint64(5);
    requireHeader(bytes, direction, sequence, bytes.slice(15, RECORD_HEADER_BYTES));
}

function otpEvent({ bytes }: Example): void {
    decodeOtpEvent(bytes, phoneIdAt(bytes, 0));
}

const BODIES: Record<string, number> = {
    app_heartbeat: RecordType.APP_HEARTBEAT,
    app_error: RecordType.APP_ERROR,
    activation_commit: RecordType.ACTIVATION_COMMIT,
    activation_complete: RecordType.ACTIVATION_COMPLETE,
    activation_ack: RecordType.ACTIVATION_ACK,
    enrollment_prepare: RecordType.ENROLLMENT_PREPARE,
    pull_request: RecordType.PULL_REQUEST,
    event_ack: RecordType.EVENT_ACK,
    removal_request: RecordType.REMOVAL_REQUEST,
    removal_response: RecordType.REMOVAL_RESPONSE,
};

const DECODERS: Record<string, (example: Example) => unknown> = {
    ...Object.fromEntries(
        Object.entries(BODIES).map(([layout, type]) => [
            layout,
            (example: Example) => requireBody(type, example.bytes),
        ]),
    ),
    pairing_offer: (example) => parseOffer(pairingPayload(example, PairingFrameType.PA)),
    pairing_confirm_a: (example) => pairingPayload(example, PairingFrameType.CA),
    preauth_reject: (example) => decodeFrame(example.bytes),
    reconnect_hello: (example) =>
        decodeHello(decodeFrame(example.bytes).payload, example.role ?? Role.PHONE),
    reconnect_signature: (example) =>
        decodeSignatureFrame(decodeFrame(example.bytes).payload, example.role ?? Role.PHONE),
    protected_record: header,
    enroll_identity: (example) =>
        // The phone's installation id starts the examples that carry a phone's identity.
        decodeIdentityRecord(
            example.bytes,
            example.bytes[0] === 0 ? IdentityRole.PHONE : IdentityRole.CLIENT,
        ),
    reconnect_confirm: (example) => {
        requireBody(RecordType.RECONNECT_CONFIRM, example.bytes);
        if (confirmedPeerState(example.bytes[example.bytes.length - 1] ?? 0) === null) {
            throw new SessionReject();
        }
    },
    phone_policy_state: (example) => decodePolicyState(example.bytes),
    otp_event: otpEvent,
    push_event: otpEvent,
    pull_events: ({ bytes }) => decodePullEvents(bytes, phoneIdAt(bytes, 1)),
};

const NOT_DECODED: Record<string, string> = {
    pairing_request: 'the extension only sends it',
    pairing_client_point: 'the extension only sends it',
    pairing_confirm_b: 'the extension only sends it',
    spake_context: 'each side builds the context and never decodes one',
};

const REJECTS = [SessionReject, PairingFrameReject, EnrollmentReject, ClientReject];

function accepts(decode: (example: Example) => unknown, row: Row): boolean {
    const role = row.expected.fields?.role;
    try {
        decode({
            bytes: bytesOf(row.input.bytes.replace(PLACEHOLDER_POINT, GENERATOR)),
            role: role === undefined ? null : (Number(role) as Role),
        });
        return true;
    } catch (error) {
        if (!REJECTS.some((reject) => error instanceof reject)) throw error;
        return false;
    }
}

describe('shared encoding examples', () => {
    it('has every layout run or listed', () => {
        expect(Object.keys(DECODERS).filter((layout) => layout in NOT_DECODED)).toEqual([]);
        const unknown = ROWS.map((row) => row.input.layout).filter(
            (layout) => !(layout in DECODERS) && !(layout in NOT_DECODED),
        );
        expect(unknown).toEqual([]);
    });

    it('gives every example its expected result', () => {
        const wrong = ROWS.filter((row) => {
            const decode = DECODERS[row.input.layout];
            return decode !== undefined && accepts(decode, row) !== row.expected.accepted;
        });
        expect(wrong.map((row) => row.id)).toEqual([]);
    });
});
