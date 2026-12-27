package me.nagaev.veles.pairing

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import me.nagaev.veles.session.AppErrorCode
import me.nagaev.veles.session.Direction
import me.nagaev.veles.session.RecordCodec
import me.nagaev.veles.session.RecordType
import me.nagaev.veles.trust.TrustEncoding
import me.nagaev.veles.trust.TrustState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.MessageDigest

/**
 * §11.1 `awaiting_cB` → `enrollment_protected` → `awaiting_commit`, the persist-first
 * `enrollment_prepare` gate, the OTP2-STA-012 duplicate refusal and cancel/erasure.
 *
 * The core is the deterministic [EnrollmentCore]: it verifies any 32-byte confirmation and
 * returns a fixed 16-byte `Ke`, so the test can derive the same enrollment schedule as the
 * phone and speak the protected record layer to it. The real core's `Ke` and enrollment
 * vectors stay with `EnrollmentScenarioTest` and `EnrollmentVectorsTest`.
 */
internal class EnrollmentFlowTest : EnrollmentTestBase() {
    @Test
    fun phone_sends_record_only_after_cB_verified() = runBlocking {
        val h = Harness()
        try {
            h.offer()
            assertEquals("the point answer is cA", CA_TYPE, frameType(h.point()))
            assertEquals(PairingState.AWAITING_CB, h.machine.state)
            assertTrue("no enrollment record exists before a verified cB", h.trust.peers().isEmpty())
            assertEquals("no key schedule is derived before cB", 0, fake.count("finish"))

            val outgoing = h.confirm()

            assertEquals(PairingState.ENROLLMENT_PROTECTED, h.machine.state)
            val record = singleRecord(outgoing)
            assertEquals("the first protected record is enroll_identity", IDENTITY_TYPE, recordType(record))
            assertEquals("it is phone→client", PHONE_TO_CLIENT, direction(record))
            assertEquals("one key schedule is derived after cB", 1, fake.count("finish"))
            assertEquals("no trust record is written before the client identity", 0, h.trust.addPendingCalls)
            assertTrue("the one-use code is consumed", h.codeGone())
        } finally {
            h.close()
        }
    }

    @Test
    fun duplicate_installation_id_sends_enrollment_rejected_and_closes_window() = runBlocking {
        val h = Harness()
        try {
            h.seedActive(h.clientInstallationHex)
            h.runToCb()
            val existing = h.trust.peers().single()

            val outgoing = h.sendClientIdentity()

            assertEquals("the duplicate refusal is a protected app_error then a close", 2, outgoing.size)
            val error = singleRecord(outgoing)
            assertEquals("the protected refusal is app_error", ERROR_TYPE, recordType(error))
            val opened = h.openPhoneRecord(error, sequence = 1u)
            assertEquals("the error code is enrollment_rejected", AppErrorCode.ENROLLMENT_REJECTED.wire, opened[0].toInt() and U8_MASK)
            assertTrue("the duplicate check ran before addPending", h.trust.addPendingCalls == 0)
            assertTrue("no prepare was sent", !sawRecord(outputsOf(outgoing), PREPARE_TYPE))
            assertEquals("the machine returns to idle", PairingState.IDLE, h.machine.state)
            assertFalse("the window is closed", h.window.isOpen())
            assertEquals("the existing record is unchanged", existing, h.trust.peers().single())
            assertTrue("the existing record is still active", h.trust.peers().single().state == TrustState.ACTIVE)
        } finally {
            h.close()
        }
    }

    @Test
    fun duplicate_identity_after_persist_rejected_in_awaiting_commit() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            h.sendClientIdentity()
            assertEquals(PairingState.AWAITING_COMMIT, h.machine.state)
            val firstPeer = h.trust.peers().single()
            assertEquals("one pending record after the first identity", TrustState.PENDING, firstPeer.state)
            assertEquals("the fingerprint was published once", 1, h.fingerprints.size)

            val second = ByteArray(16) { (0x50 + it).toByte() }
            val outgoing = h.sendClientIdentity(installationId = second, sequence = 1uL)

