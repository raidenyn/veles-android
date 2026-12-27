package me.nagaev.veles.pairing

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.nagaev.veles.session.AppErrorCode
import me.nagaev.veles.session.P256
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.session.TestPeers
import me.nagaev.veles.trust.TrustState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.interfaces.ECPublicKey

/** Erasure of an enrollment while a step runs, and the fate of an incomplete record. */
internal class EnrollmentErasureTest : EnrollmentTestBase() {
    @Test
    fun everyUseAfterErasureIsRefused() = runBlocking {
        val h = Harness()
        try {
            val session = h.enrollmentSession(h.trust)
            session.erase()

            val refused = listOf<() -> Unit>(
                { session.ownIdentityFrame() },
                { session.open(ByteArray(64)) },
                { session.transcript(ByteArray(8)) },
                { session.prepareFrame() },
                { session.verifyActivation(ByteArray(32), STAGE_COMMIT) },
                { session.activationCompleteFrame() },
                { session.appErrorFrame(AppErrorCode.ENROLLMENT_REJECTED) },
            )
            refused.forEach { use -> assertThrows(EnrollmentReject::class.java) { use() } }
            session.erase()
        } finally {
            h.close()
        }
    }

    @Test
    fun aLateWriteInstallsNothing() = runBlocking {
        val h = Harness()
        val gate = CompletableDeferred<Unit>()
        val entered = CompletableDeferred<Unit>()
        try {
            val session = h.enrollmentSession(GatedAddPending(h.trust, entered, gate))
            val clientKey = P256.generate()
            val client = EnrollmentRecords.create(
                CLIENT_INSTALLATION,
                "Desktop",
                DeviceType.DESKTOP,
                TestPeers.uncompressed(clientKey.public as ECPublicKey),
                ByteArray(NONCE_BYTES) { 0x33 },
            )
            val write = async { session.persist(client, ByteArray(32) { 0x44 }) }
            withTimeout(SUSPENSION_GUARD_MS) { entered.await() }

            session.erase()
            gate.complete(Unit)
            write.await()

            assertNull(session.persistedPeerId)
            assertNull(session.pairFingerprintDisplay)
            assertEquals("the record that was written stays", 1, h.trust.peers().size)
            assertThrows(EnrollmentReject::class.java) { session.prepareFrame() }
            Unit
        } finally {
            gate.complete(Unit)
            h.close()
        }
    }

    @Test
    fun erasedWhileTheIdentityIsRead() = runBlocking {
        val hang = Hang()
        val h = Harness(wrap = { HangingTrust(it, identity = hang) })
        try {
            h.offer()
            h.point()

            val result = hang.whileSuspended({ h.machine.onFrame(confirmFrame(ByteArray(32) { 0x0b })) }) {
                h.machine.eraseNow()
            }

            assertEquals(PREAUTH_REJECT_TYPE, frameType(result))
            assertTrue(result.contains(Outgoing.Disconnect))
            assertNull(h.machine.enrollmentKeysForTest())
            assertEquals("the execution is closed", 0, fake.openHandles())
        } finally {
            h.close()
        }
    }

    @Test
    fun erasedWhileThePendingRecordIsWritten() = runBlocking {
        val hang = Hang()
        val h = Harness(wrap = { HangingTrust(it, addPending = hang) })
        try {
            h.runToCb()

            val result = hang.whileSuspended({ h.sendClientIdentityNow() }) {
                h.machine.eraseNow()
                assertEquals("the binding stays for a revocation", h.clientInstallationHex, h.machine.boundPeerId())
            }

            assertEquals(PREAUTH_REJECT_TYPE, frameType(result))
            assertEquals("the written record stays", 1, h.trust.peers().size)
            assertTrue("no fingerprint is shown", h.fingerprints.isEmpty())
            assertTrue(h.trust.revoked.isEmpty())
        } finally {
            h.close()
        }
    }

    @Test
    fun aCancelDeletesTheRecordThatWasWrittenAfterTheErasure() = runBlocking {
        val hang = Hang()
        val h = Harness(wrap = { HangingTrust(it, addPending = hang) })
        try {
            h.runToCb()
            hang.whileSuspended({ h.sendClientIdentityNow() }) { h.machine.eraseNow() }

            h.machine.cancel()

            assertTrue(h.trust.peers().isEmpty())
        } finally {
            h.close()
        }
    }

    @Test
    fun aCancelDeletesTheIncompleteRecordOfAnErasedEnrollment() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            h.sendClientIdentity()
            h.machine.eraseNow()

            h.machine.cancel()

