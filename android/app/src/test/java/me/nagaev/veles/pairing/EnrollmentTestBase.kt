package me.nagaev.veles.pairing

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import me.nagaev.veles.session.Direction
import me.nagaev.veles.session.P256
import me.nagaev.veles.session.RecordCodec
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.TestPeers
import me.nagaev.veles.trust.ActivationStep
import me.nagaev.veles.trust.ActivationVerifier
import me.nagaev.veles.trust.InstallationTrustRepository
import me.nagaev.veles.trust.PendingPeer
import me.nagaev.veles.trust.TrustEncoding
import me.nagaev.veles.trust.TrustRepository
import org.junit.Assert.fail
import java.nio.ByteBuffer
import java.security.interfaces.ECPublicKey
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The store-backed harness of the enrollment tests. */
internal abstract class EnrollmentTestBase : PairingTestBase() {
    protected val fake = EnrollmentCore()
    override val core: PairingCore = fake

    /** The core of the phone's side; the campaigns take the real one. */
    protected open val machineCore: PairingCore get() = fake

    // -----------------------------------------------------------------------------------------
    // Harness
    // -----------------------------------------------------------------------------------------

    protected inner class Harness(
        private val failPersist: Boolean = false,
        peersGate: CompletableDeferred<Unit>? = null,
        private val wrap: (InstallationTrustRepository) -> InstallationTrustRepository = { it },
    ) {
        var now = 1_000L
        private var nonceCounter = 0
        val window = PairingWindow({ now })
        private val admission = PairingAdmission(PairingLimits(), { now })
        private val phoneKeyPair = P256.generate()
        private val phonePublicKey = TrustEncoding.publicKey(phoneKeyPair.public)
        private val keyStore = FlowIdentityKeyStore(phonePublicKey)
        private val repository = TrustRepository(
            FlowTrustStorage(),
            keyStore,
            { now },
            { BOOT },
            { now },
            ActivationVerifier { _, _, _ -> true },
        )

        /** Completed as soon as the duplicate check is entered, before the durable write. */
        val peersEntered = CompletableDeferred<Unit>()
        val trust = RecordingTrust(repository, peersGate, peersEntered)
        val fingerprints = mutableListOf<String>()
        lateinit var machine: PhonePairingMachine
        var phoneRecord: ByteArray = ByteArray(0)
            private set
        var lastClientBody: ByteArray = ByteArray(0)
            private set

        lateinit var context: ByteArray
            private set
        lateinit var clientPrefix: ByteArray
            private set
        lateinit var clientKeys: EnrollmentKeys
            private set
        lateinit var clientPoint: ByteArray
            private set
        var clientInstallationHex: String = TrustEncoding.hex(CLIENT_INSTALLATION)
            private set
        private lateinit var phonePoint: ByteArray
        private var clientNonce: ByteArray = ByteArray(16) { (it + 1).toByte() }
        private var clientConfirm = ByteArray(32) { 0x0b }
        private var phoneConfirm: ByteArray = ByteArray(0)
        private val clientIdentityKey = P256.generate()

        init {
            runBlocking {
                repository.identity()
                machine = newMachine(CONN_ONE)
            }
        }

        fun phoneInstallationId(): ByteArray = TrustEncoding.bytes(
            runBlocking { repository.identity().installationId },
        )

        /** The context of an offer that a test read itself. */
        fun useOffer(offer: Offer) {
            context = contextOf(offer.pairingId, offer.phoneNonce, clientNonce, offer.caps, CLIENT_CAPS)
            phonePoint = offer.point
        }

        fun useClientBody(body: ByteArray) {
            lastClientBody = body.copyOf()
        }

        /** Takes over an exchange that a test ran with another core, so that the records match it. */
        fun adoptExchange(point: ByteArray, phoneCa: ByteArray, clientCb: ByteArray, ke: ByteArray, record: ByteArray) {
            clientPoint = point
            phoneConfirm = phoneCa
            clientConfirm = clientCb
            clientKeys = EnrollmentSchedule.derive(ke, context)
            clientPrefix = EnrollmentSchedule.sessionIdPrefix(context)
            phoneRecord = record
        }

        fun newMachine(conn: Long): PhonePairingMachine = PhonePairingMachine(
            window,
            admission,
            conn,
            wrap(if (failPersist) FailingTrust(trust) else trust),
            { machineCore },
            { now },
            PairingLimits(),
            { ByteArray(16) { _ -> (++nonceCounter).toByte() } },
            { "Phone" },
            { ByteArray(16) { 0x2a } },
            ProofRegistry(),
            onPairFingerprint = { fingerprint -> fingerprints += fingerprint },
        )

        fun requestFrame(): ByteArray = requestFrame(clientNonce)

        fun codeGone(): Boolean = try {
            window.codeBytes()
            false
        } catch (_: IllegalStateException) {
            true
        }

        fun clientPublicKeyHex(): String = TrustEncoding.publicKey(clientIdentityKey.public)

        suspend fun enrollmentSession(store: InstallationTrustRepository): EnrollmentSession = EnrollmentSession.create(
            ByteArray(16) { 0x11 },
            ByteArray(64) { 0x21 },
            ByteArray(POINT_BYTES) { 0x04 },
            ByteArray(POINT_BYTES) { 0x04 },
            ByteArray(32) { 0x0a },
            ByteArray(32) { 0x0b },
            store.identity(),
            store,
            "Phone",
            ByteArray(NONCE_BYTES) { 0x2a },
        )

        fun offer() {
            window.open()
            val outgoing = runBlocking { machine.onFrame(requestFrame()) }
            val offer = offerOf(outgoing)
            phonePoint = offer.point
            context = contextOf(offer.pairingId, offer.phoneNonce, clientNonce, offer.caps, CLIENT_CAPS)
            clientPoint = TestPeers.uncompressed(P256.generate().public as ECPublicKey)
        }

        fun point(): List<Outgoing> = runBlocking { machine.onFrame(pointFrame(clientPoint)) }

        fun confirm(): List<Outgoing> {
            now = 3_000L
            phoneConfirm = fake.ca
            clientKeys = EnrollmentSchedule.derive(fake.ke, context)
            clientPrefix = EnrollmentSchedule.sessionIdPrefix(context)
            return runBlocking { machine.onFrame(confirmFrame(clientConfirm)) }.also { phoneRecord = singleRecord(it) }
        }

        fun runToCb() {
            offer()
            point()
            confirm()
        }

        fun clientIdentityBody(deviceType: DeviceType = DeviceType.DESKTOP): ByteArray {
            val record = EnrollmentRecords.create(
                CLIENT_INSTALLATION,
                "Desktop",
                deviceType,
                TestPeers.uncompressed(clientIdentityKey.public as ECPublicKey),
                ByteArray(16) { 0x33 },
            )
            return EnrollmentRecords.encode(record, if (deviceType == DeviceType.PHONE) IdentityRole.PHONE else IdentityRole.CLIENT)
        }

        suspend fun sendClientIdentityNow(): List<Outgoing> = machine.onFrame(identityFrame())

        private fun identityFrame(): ByteArray {
            val body = clientIdentityBody()
            lastClientBody = body.copyOf()
            return RecordCodec.seal(
                clientKeys.bToAAesKey,
                clientKeys.bToANoncePrefix,
                clientPrefix,
                Direction.CLIENT_TO_PHONE,
                RecordType.ENROLL_IDENTITY.wire,
                0uL,
                body,
            )
        }

        suspend fun sendCommitNow(sequence: ULong = 1uL): List<Outgoing> {
            val et = expectedTranscript(lastClientBody)
            val mac = activationMac(clientKeys.clientActivationKey, et, STAGE_COMMIT)
            return machine.onFrame(
                RecordCodec.seal(
                    clientKeys.bToAAesKey,
                    clientKeys.bToANoncePrefix,
                    clientPrefix,
                    Direction.CLIENT_TO_PHONE,
                    RecordType.ACTIVATION_COMMIT.wire,
                    sequence,
                    mac,
                ),
            )
        }

        fun clientRecord(type: RecordType, sequence: ULong, body: ByteArray): ByteArray = RecordCodec.seal(
            clientKeys.bToAAesKey,
            clientKeys.bToANoncePrefix,
            clientPrefix,
            Direction.CLIENT_TO_PHONE,
            type.wire,
            sequence,
            body,
        )

        fun clientProof(stage: Byte): ByteArray = activationMac(clientKeys.clientActivationKey, expectedTranscript(lastClientBody), stage)

        fun sendClientIdentity(
            installationId: ByteArray? = null,
            deviceType: DeviceType = DeviceType.DESKTOP,
            sequence: ULong = 0uL,
        ): List<Outgoing> {
            val record = EnrollmentRecords.create(
                installationId ?: CLIENT_INSTALLATION,
                "Desktop",
                deviceType,
                TestPeers.uncompressed(clientIdentityKey.public as ECPublicKey),
                ByteArray(16) { 0x33 },
            )
            val body = EnrollmentRecords.encode(record, if (deviceType == DeviceType.PHONE) IdentityRole.PHONE else IdentityRole.CLIENT)
            lastClientBody = body.copyOf()
            if (installationId != null) clientInstallationHex = TrustEncoding.hex(installationId)
            val frame = RecordCodec.seal(
                clientKeys.bToAAesKey,
                clientKeys.bToANoncePrefix,
                clientPrefix,
                Direction.CLIENT_TO_PHONE,
                RecordType.ENROLL_IDENTITY.wire,
                sequence,
                body,
            )
            return runBlocking { machine.onFrame(frame) }
        }

        /** Sends a verified `activation_commit` for this enrollment at the next client sequence. */
        fun sendCommit(sequence: ULong = 1uL) {
            val et = expectedTranscript(lastClientBody)
            val body = try {
                activationMac(clientKeys.clientActivationKey, et, STAGE_COMMIT)
            } finally {
                et.fill(0)
            }
            val frame = try {
                RecordCodec.seal(
                    clientKeys.bToAAesKey,
                    clientKeys.bToANoncePrefix,
                    clientPrefix,
                    Direction.CLIENT_TO_PHONE,
                    RecordType.ACTIVATION_COMMIT.wire,
                    sequence,
                    body,
                )
            } finally {
                body.fill(0)
            }
            runBlocking { machine.onFrame(frame) }
        }

        /** OTP2-REC-011 display of the pair fingerprint both authenticated identities define. */
        fun expectedPairFingerprint(): String {
            val phone = TrustEncoding.bytes(phonePublicKey)
            val client = TestPeers.uncompressed(clientIdentityKey.public as ECPublicKey)
            val pair = EnrollmentRecords.pairFingerprint(phone, client)
            return try {
                EnrollmentRecords.displayFingerprint(pair)
            } finally {
                pair.fill(0)
            }
        }

        fun expectedTranscript(clientBody: ByteArray): ByteArray = EnrollmentRecords.transcript(
            context,
            phonePoint,
            clientPoint,
            phoneConfirm,
            clientConfirm,
            EnrollmentRecords.encode(
                EnrollmentRecords.decode(openPhoneBody(phoneRecord), IdentityRole.PHONE),
                IdentityRole.PHONE,
            ),
            clientBody,
        )

        fun openPhoneRecord(record: ByteArray, sequence: ULong): ByteArray = openPhoneBody(record, sequence)

        private fun openPhoneBody(record: ByteArray, sequence: ULong = 0uL): ByteArray = RecordCodec.open(
            clientKeys.aToBAesKey,
            clientKeys.aToBNoncePrefix,
            clientPrefix,
            Direction.PHONE_TO_CLIENT,
            sequence,
            record,
        ).body

        fun seedActive(installationIdHex: String) {
            runBlocking {
                repository.identity()
                repository.addPending(
                    PendingPeer(
                        installationIdHex,
                        TrustEncoding.publicKey(P256.generate().public),
                        "Desktop",
                        1,
                        TrustEncoding.hex(ByteArray(32) { 0x44 }),
                    ),
                )
                repository.confirm(installationIdHex, ActivationStep.COMMIT, byteArrayOf(1))
                repository.confirm(installationIdHex, ActivationStep.ACK, byteArrayOf(1))
            }
        }

        fun close() {
            runBlocking { machine.onDisconnect() }
            fake.reset()
        }
    }

