import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    decodeOtpEvent,
    decodePolicyState,
    decodePullEvents,
    encodeEventAck,
    type OtpEventRecord,
} from '../../src/delivery/records';
import { SessionReject } from '../../src/session/reject';

interface Fixture {
    id: string;
    input: { layout: string; bytes: string };
    expected: { accepted: boolean; fields?: Record<string, never> };
}

const fixtures = (
    JSON.parse(
        readFileSync(resolve(__dirname, '../../../protocol/v1/fixtures/encoding.json'), 'utf8'),
    ) as { fixtures: Fixture[] }
).fixtures;

const LAYOUTS = ['otp_event', 'push_event', 'pull_events', 'phone_policy_state'];

function fromHex(text: string): Uint8Array {
    return Uint8Array.from(text.match(/../g) ?? [], (byte) => parseInt(byte, 16));
}

function toHex(value: Uint8Array): string {
    return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

type Fields = Record<string, string>;

function expected(fields: Fields): OtpEventRecord {
    return {
        phoneInstallationId: fields.phone_installation_id.replace('0x', ''),
        eventId: fields.event_id.replace('0x', ''),
        receiptEpochSeconds: BigInt(fields.receipt_epoch_seconds),
        remainingLifetime: Number(fields.remaining_lifetime),
        code: fields.code,
        merchant: fields.merchant,
        amountMagnitude: BigInt(fields.amount_magnitude),
        amountScale: Number(fields.amount_scale),
        currency: fields.currency,
    };
}

/** The phone id that the record itself names, so a fixture is judged on its layout alone. */
function ownId(layout: string, body: Uint8Array): string {
    const start = layout === 'pull_events' ? 1 : 0;
    return body.length >= start + 16 ? toHex(body.subarray(start, start + 16)) : '00'.repeat(16);
}

function decode(layout: string, body: Uint8Array): unknown {
    if (layout === 'phone_policy_state') return decodePolicyState(body);
    if (layout === 'pull_events') return decodePullEvents(body, ownId(layout, body));
    return decodeOtpEvent(body, ownId(layout, body));
}

describe('OTP record fixtures', () => {
    const cases = fixtures.filter((fixture) => LAYOUTS.includes(fixture.input.layout));

    it('runs every case of the four layouts', () => {
        expect(cases).toHaveLength(22);
    });

    it.each(cases.map((fixture) => [fixture.id, fixture] as const))('%s', (_id, fixture) => {
        const body = fromHex(fixture.input.bytes);
        if (!fixture.expected.accepted) {
            expect(() => decode(fixture.input.layout, body)).toThrow(SessionReject);
            return;
        }
        const actual = decode(fixture.input.layout, body);
        const fields = fixture.expected.fields as unknown as Record<string, unknown>;
        if (fixture.input.layout === 'phone_policy_state') {
            const policy = Number(fields.policy);
            const flags = Number(fields.flags);
            expect(actual).toEqual({
                policy,
                interactive: (flags & 1) !== 0,
                unlocked: (flags & 2) !== 0,
                eligible: (flags & 4) !== 0,
                responseToPull: (flags & 8) !== 0,
            });
        } else if (fixture.input.layout === 'pull_events') {
            expect(actual).toEqual((fields.events as Fields[]).map(expected));
        } else {
            const event = (fields.event ?? fields) as Fields;
            expect(actual).toEqual(expected(event));
        }
    });
});

const PHONE = '000102030405060708090a0b0c0d0e0f';

function event(overrides: { id?: string; phone?: string; code?: number[] } = {}): number[] {
    const code = overrides.code ?? [0x31];
    return [
        ...fromHex(overrides.phone ?? PHONE),
        ...fromHex(overrides.id ?? 'ab'.repeat(16)),
        ...new Array<number>(8).fill(0),
        0,
        0,
        0,
        60,
        0,
        code.length,
        ...code,
        0,
        0,
        ...new Array<number>(8).fill(0),
        0,
        0x54,
        0x48,
        0x42,
    ];
}

describe('OTP record bounds', () => {
    it('acknowledges by phone and event id', () => {
        const fixture = fixtures.find((candidate) => candidate.id === 'enc-body-event-ack-ok');
        if (fixture === undefined) throw new Error('missing fixture');
        const fields = fixture.expected.fields as unknown as Fields;

        const body = encodeEventAck(
            fields.phone_installation_id.replace('0x', ''),
            fields.event_id.replace('0x', ''),
        );

        expect(toHex(body)).toBe(fixture.input.bytes);
    });

    it.each([
        ['another phone', () => decodeOtpEvent(Uint8Array.from(event()), 'ff'.repeat(16))],
        [
            'a repeated id',
            () => decodePullEvents(Uint8Array.from([2, ...event(), ...event()]), PHONE),
        ],
        ['a short count', () => decodePullEvents(Uint8Array.from([2, ...event()]), PHONE)],
        ['a trailing byte', () => decodePullEvents(Uint8Array.from([1, ...event(), 0]), PHONE)],
    ])('rejects %s', (_name, run) => {
        expect(run).toThrow(SessionReject);
    });

    it('keeps a byte order mark as text', () => {
        const code = [0xef, 0xbb, 0xbf, 0x31];

        expect(decodeOtpEvent(Uint8Array.from(event({ code })), PHONE).code).toBe('\uFEFF1');
    });

    it('checks the policy report against its eligible flag', () => {
        expect(decodePolicyState(Uint8Array.of(0, 0x07)).eligible).toBe(true);
        expect(() => decodePolicyState(Uint8Array.of(1, 0x01))).toThrow(SessionReject);
        expect(() => decodePolicyState(Uint8Array.of(2, 0x08))).toThrow(SessionReject);
    });

    it('puts no record byte in an error', () => {
        try {
            decodeOtpEvent(Uint8Array.from(event({ code: [0x39, 0x31, 0x00] })), PHONE);
            expect.unreachable();
        } catch (error) {
            expect((error as Error).message).toBe('session rejected');
        }
    });
});