            assertTrue(h.trust.peers().isEmpty())
        } finally {
            h.close()
        }
    }

    @Test
    fun aCancelKeepsARecordThatBecameActiveAfterTheErasure() = runBlocking {
        val hang = Hang()
        val h = Harness(wrap = { HangingTrust(it, confirmAck = hang) })
        try {
            h.runToCb()
            h.sendClientIdentity()
            h.sendCommit()
            val ack = h.clientRecord(RecordType.ACTIVATION_ACK, 2uL, h.clientProof(STAGE_ACK))
            hang.whileSuspended({ h.machine.onFrame(ack) }) { h.machine.eraseNow() }

            h.machine.cancel()

            assertEquals(TrustState.ACTIVE, h.trust.peers().single().state)
        } finally {
            h.close()
        }
    }

    @Test
    fun erasedWhileACommitIsConfirmed() = runBlocking {
        val hang = Hang()
        val h = Harness(wrap = { HangingTrust(it, confirm = hang) })
        try {
            h.runToCb()
            h.sendClientIdentity()

            val result = hang.whileSuspended({ h.sendCommitNow() }) { h.machine.eraseNow() }

            assertEquals("no activation_complete leaves", PREAUTH_REJECT_TYPE, frameType(result))
            assertEquals(TrustState.COMMITTED_WAITING_ACK, h.trust.peers().single().state)
            assertTrue(h.trust.revoked.isEmpty())
        } finally {
            h.close()
        }
    }

    @Test
    fun anErasedPairingGivesItsSlotBackOnce() = runBlocking {
        val h = Harness()
        try {
            h.offer()
            h.machine.eraseNow()
            h.machine.onDisconnect()

            val second = h.newMachine(CONN_TWO)
            assertEquals(OFFER_TYPE, frameType(second.onFrame(h.requestFrame())))
            val third = h.newMachine(CONN_THREE)
            assertEquals("the slot was given back once", PREAUTH_REJECT_TYPE, frameType(third.onFrame(h.requestFrame())))
            second.onDisconnect()
        } finally {
            h.close()
        }
    }

    @Test
    fun nothingStartsAfterTheErasure() = runBlocking {
        val h = Harness()
        try {
            h.window.open()
            h.machine.eraseNow()

            val result = h.machine.onFrame(h.requestFrame())

            assertEquals(PREAUTH_REJECT_TYPE, frameType(result))
            assertEquals(0, fake.count("start"))
        } finally {
            h.close()
        }
    }

    @Test
    fun aTypeThatPairingDoesNotAllowDeletesTheIncompleteRecord() = forEachIncompleteState { h, sequence ->
        h.machine.onFrame(h.clientRecord(RecordType.PULL_REQUEST, sequence, ByteArray(0)))

        assertTrue(h.trust.peers().isEmpty())
    }

    @Test
    fun anAppErrorDeletesTheIncompleteRecord() = forEachIncompleteState { h, sequence ->
        h.machine.onFrame(h.clientRecord(RecordType.APP_ERROR, sequence, APP_ERROR_BODY))

        assertTrue(h.trust.peers().isEmpty())
    }

    @Test
    fun aRecordThatDoesNotOpenKeepsIt() {
        val damages = listOf<(Harness, ULong) -> ByteArray>(
            { h, n -> h.clientRecord(RecordType.PULL_REQUEST, n, ByteArray(0)).also { it[it.lastIndex] = (it.last() + 1).toByte() } },
            { h, n -> h.clientRecord(RecordType.PULL_REQUEST, n + 5uL, ByteArray(0)) },
            { h, n -> h.clientRecord(RecordType.PULL_REQUEST, n, ByteArray(0)).also { it.fill(0x7f, TYPE_OFFSET, TYPE_OFFSET + 2) } },
            { h, n -> h.clientRecord(RecordType.APP_HEARTBEAT, n, ByteArray(0)).copyOf(SESSION_OFFSET + 4) },
        )
        damages.forEach { damage ->
            forEachIncompleteState { h, sequence ->
                h.machine.onFrame(damage(h, sequence))

                assertEquals(1, h.trust.peers().size)
                assertTrue(h.trust.revoked.isEmpty())
            }
        }
    }

    @Test
    fun anActiveRecordIsNotTouched() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            h.sendClientIdentity()
            h.sendCommit()
            h.machine.onFrame(h.clientRecord(RecordType.ACTIVATION_ACK, 2uL, h.clientProof(STAGE_ACK)))
            assertEquals(PairingState.ACTIVE, h.machine.state)

            h.machine.onFrame(h.clientRecord(RecordType.PULL_REQUEST, 3uL, ByteArray(0)))

            assertEquals(TrustState.ACTIVE, h.trust.peers().single().state)
        } finally {
            h.close()
        }
    }

    @Test
    fun beforeTheRecordIsWrittenNothingIsDeleted() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()

            h.machine.onFrame(h.clientRecord(RecordType.PULL_REQUEST, 0uL, ByteArray(0)))

            assertTrue(h.trust.revoked.isEmpty())
        } finally {
            h.close()
        }
    }

    /** Runs [body] with a fresh enrollment in `awaiting_commit`, then in `committed_waiting_ack`. */
    private fun forEachIncompleteState(body: suspend (Harness, ULong) -> Unit) {
        listOf(false, true).forEach { committed ->
            val h = Harness()
            try {
                h.runToCb()
                h.sendClientIdentity()
                if (committed) h.sendCommit()
                runBlocking { body(h, if (committed) 2uL else 1uL) }
            } finally {
                h.close()
            }
        }
    }
}