    protected companion object {
        /** Hang guard for the gated persistence test: an unreached duplicate check is a regression. */
        const val SUSPENSION_GUARD_MS = 5_000L
        const val U8_MASK = 0xFF
        const val BITS_PER_BYTE = 8
        const val U16_BYTES = 2
        const val HEADER = 3
        const val NONCE_BYTES = 16
        const val PAIRING_ID_BYTES = 16
        const val POINT_BYTES = 65
        const val CONFIRMATION_BYTES = 32
        const val PREPARE_BODY_BYTES = 32
        const val SEQUENCE_OFFSET = 5
        const val LENGTH_OFFSET = 13
        const val SESSION_OFFSET = 15
        const val NONCE_PREFIX_BYTES = 4
        const val GCM_TAG_BITS = 128
        const val REQUEST_FIXED = NONCE_BYTES + 4
        const val VERSION_OFFSET = NONCE_BYTES
        const val CAPS_LEN_OFFSET = NONCE_BYTES + 2
        const val CONTEXT_FIXED = 30 + 6 + PAIRING_ID_BYTES + 2 + NONCE_BYTES + NONCE_BYTES + 4
        const val OFFER_TYPE = 0x02
        const val CA_TYPE = 0x04
        const val PREAUTH_REJECT_TYPE = 0x0F
        const val IDENTITY_TYPE = 0x0100
        const val ERROR_TYPE = 0x0003
        const val PREPARE_TYPE = 0x0104
        const val PHONE_TO_CLIENT = 0x02
        const val STAGE_COMMIT: Byte = 0x01
        const val STAGE_ACK: Byte = 0x03
        const val TYPE_OFFSET = 3
        val APP_ERROR_BODY = byteArrayOf(0x04, 0, 1, 0x61)
        const val CONN_ONE = 1L
        const val CONN_TWO = 2L
        const val CONN_THREE = 3L
        const val BOOT = "boot-a"
        val CONTEXT_PREFIX = "Veles SPAKE2 public context v1".toByteArray(Charsets.US_ASCII)
        val CLIENT_CAPS = byteArrayOf(0x01, 0x03)
        val CLIENT_INSTALLATION = ByteArray(16) { (0x10 + it).toByte() }

        fun frameType(outgoing: List<Outgoing>): Int {
            val frame = outgoing.filterIsInstance<Outgoing.Frame>().firstOrNull() ?: return -1
            return frame.bytes[0].toInt() and U8_MASK
        }

        fun recordType(record: ByteArray): Int = ((record[3].toInt() and U8_MASK) shl BITS_PER_BYTE) or (record[4].toInt() and U8_MASK)

        fun direction(record: ByteArray): Int = record[2].toInt() and U8_MASK

        fun singleRecord(outgoing: List<Outgoing>): ByteArray = outgoing.filterIsInstance<Outgoing.Frame>().single().bytes

        fun outputsOf(outgoing: List<Outgoing>): List<ByteArray> = outgoing.filterIsInstance<Outgoing.Frame>().map { it.bytes }

        fun sawRecord(frames: List<ByteArray>, type: Int): Boolean = frames.any { it.size >= 5 && recordType(it) == type }

        fun wiped(keys: EnrollmentKeys): Boolean = keys.isWiped && keys.fields().all { field -> field.all { it == 0.toByte() } }

        fun expectedPrepareMac(key: ByteArray, et: ByteArray): ByteArray = try {
            Mac.getInstance("HmacSHA256").run {
                init(SecretKeySpec(key, "HmacSHA256"))
                doFinal(et + byteArrayOf(0))
            }
        } catch (_: Exception) {
            fail("HMAC unavailable")
            ByteArray(0)
        }

        fun activationMac(key: ByteArray, et: ByteArray, stage: Byte): ByteArray = try {
            Mac.getInstance("HmacSHA256").run {
                init(SecretKeySpec(key, "HmacSHA256"))
                doFinal(et + byteArrayOf(stage))
            }
        } catch (_: Exception) {
            fail("HMAC unavailable")
            ByteArray(0)
        }

        /**
         * A wire-valid client→phone `enrollment_prepare`: the §7 header (direction `0x01`,
         * type `0x0104`) with a correct AES-256-GCM tag under the client's B-to-A key. The
         * codec itself refuses this type/direction combination, so the record is sealed here.
         */
        fun sealClientPrepare(keys: EnrollmentKeys, prefix: ByteArray, sequence: ULong): ByteArray {
            val body = ByteArray(PREPARE_BODY_BYTES) { 0x5a }
            val header = ByteArray(RecordCodec.HEADER)
            header[0] = 1
            header[1] = 1
            header[2] = Direction.CLIENT_TO_PHONE.wire.toByte()
            header[3] = (RecordType.ENROLLMENT_PREPARE.wire ushr BITS_PER_BYTE).toByte()
            header[4] = RecordType.ENROLLMENT_PREPARE.wire.toByte()
            ByteBuffer.wrap(header).putLong(SEQUENCE_OFFSET, sequence.toLong())
            header[LENGTH_OFFSET] = (body.size ushr BITS_PER_BYTE).toByte()
            header[LENGTH_OFFSET + 1] = body.size.toByte()
            prefix.copyInto(header, SESSION_OFFSET)
            val nonce = ByteArray(NONCE_PREFIX_BYTES + Long.SIZE_BYTES)
            keys.bToANoncePrefix.copyInto(nonce, 0)
            ByteBuffer.wrap(nonce).putLong(NONCE_PREFIX_BYTES, sequence.toLong())
            val ciphertext = try {
                Cipher.getInstance("AES/GCM/NoPadding").run {
                    init(Cipher.ENCRYPT_MODE, SecretKeySpec(keys.bToAAesKey, "AES"), GCMParameterSpec(GCM_TAG_BITS, nonce))
                    updateAAD(header)
                    doFinal(body)
                }
            } catch (failure: Exception) {
                fail("AES-GCM unavailable: $failure")
                ByteArray(0)
            } finally {
                body.fill(0)
            }
            return header + ciphertext
        }

        fun pointFrame(point: ByteArray): ByteArray = PairingFrames.encode(PairingFrameType.PB, point)

        fun requestFrame(clientNonce: ByteArray): ByteArray {
            val payload = ByteArray(REQUEST_FIXED + CLIENT_CAPS.size)
            clientNonce.copyInto(payload, 0)
            payload[VERSION_OFFSET] = 0
            payload[VERSION_OFFSET + 1] = 1
            payload[CAPS_LEN_OFFSET] = (CLIENT_CAPS.size ushr 8).toByte()
            payload[CAPS_LEN_OFFSET + 1] = CLIENT_CAPS.size.toByte()
            CLIENT_CAPS.copyInto(payload, REQUEST_FIXED)
            return PairingFrames.encode(PairingFrameType.REQUEST, payload)
        }

        fun confirmFrame(confirmation: ByteArray): ByteArray = PairingFrames.encode(PairingFrameType.CB, confirmation)

        fun offerOf(outgoing: List<Outgoing>): Offer {
            val frame = singleRecord(outgoing)
            val payload = frame.copyOfRange(HEADER, frame.size)
            var offset = 0
            val pairingId = payload.copyOfRange(offset, offset + PAIRING_ID_BYTES)
            offset += PAIRING_ID_BYTES
            val nonce = payload.copyOfRange(offset, offset + NONCE_BYTES)
            offset += NONCE_BYTES + U16_BYTES
            val capsLength = u16(payload, offset)
            offset += U16_BYTES
            val caps = payload.copyOfRange(offset, offset + capsLength)
            offset += capsLength
            return Offer(pairingId, nonce, caps, payload.copyOfRange(offset, offset + POINT_BYTES))
        }

        fun contextOf(
            pairingId: ByteArray,
            phoneNonce: ByteArray,
            clientNonce: ByteArray,
            phoneCaps: ByteArray,
            clientCaps: ByteArray,
        ): ByteArray {
            val ctx = ByteArray(CONTEXT_FIXED + phoneCaps.size + clientCaps.size)
            var offset = 0
            CONTEXT_PREFIX.copyInto(ctx, offset)
            offset += CONTEXT_PREFIX.size
            offset = putU16(ctx, offset, 1)
            offset = putU16(ctx, offset, 1)
            offset = putU16(ctx, offset, 1)
            pairingId.copyInto(ctx, offset)
            offset += PAIRING_ID_BYTES
            ctx[offset++] = 0x01
            ctx[offset++] = 0x02
            phoneNonce.copyInto(ctx, offset)
            offset += NONCE_BYTES
            clientNonce.copyInto(ctx, offset)
            offset += NONCE_BYTES
            offset = putU16(ctx, offset, phoneCaps.size)
            phoneCaps.copyInto(ctx, offset)
            offset += phoneCaps.size
            offset = putU16(ctx, offset, clientCaps.size)
            clientCaps.copyInto(ctx, offset)
            return ctx
        }

        fun putU16(target: ByteArray, offset: Int, value: Int): Int {
            target[offset] = (value ushr BITS_PER_BYTE).toByte()
            target[offset + 1] = value.toByte()
            return offset + U16_BYTES
        }

        fun u16(source: ByteArray, offset: Int): Int {
            val high = (source[offset].toInt() and U8_MASK) shl BITS_PER_BYTE
            return high or (source[offset + 1].toInt() and U8_MASK)
        }

        data class Offer(val pairingId: ByteArray, val phoneNonce: ByteArray, val caps: ByteArray, val point: ByteArray)
    }
}
