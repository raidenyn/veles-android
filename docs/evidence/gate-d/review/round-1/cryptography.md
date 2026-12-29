# Cryptographic review, Veles release gate D

**Reviewed commit:** `63d39d6b745d1ab6942964d140e4b497d272be00`, confirmed at the start and end. The worktree is clean and I changed nothing in it.

**Result:** no break of the pairing, reconnect or record cryptography. There are two low findings:
- **C-01:** the online-guess limit resets when sharing restarts. Proved by a run.
- **C-02:** record type and exact length are readable over the air. Shown by reading and calculation.

I declined no part. The limits of what I could check are in the last section.

## What I ran
All builds ran in a scratch copy under `/tmp`, without a phone, remote computer or network service.

| Run | Result |
|---|---|
| Rust `veles-crypto` with the `conformance` feature | 28 passed, 1 ignored (benchmark). Includes the RFC 9382 vectors. |
| Independent Python calculation (own P-256, HKDF and ECDSA) against `protocol/v1/fixtures/crypto.json` | All compared values match: password PRK/OKM, `w`, `pA`, `pB`, `K`, `TT`, `cA`, `cB` and the reconnect ECDH secret. Both reconnect signatures verify and are low-S. |
| TypeScript pairing, session, trust, fixture and gate-B tests | 341 passed, 3 skipped |
| Kotlin pairing and session tests, plus `SharingServiceTest` | All 273 existing tests passed |
| My throwaway Kotlin test for C-01, two cases | Both fail on the reviewed code, which confirms the finding |

My first version of the C-01 test failed in its own setup. I discarded that result, corrected the test and ran it again.

## Findings

### C-01 (low): restarting sharing resets the rolling guess budget
**Location:** `android/app/src/main/java/me/nagaev/veles/sharing/SharingService.kt:632`. The endpoint is created at line 216 and dropped at line 348.

**Requirement:** OTP2-CRY-008 allows at most 5 attempts in any rolling 300 s across all pairing IDs.

**Cause:** `PairingAdmission` holds the counters in memory and belongs to `PairingEndpoint`. Each service start creates a new endpoint. Stop, Bluetooth off and any service failure drop the old one.

**Attacker and steps:**
1. The user opens a pairing window. An active attacker in range uses all 5 guesses, so the user's own pairing fails.
2. The user turns Bluetooth or sharing off and on, then opens a new window.
3. The attacker gets 5 more guesses inside the same 300 s.

**Effect:**
- With `k` restarts, the chance of a hit within one interval is about `5(k+1)/10^6` instead of `5/10^6`.
- A hit enrols the attacker's device as a trusted peer.
- The attacker cannot cause the restart through the protocol. Every new window needs a user action and has a new random code, so severity is low.

**Proof by run:** after 5 charged attempts, a new window in the same service returned `Reject`. After a restart at the same clock value it returned `Allow`. This held for both Bluetooth off/on and Stop/Start.

**By reading only:** a process restart has the same effect.

**Smallest fix:** keep one `PairingAdmission` per process, outside the service. For process death, either store the charge times with a boot token or state the exception in OTP2-CRY-008.

**Wire contract change:** no.

**Test:** charge 5 attempts, end the service, start it again with the same clock, and expect the sixth to be rejected. Cover Bluetooth off and user Stop.

### C-02 (low): a passive listener sees when a code is delivered and how long its text is
**Location:** `android/app/src/main/java/me/nagaev/veles/session/RecordCodec.kt:100-117`, `web-extension/src/session/record.ts:96`, and `protocol/docs/veles-v1.md:1205-1207`.

**Cause:** the 23-byte record header is authenticated but not encrypted. It contains the record type and the exact ciphertext length.

**Attacker and steps:**
1. A listener in range records the plain GATT traffic. No key is needed.
2. Type `0x0203` marks a pushed code at the moment it is sent.
3. The record length is `99 + code bytes + merchant bytes`.
4. The reconnect hello shows the stable installation ID in plaintext.

**Effect:**
- The listener learns when this installation received a bank code, and the combined length of code and merchant name.
- Someone who can trigger a code for a known account can test whether that person's phone is nearby.
- The code and merchant text stay confidential.
- OTP2-SEC-003 accepts tracking by stable ID only. I found no text in the contract, RFC or user documentation that accepts this second leak.

**Evidence:** by reading and calculation. The push fixture fits the formula: 99 + 6 + 5 = 110 bytes.

**Smallest fix:** record this as an accepted limitation next to OTP2-SEC-003 and in the user privacy text.

**Wire contract change:** no for the documentation fix. Yes for padding the body or moving the type inside the ciphertext.

**Test:** for the documentation fix, a contract check for the statement. For a wire fix, encode events with different merchant lengths and expect equal record lengths and no plaintext type.

## Analysis by topic

### 1. SPAKE2 profile: accepted
- **Group and constants:** P-256 with the RFC's M and N. The cofactor is 1.
- **Roles:** the phone is A and the client is B, with fixed, different identity strings. The strings name roles, not devices. The real identity keys are exchanged under keys from this run and bound into `ET`.
- **Transcript:** every field has an 8-byte little-endian length, so the encoding is unambiguous. The context binds pairing ID, nonces, roles, capabilities, versions and ciphersuite.
- **Confirmation:** the client releases `cB` only after it verifies `cA`. The phone releases session keys only after it verifies `cB`. Comparison is constant-time.
- **Bad points:** wrong length, wrong prefix, off-curve points and an identity result all end the attempt.
- **Deviation:** no memory-hard password function. This is documented and acceptable for a random, single-use code with no offline test.
- **Constant time:** by reading, secret operations use the constant-time RustCrypto P-256 code. I did not measure timing.