            assertEquals("a second identity is the generic failure", PREAUTH_REJECT_TYPE, frameType(outgoing))
            assertTrue("the connection is closed", outgoing.contains(Outgoing.Disconnect))
            assertNotEquals("the machine never becomes active", PairingState.ACTIVE, h.machine.state)
            assertEquals("no second record is created", 1, h.trust.peers().size)
            assertEquals("the first record still owns the store", firstPeer, h.trust.peers().single())
            val storedSecond = h.trust.peers().count { it.installationId == TrustEncoding.hex(second) }
            assertEquals("the second installation id was never stored", 0, storedSecond)
            assertEquals("the store still saw exactly one addPending", 1, h.trust.addPendingCalls)
            assertEquals("a rejected duplicate identity publishes no fingerprint", 1, h.fingerprints.size)
            assertNull("the enrollment keys are erased", h.machine.enrollmentKeysForTest())
        } finally {
            h.close()
        }
    }

    @Test
    fun boundPeerIdIsSetOnlyWhileTheClientIdentityIsDurable() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            assertNull(
                "an enrollment that authenticated no peer is never a termination target",
                h.machine.boundPeerId(),
            )

            h.sendClientIdentity()
            assertEquals("the verified durable client identity binds the connection", h.clientInstallationHex, h.machine.boundPeerId())
            assertEquals("the pending record is durable", 1, h.trust.peers().size)

            h.machine.onDisconnect()

            assertNull("a disconnected enrollment is unbound", h.machine.boundPeerId())
            assertEquals("a non-destructive disconnect keeps the pending record", 1, h.trust.peers().size)
        } finally {
            h.close()
        }
    }

    @Test
    fun revocationCanSelectTheEnrollmentWhilePersistenceIsSuspended() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val h = Harness(peersGate = gate)
        try {
            h.runToCb()
            assertNull(
                "nothing is selectable before the client identity is authenticated",
                h.machine.boundPeerId(),
            )

            val identity = launch(Dispatchers.Default) { h.sendClientIdentity() }
            // A hang guard only: a machine that never reaches the duplicate check has regressed.
            withTimeout(SUSPENSION_GUARD_MS) { h.peersEntered.await() }

            // The persistence path is suspended inside `trust.peers()`, before `addPending`. A
            // revoking selector must already see this connection, or it would sweep, release the
            // fence and let the suspended enrollment recreate the record.
            assertEquals(
                "the authenticated installation id is published before the suspending persist",
                h.clientInstallationHex,
                h.machine.boundPeerId(),
            )
            assertEquals("no record is durable while persistence is suspended", 0, h.trust.addPendingCalls)

            gate.complete(Unit)
            identity.join()

            assertEquals("the enrollment still completes", PairingState.AWAITING_COMMIT, h.machine.state)
            assertEquals("the record became durable after the suspension", 1, h.trust.addPendingCalls)
            assertEquals(
                "the connection stays bound to its peer until the enrollment ends",
                h.clientInstallationHex,
                h.machine.boundPeerId(),
            )
        } finally {
            gate.complete(Unit)
            h.close()
        }
    }

    @Test
    fun duplicate_identity_after_commit_rejected_in_committed_waiting_ack() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            h.sendClientIdentity()
            h.sendCommit()
            assertEquals(PairingState.COMMITTED_WAITING_ACK, h.machine.state)
            val committed = h.trust.peers().single()
            assertEquals("the commit moves the durable record", TrustState.COMMITTED_WAITING_ACK, committed.state)

            val second = ByteArray(16) { (0x60 + it).toByte() }
            val outgoing = h.sendClientIdentity(installationId = second, sequence = 2uL)

            assertEquals("a second identity is the generic failure", PREAUTH_REJECT_TYPE, frameType(outgoing))
            assertTrue("the connection is closed", outgoing.contains(Outgoing.Disconnect))
            assertNotEquals("the machine never becomes active", PairingState.ACTIVE, h.machine.state)
            assertEquals("no second record is created", 1, h.trust.peers().size)
            assertEquals("the committed record survives unchanged", committed, h.trust.peers().single())
            val storedSecond = h.trust.peers().count { it.installationId == TrustEncoding.hex(second) }
            assertEquals("the second installation id was never stored", 0, storedSecond)
            assertEquals("the store still saw exactly one addPending", 1, h.trust.addPendingCalls)
        } finally {
            h.close()
        }
    }

    @Test
    fun pair_fingerprint_published_once_after_identity_persist() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            assertTrue("nothing is published before the client identity", h.fingerprints.isEmpty())

            h.sendClientIdentity()

            assertEquals("one publish after the durable identity", 1, h.fingerprints.size)
            assertEquals("the published value is the shared pair fingerprint", h.expectedPairFingerprint(), h.fingerprints.single())
            assertTrue(
                "the display is XXXX XXXX XXXX",
                h.fingerprints.single().matches(Regex("[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}")),
            )
        } finally {
            h.close()
        }
    }

    @Test
    fun pair_fingerprint_not_published_without_a_successful_identity_persist() = runBlocking {
        val duplicate = Harness()
        try {
            duplicate.seedActive(duplicate.clientInstallationHex)
            duplicate.runToCb()
            duplicate.sendClientIdentity()
            assertTrue("a duplicate identity publishes no fingerprint", duplicate.fingerprints.isEmpty())
        } finally {
            duplicate.close()
        }

        val invalid = Harness()
        try {
            invalid.runToCb()
            invalid.sendClientIdentity(deviceType = DeviceType.PHONE)
            assertTrue("a role-invalid identity publishes no fingerprint", invalid.fingerprints.isEmpty())
        } finally {
            invalid.close()
        }

        val failed = Harness(failPersist = true)
        try {
            failed.runToCb()
            failed.sendClientIdentity()
            assertTrue("a failed persist publishes no fingerprint", failed.fingerprints.isEmpty())
        } finally {
            failed.close()
        }
    }

    @Test
    fun pending_persisted_before_prepare() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            val clientBody = h.clientIdentityBody()
            val expectedEt = h.expectedTranscript(clientBody)

            val outgoing = h.sendClientIdentity()

            val prepare = singleRecord(outgoing)
            assertEquals("the post-persist frame is enrollment_prepare", PREPARE_TYPE, recordType(prepare))
            assertEquals("the machine reached awaiting_commit", PairingState.AWAITING_COMMIT, h.machine.state)
            assertEquals("one complete pending record is persisted", 1, h.trust.addPendingCalls)
            val peer = h.trust.peers().single()
            assertEquals(TrustState.PENDING, peer.state)
            assertEquals("the record stores the canonical transcript", TrustEncoding.hex(expectedEt), peer.enrollmentTranscript)
            assertEquals("the record carries the client installation id", TrustEncoding.hex(CLIENT_INSTALLATION), peer.installationId)
            assertEquals("the record carries the client identity key", h.clientPublicKeyHex(), peer.publicKey)

            val body = h.openPhoneRecord(prepare, sequence = 1u)
            assertEquals("the prepare body is a 32-byte MAC", 32, body.size)
            assertTrue(
                "the prepare MAC is HMAC(phone activation key, ET || 0x00)",
                MessageDigest.isEqual(expectedPrepareMac(h.clientKeys.phoneActivationKey, expectedEt), body),
            )
        } finally {
            h.close()
        }
    }

    @Test
    fun persist_failure_publishes_nothing() = runBlocking {
        val h = Harness(failPersist = true)
        try {
            h.runToCb()

            val outgoing = h.sendClientIdentity()

            assertEquals("a failed persist is the generic failure plus a close", 2, outgoing.size)
            assertEquals("it is preauth_reject", PREAUTH_REJECT_TYPE, frameType(outgoing))
            assertTrue("no prepare frame crossed the wire", !sawRecord(outputsOf(outgoing), PREPARE_TYPE))
            assertTrue("no trust record exists", h.trust.peers().isEmpty())
            assertEquals("the machine returns to idle", PairingState.IDLE, h.machine.state)
            assertFalse("the window is closed", h.window.isOpen())
            assertNull("the enrollment keys are erased", h.machine.enrollmentKeysForTest())

            val next = h.newMachine(CONN_TWO)
            assertEquals(
                "the consumed code cannot start a second enrollment",
                PREAUTH_REJECT_TYPE,
                frameType(next.onFrame(h.requestFrame())),
            )
        } finally {
            h.close()
        }
    }

    @Test
    fun early_or_mismatched_prepare_erases() = runBlocking {
        // `enrollment_prepare` is phone→client only (§11.1). A wire-valid client→phone record
        // with that type is a direction violation: it must be refused generically, the keys
        // erased, the machine returned to idle, and a previously persisted pending record kept
        // for the recovery path. It is sealed by hand because `RecordCodec.seal` itself refuses
        // the type/direction combination.
        val awaiting = Harness()
        try {
            awaiting.runToCb()
            awaiting.sendClientIdentity()
            assertEquals(PairingState.AWAITING_COMMIT, awaiting.machine.state)
            val keys = checkNotNull(awaiting.machine.enrollmentKeysForTest())
            val prepare = sealClientPrepare(awaiting.clientKeys, awaiting.clientPrefix, 1uL)

            val outgoing = awaiting.machine.onFrame(prepare)

            assertEquals("a client-sent prepare is a direction violation", PREAUTH_REJECT_TYPE, frameType(outgoing))
            assertEquals(PairingState.IDLE, awaiting.machine.state)
            assertTrue("every key field is zero", wiped(keys))
            assertFalse("the window stays consumed", awaiting.window.isOpen())
            assertEquals(
                "the persisted pending record survives the direction violation",
                TrustState.PENDING,
                awaiting.trust.peers().single().state,
            )
        } finally {
            awaiting.close()
        }

        // The same record before the client identity is equally a direction violation and
        // publishes nothing.
        val protected = Harness()
        try {
            protected.runToCb()
            assertEquals(PairingState.ENROLLMENT_PROTECTED, protected.machine.state)
            val keys = checkNotNull(protected.machine.enrollmentKeysForTest())
            val prepare = sealClientPrepare(protected.clientKeys, protected.clientPrefix, 0uL)

            val outgoing = protected.machine.onFrame(prepare)

            assertEquals("an early prepare is refused", PREAUTH_REJECT_TYPE, frameType(outgoing))
            assertEquals(PairingState.IDLE, protected.machine.state)
            assertTrue("every key field is zero", wiped(keys))
            assertTrue("nothing is persisted", protected.trust.peers().isEmpty())
        } finally {
            protected.close()
        }
    }

    @Test
    fun cancel_after_pending_deletes_record() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            h.sendClientIdentity()
            assertEquals(TrustState.PENDING, h.trust.peers().single().state)
            val keys = checkNotNull(h.machine.enrollmentKeysForTest())
            // A window opened after the consumed cB must be closed by cancel as well.
            h.window.open()
            assertTrue("the post-cB window is open before cancel", h.window.isOpen())

            val outgoing = h.machine.cancel()

            assertEquals("cancel closes the connection", listOf(Outgoing.Disconnect), outgoing)
            assertTrue("cancel deletes the current enrollment's pending record", h.trust.peers().isEmpty())
            assertEquals("cancel deletes through revocation", listOf(h.clientInstallationHex), h.trust.revoked)
            assertTrue("the enrollment keys are erased", wiped(keys))
            assertTrue("the code is erased", h.codeGone())
            assertFalse("the window is closed", h.window.isOpen())
            assertEquals("no core handle survives", 0, fake.openHandles())
            assertEquals(PairingState.IDLE, h.machine.state)
        } finally {
            h.close()
        }
    }

    @Test
    fun code_one_use_after_cB() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            h.sendClientIdentity()
            assertFalse("a verified cB consumes the window", h.window.isOpen())
            assertTrue("the code is gone", h.codeGone())

            val second = h.newMachine(CONN_TWO)
            val refusal = second.onFrame(h.requestFrame())
            assertEquals("a second code entry is refused", PREAUTH_REJECT_TYPE, frameType(refusal))

            // A later enrollment failure cannot reopen the consumed code either.
            val failure = h.machine.onFrame(ByteArray(RecordCodec.HEADER + RecordCodec.TAG))
            assertEquals("a malformed protected record fails closed", PREAUTH_REJECT_TYPE, frameType(failure))
            assertFalse("the failure leaves the window closed", h.window.isOpen())
        } finally {
            h.close()
        }
    }

    @Test
    fun hint_does_not_select_identity() = runBlocking {
        val h = Harness()
        try {
            val own = h.phoneInstallationId()
            h.runToCb()

            val phoneRecord = h.phoneRecord
            val opened = h.openPhoneRecord(phoneRecord, sequence = 0u)
            val phoneBody = EnrollmentRecords.decode(opened, IdentityRole.PHONE)
            assertTrue(
                "the phone record always carries the trust-store identity",
                MessageDigest.isEqual(own, phoneBody.installationId),
            )

            // A client-suggested installation id (the connection hint) is a PEER value: it
            // never becomes the local identity and never replaces the repository identity.
            val hinted = ByteArray(16) { (0x40 + it).toByte() }
            val outgoing = h.sendClientIdentity(installationId = hinted)
            val peer = h.trust.peers().single()
            assertEquals("the peer id is the client value", TrustEncoding.hex(hinted), peer.installationId)
            assertTrue("the local identity is unchanged", MessageDigest.isEqual(own, h.phoneInstallationId()))
            assertTrue(
                "a prepare follows the client record persisted under the hinted peer id",
                sawRecord(outputsOf(outgoing), PREPARE_TYPE),
            )
        } finally {
            h.close()
        }
    }

    @Test
    fun erasure_on_success_failure_cancel() = runBlocking {
        val success = Harness()
        try {
            success.runToCb()
            success.sendClientIdentity()
            val keys = checkNotNull(success.machine.enrollmentKeysForTest())
            success.machine.onDisconnect()
            assertTrue("a completed exchange erases its keys when the connection ends", wiped(keys))
            assertEquals("the pending record survives an ordinary disconnect", 1, success.trust.peers().size)
        } finally {
            success.close()
        }

        val failure = Harness()
        try {
            failure.runToCb()
            val keys = checkNotNull(failure.machine.enrollmentKeysForTest())
            failure.sendClientIdentity(deviceType = DeviceType.PHONE)
            assertTrue("a rejected enrollment erases its keys", wiped(keys))
            assertTrue("nothing was persisted", failure.trust.peers().isEmpty())
        } finally {
            failure.close()
        }

        val cancel = Harness()
        try {
            cancel.runToCb()
            val keys = checkNotNull(cancel.machine.enrollmentKeysForTest())
            cancel.machine.cancel()
            assertTrue("cancel erases its keys", wiped(keys))
        } finally {
            cancel.close()
        }
    }

    @Test
    fun record_type_outside_allow_list_erases() = runBlocking {
        val h = Harness()
        try {
            h.runToCb()
            val keys = checkNotNull(h.machine.enrollmentKeysForTest())
            val pull = RecordCodec.seal(
                h.clientKeys.bToAAesKey,
                h.clientKeys.bToANoncePrefix,
                h.clientPrefix,
                Direction.CLIENT_TO_PHONE,
                RecordType.PULL_REQUEST.wire,
                0uL,
                ByteArray(0),
            )

            val outgoing = h.machine.onFrame(pull)

            assertEquals("an unauthorized class is the generic failure", PREAUTH_REJECT_TYPE, frameType(outgoing))
            assertTrue("the protected session is erased", wiped(keys))
            assertEquals(PairingState.IDLE, h.machine.state)
            assertTrue("no record is written", h.trust.peers().isEmpty())
        } finally {
            h.close()
        }
    }
}
