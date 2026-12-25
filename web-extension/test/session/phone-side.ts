// The phone half of one reconnect. Only production codecs and Web Crypto, so that the browser
// harness can bundle it.
import { decodeSignatureFrame, encodeFrame, encodeSignatureFrame } from '../../src/session/frames';
import { decodeHello } from '../../src/session/hello';
import { requireValidPoint } from '../../src/session/p256';
import { openRecord, sealRecord, type OpenedRecord } from '../../src/session/record';
import {
    confirmation,
    confirmInput,
    deriveKeyMaterial,
    importKeys,
    rbase as reconnectRbase,
    type ReconnectKeys,
} from '../../src/session/schedule';
import { Direction, FrameType, RecordType, Role } from '../../src/session/wire';
import { PEER_STATE_ACTIVE, type TestPhone } from './client-harness';

/** The scripted phone half of one reconnect, using the production codecs. */
export class PhoneSide {
    private transcript: Uint8Array | null = null;
    private phoneSignature: Uint8Array | null = null;
    private clientSignature: Uint8Array | null = null;
    private sessionKeys: ReconnectKeys | null = null;
    private confirmInputBytes: Uint8Array | null = null;

    constructor(readonly phone: TestPhone) {}

    get keys(): ReconnectKeys {
        if (this.sessionKeys === null) throw new Error('phone keys are not derived yet');
        return this.sessionKeys;
    }

    get prefix(): Uint8Array {
        return this.keys.sessionId.slice(0, 8);
    }

    async acceptClientHello(
        payload: Uint8Array,
        et: Uint8Array | null = null,
    ): Promise<Uint8Array> {
        const clientHello = decodeHello(payload, Role.CLIENT);
        this.transcript = reconnectRbase(this.phone.helloPayload(), payload);
        const clientPoint = await requireValidPoint(clientHello.ephemeralPublicKey);
        const shared = new Uint8Array(
            await crypto.subtle.deriveBits(
                { name: 'ECDH', public: clientPoint },
                this.phone.ephemeral.privateKey,
                256,
            ),
        );
        const material = await deriveKeyMaterial(shared, this.phone.nonce, clientHello.nonce, et);
        this.sessionKeys = await importKeys(material);
        material.c2pKey.fill(0);
        material.p2cKey.fill(0);
        shared.fill(0);
        return encodeFrame(FrameType.RECONNECT_HELLO, this.phone.helloPayload());
    }

    async signatureFrame(): Promise<Uint8Array> {
        if (this.transcript === null) throw new Error('no client hello');
        this.phoneSignature = await this.phone.sign(this.transcript);
        return encodeFrame(
            FrameType.RECONNECT_SIGNATURE,
            encodeSignatureFrame({ role: Role.PHONE, signature: this.phoneSignature }),
        );
    }

    async acceptClientSignature(payload: Uint8Array): Promise<void> {
        if (this.transcript === null || this.phoneSignature === null) {
            throw new Error('phone signature is not sent yet');
        }
        this.clientSignature = decodeSignatureFrame(payload, Role.CLIENT).signature;
        this.confirmInputBytes = await confirmInput(
            this.transcript,
            this.phoneSignature,
            this.clientSignature,
        );
    }

    async confirmFrame(
        peerState: number = PEER_STATE_ACTIVE,
        options: { confirmation?: Uint8Array } = {},
    ): Promise<Uint8Array> {
        if (this.confirmInputBytes === null) throw new Error('no client signature');
        const hash =
            options.confirmation ??
            (await confirmation(this.keys.phoneConfirmKey, this.confirmInputBytes));
        const body = new Uint8Array(33);
        body.set(hash, 0);
        body[32] = peerState;
        return sealRecord(
            this.keys.p2cKey,
            this.keys.p2cPrefix,
            this.prefix,
            Direction.PHONE_TO_CLIENT,
            RecordType.RECONNECT_CONFIRM,
            0n,
            body,
        );
    }

    async applicationFrame(
        type: number,
        sequence: bigint,
        body: Uint8Array = new Uint8Array(0),
    ): Promise<Uint8Array> {
        return sealRecord(
            this.keys.p2cKey,
            this.keys.p2cPrefix,
            this.prefix,
            Direction.PHONE_TO_CLIENT,
            type,
            sequence,
            body,
        );
    }

    async openClientRecord(record: Uint8Array, sequence: bigint): Promise<OpenedRecord> {
        return openRecord(
            this.keys.c2pKey,
            this.keys.c2pPrefix,
            this.prefix,
            Direction.CLIENT_TO_PHONE,
            sequence,
            record,
        );
    }
}
