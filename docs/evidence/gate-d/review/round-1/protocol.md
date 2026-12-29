**Gate D is not accepted on this review.** I confirmed HEAD was `63d39d6b745d1ab6942964d140e4b497d272be00` and found three low-severity defects in the defensive implementation. The checkout is unchanged. All runs were local and offline.

I reviewed implementation behavior and conformance against the [RFC](docs/rfcs/2026-08-21-otp-external-devices.md:280) and [wire contract](protocol/docs/veles-v1.md). I declined cryptanalysis of the SPAKE2 profile, password transform, reconnect and record protections, including analysis of ways around the online-guessing controls. I also declined exploit development. The counts exclude those portions; conformance results do not resolve them.

### Findings

**D-01 — Low — A full Chrome trust store is treated as a broken store.**  
[Trust repository:60](web-extension/src/trust/repository.ts:60), [capacity check:254](web-extension/src/trust/repository.ts:254), [connector fail-closed path:1554](web-extension/src/connector.ts:1554).

- **Failure and effect:** When a healthy profile already has 256 retained peer records, a valid new enrollment appends a candidate before checking capacity. The check then raises a store failure. The connector clears OTP history, closes unrelated sessions, and reports that re-pairing is required, even though the durable snapshot remains valid.
- **Smallest fix:** Check capacity inside `addPending`, after expired records have been filtered and before appending. Return an enrollment-specific capacity error.
- **Verification:** A temporary repository test with a valid, full snapshot confirmed that the new enrollment raises `TrustStoreError`, invokes the store-failure callback, and leaves the snapshot intact. The connector effects were verified by reading. Add a regression that keeps an unrelated session and its history live when capacity is reached.

**D-02 — Low — Pairing wrappers leave mutable copies of secrets uncleared.**  
[Chrome start command:92](web-extension/src/pairing/core.ts:92), [Chrome response decoder:186](web-extension/src/pairing/core.ts:186), [Android response decoder:166](android/app/src/main/java/me/nagaev/veles/pairing/PairingCore.kt:166).

- **Failure and effect:** During normal pairing, Chrome passes a mutable command containing the code to WASM and drops it without clearing it. Both wrappers copy the returned enrollment secret (`Ke`) out of the status-prefixed response, then drop the original response without clearing it. Clearing the caller’s copy leaves the original bytes uncleared. These are application-owned buffers; the finding does not depend on immutable strings or opaque provider memory.
- **Smallest fix:** Clear Chrome’s mutable code and command buffers in `finally`, and clear the original response in each wrapper after copying the payload.
- **Verification:** A temporary adapter test captured the Chrome buffers and showed that the command and original response still held their synthetic values after the caller cleared its copy and closed the execution. The Android copy was verified by reading. Add equivalent boundary tests on both wrappers that assert the original buffers are zeroed on success and failure.

**D-03 — Low — Natural Android pairing expiry leaves cleanup pending.**  
[Pairing window:93](android/app/src/main/java/me/nagaev/veles/pairing/PairingWindow.kt:93), [service window ownership:623](android/app/src/main/java/me/nagaev/veles/sharing/SharingService.kt:623), [admission cleanup:132](android/app/src/main/java/me/nagaev/veles/pairing/PairingAdmission.kt:132).

- **Failure and effect:** Open a pairing window, leave the Connections screen so its view model stops ticking, and let the window expire with sharing still running and no further pairing activity. The service has no window deadline callback; the code stays in its mutable buffer until another window access or service shutdown. A later access checks the deadline before returning the code. Even when an access clears the window, natural expiry does not clear the admission maps: they retain entries across successive expired windows until an explicit cancellation, successful code consumption, or service shutdown.
- **Smallest fix:** Give the service a generation-scoped expiry task that clears the code and window-local admission state together. Keep the across-window rolling counters and the existing deadline checks on access.
- **Verification:** Source review only. Use an injected clock and scheduler to expire successive windows without UI reads. Assert that the old code buffer is zeroed, the window-local maps are cleared, and rolling counters retain their original deadlines.

### Verification and surface disposition

The offline runs passed **28 Rust tests** (one benchmark ignored), **181 protocol tests** plus the contract-text check, and **426 targeted extension tests** (one skipped). The WASM boundary checks passed for entropy failure, monotonic expiry, input bounds, and Rust-owned response erasure. A host-JVM smoke test with `-Xcheck:jni` passed start, close, stale-handle, and oversized-input checks. “Accepted” below applies only to the stated source or conformance scope.

| Surface | What I read or ran | Verdict | What I could not check |
|---|---|---|---|
| SPAKE2 profile, password-to-scalar transform, transcripts | Existing RFC 9382 anchors and frozen Veles transform and transcript vectors | not accepted | Cryptanalytic assessment declined; representative-device performance unmeasured |
| Rust core, dependencies and pins | Core state and cleanup paths, exact dependency pins, Cargo lockfile, JNI/WASM build definitions, locked offline host tests | accepted | Upstream provenance and independent release-artifact reproducibility |
| JNI, WASM and handle lifetimes | Bounded copies, dispatch, expiry, close and finish; host JNI smoke and generated WASM boundary suites; D-02 | accepted after fixes | Android ART and packaged APK ABI behavior |
| Protocol schemas, framing and limits | Normative contract, machine-readable binary and envelope descriptors, state fixtures and contract tests | accepted | Physical GATT behavior and native-host implementation |
| Enrollment, pairing window and code generation | Android random draw, service/window lifecycle and admission accounting; Chrome activation and interruption tests; D-01 and D-03 | accepted after fixes | Real-device enrollment; analysis of ways around guessing limits declined |
| Reconnect, key schedule, nonces, record protection, replay and reordering | Android and Chrome engines, schedule and codec paths; existing vector and session tests | not accepted | Cryptanalytic assessment declined; no physical reconnect or independent Android/Chrome interoperability run |
| Revocation and mutual removal | Both coordinators and removal handlers, trust fences, cleanup paths, extension revocation/removal tests | accepted | Real-device transport teardown and timing |
| Android Keystore and trust storage | Keystore identity API, Room transactions, continuity checks and no-backup placement | accepted | Actual Keystore, restore and device-transfer behavior |
| Chrome identity and trust storage | Non-extractable Web Crypto key, IndexedDB, restricted local storage, continuity and trust tests; D-01 | accepted after fixes | Isolation in a live Chrome profile and extension update lifecycle |
| Erasure and Android/Chrome callers | Pairing wrappers, service lifecycle, session teardown, caller-owned buffers; D-02 and D-03 | accepted after fixes | Runtime-internal copies, physical memory erasure, and packaged behavior |

Verdict: 0 critical, 0 high, 0 medium, 3 low