### 2. Code to scalar: accepted
- **Bias:** 40 bytes of HKDF output are reduced modulo the group order. Bias is at most about 2^-64, and the calculated distance for a uniform input is about 1.3e-29.
- **Domain separation:** the pairing ID is the salt and a Veles-specific label is the info value.
- **Offline test:** a captured transcript gives none. An active attacker tests one guess per run.
- **Later leaks:** the code, `Ke` and ephemerals are erased, and stored `ET` is a hash of public values. Learning the code later does not recover old keys without solving a Diffie-Hellman problem. Erasure in JVM and JavaScript memory is best effort.

### 3. Online guessing: accepted after fixes (C-01)

| Case | Attempts | Probability |
|---|---|---|
| One window | 5 | 5 × 10^-6 |
| 10 windows, all attempts used | 50 | 5 × 10^-5 |
| Windows opened continuously for 1 hour | at most 65 | 6.5 × 10^-5 |
| Windows opened continuously for 24 hours | at most 1445 | 1.4 × 10^-3 |

- **Many connections or addresses:** no gain. The limits are phone-wide.
- **Cancel or new window:** the rolling budget stays. Only the per-ID count is cleared.
- **Restart:** the budget resets (C-01). The table assumes no restart.
- **Client side:** each code entry gives a false phone one guess. There is no automatic retry and no attempt limit, so `k` entries of the same code add `k` guesses.
- **Relay:** a relay only completes the honest pairing. Changing a message breaks confirmation.
- **Unknown key share:** enrolment has no proof that a peer owns its identity key. Reconnect signs both installation IDs and duplicates are refused. I found no way to obtain a code from this.
- **Denial of service:** an attacker can use the 5 attempts and block pairing for up to 300 s.

### 4. Trust activation: accepted
- Each stage has its own MAC over `ET` and a stage byte, with a separate key per direction, inside the ordered encrypted channel.
- Dropping or delaying messages leaves at worst a one-sided or incomplete record. That record allows only recovery, never codes.
- Codes need a new signed session with both sides active. Replay fails because keys and sequence are new.
- The remaining effect is availability: the user may have to remove a device on the phone.

### 5. Reconnect authentication: accepted
- **Signed data:** both sides sign both complete hellos, which hold IDs, ephemeral keys, nonces, roles, version and capabilities.
- **Freshness and reflection:** new ephemerals and nonces are used each time. Role bytes and fixed order stop reflection.
- **Downgrade:** only one version and ciphersuite exist.
- **Key-compromise impersonation:** stealing one side's identity key does not let the attacker impersonate the other side to it.
- **Forward secrecy:** yes, from ephemeral ECDH.
- **Identity hiding:** none. The contract accepts this in OTP2-SEC-003.

### 6. Key schedule and records: accepted after fixes (C-02)
- **Separation:** enrolment, reconnect, recovery and each direction use different labels and keys.
- **Nonces:** a per-direction prefix plus a 64-bit sequence. Keys are new on each connection, the sequence is reserved before encryption, and wrap is refused.
- **Integrity:** the whole header is authenticated. Only the exact next sequence is accepted, so replay, reordering and gaps end the session.
- **Truncation:** a cut record is rejected. A dropped final record looks like a disconnect, and the next pull recovers it.

### 7. Agreement of contract, Rust, Kotlin and TypeScript: accepted
- I found no cryptographic disagreement. All three implementations pass their tests against the shared fixtures, and my separate calculation agrees on the values it covered.
- **Contract gap, not counted as a finding:** on a failed activation MAC during recovery, `web-extension/src/pairing/activation.ts:29` also deletes an `active_activation_pending` record. The comment at line 196 says active-family records are never touched. The contract and fixture define only the `pending` case. Only the authenticated phone can cause it, and the result is a new pairing.

## Topic table

| Topic | Read, ran or calculated | Verdict | Could not be checked |
|---|---|---|---|
| 1. SPAKE2 profile | Read the Rust core and contract; ran Rust tests; recalculated the pairing vector | accepted | Timing on real hardware, in WASM and in the browser |
| 2. Code to scalar | Read the code; recalculated the vector; calculated bias | accepted | Actual memory erasure in the JVM and JavaScript engine |
| 3. Online guessing | Read admission, window, service and extension callers; calculated probabilities; ran the restart proof | accepted after fixes | Attack rate over real Bluetooth; a real process kill |
| 4. Trust activation | Read both engines and the contract; ran Kotlin and TypeScript activation tests | accepted | Message loss on a real radio link |
| 5. Reconnect authentication | Read both engines; ran tests; verified signatures and ECDH independently | accepted | Android Keystore hardware behaviour |
| 6. Key schedule and records | Read both codecs; ran tests; calculated record lengths | accepted after fixes | A real radio capture of the length and timing leak |
| 7. Agreement | Compared the contract and three implementations; ran the shared-fixture tests | accepted | Whether the WASM file matches this source: I used an existing local build and did not rebuild it. My calculation did not cover the enrolment keys, reconnect HKDF outputs or AES-GCM; only the project's tests do. |

Verdict: 0 critical, 0 high, 0 medium, 2 low
