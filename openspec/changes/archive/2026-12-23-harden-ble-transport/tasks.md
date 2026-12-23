## 1. Receiver privilege (M1)

- [x] 1.1 Failing unit tests in `SharingServiceTest`: the state receiver is registered with `RECEIVER_NOT_EXPORTED`; an adapter-off broadcast to a started service publishes `BluetoothOff` and stops it. The second may pass before the change; say so in `apply.md`. (evidence: SharingServiceTest, red on the receiver flag then green, at 6f3c94d6)
- [x] 1.2 Register with `RECEIVER_NOT_EXPORTED` in `SharingService`; 1.1 passes. (evidence: SharingServiceTest, red on the receiver flag then green, at 6f3c94d6)
- [x] 1.3 Instrumented `BluetoothStateReceiverTest`: a non-exported receiver gets the state broadcast after a shell toggle; it restores the adapter state and is skipped without an adapter or a working toggle. It passes on the 6T. (evidence: receiver-broadcast/attempt-2 on the 6T, OK (1 test), at 8567015a)

## 2. Waiting copies (M2)

- [x] 2.1 Failing tests for `PendingIngress` (D1) and for `IngressBudget.MAX_PAYLOAD_BYTES` = 65,536 (D2). (evidence: PendingIngressTest and IngressBudgetTest failed to compile before the implementation at 21869a38)
- [x] 2.2 Implement `PendingIngress` and the constant; 2.1 passes. (evidence: PendingIngressTest, IngressBudgetTest at 21869a38)
- [x] 2.3 Failing `SharingGattServerTest`: values from two peers wait, the server closes, the retained copies are all zero, no slot is in use and a later looper run delivers nothing. Rewrite `disabledTelemetryDoesNoQueuedInboundBookkeeping`: with diagnostics off, waiting copies are registered but not tracked. (evidence: the new SharingGattServerTest cases red without the registry at 21869a38)
- [x] 2.4 Use `PendingIngress` in `SharingGattServer` and remove the old bookkeeping; 2.3 and every existing `sharing` test pass. (evidence: sharing.* unit tests at 21869a38)

## 3. Late advertising success (M5)

- [x] 3.1 Failing `SharingGattServerTest` cases: success after close stops the own callback and publishes nothing; the same when close had no advertiser (replaced by task 3.3: the server keeps its advertiser); a stop during start with a second server running leaves that server's advertisement alone; `SecurityException` and `IllegalStateException` from the late stop are ignored. (evidence: the two stop-count cases red before D3; the other three guard cases passed then at 6db5cd28)
- [x] 3.2 Implement D3; 3.1 passes. (evidence: sharing.* unit tests and detekt at 6db5cd28)

- [x] 3.3 End the advertisement on Bluetooth off (D8): failing tests for a close without an advertiser, for the `STATE_TURNING_OFF` broadcast, for a Stop and a server failure in that state and for a late `STATE_OFF`, then the fix. (evidence: each red before its fix; sharing.* unit tests and detekt pass)

## 4. Permanent guards (M7, M8)

- [x] 4.1 Add `releasePermissionGuard` (D5) and make `releaseHookGuard` depend on it; `./gradlew :app:releaseHookGuard` passes and its log shows both. (evidence: :app:releaseHookGuard ran both guards, 12 permissions match at d0a47077)
- [x] 4.2 Prove the guard: add `BLUETOOTH_SCAN` to the manifest, then separately export the sharing service; the guard fails each time and names the cause. Revert both and record the output in `apply.md`. (evidence: four negative manifests failed and named the cause at d0a47077)
- [x] 4.3 Add `TransportBoundaryTest` (D6) with its violating samples, and the source directories as inputs of the unit-test task; it passes on the current sources. (evidence: TransportBoundaryTest at d0a47077)

## 5. Documentation

- [x] 5.1 Update `docs/otp-06-transport.md` with a section that gives each #120 item its resolution and evidence link, correct the "still deferred" list, and name both guards; update the `release-hook-guard` row in `docs/ci.md`. (evidence: verify gate turn-end passed at 16adfc40)

## 6. Local checks

- [x] 6.1 `spotlessCheck`, `detekt`, `lintDebug`, `testDebugUnitTest`, `:app:releaseHookGuard` and `openspec validate --all` pass. (evidence: spotlessCheck, detekt, lintDebug, testDebugUnitTest, releaseHookGuard, raw-log, openspec validate at 2c92fb22)

## 7. Physical runs

- [x] 7.1 Add the opt-in `SharingLifecyclePhysicalTest` (D7). It has four tests: `holdRealService`, `holdCentralLink`, `stopWhileStarting`, `scanFindsNoPeripheral`. Without its argument all are skipped. (evidence: compileDebugAndroidTestKotlin; skip behaviour runs on the phones at 2c92fb22)
- [x] 7.2 Record the found state of both phones (Bluetooth, fixture app version and permissions). Build the fixture APKs with the existing fixture key, compare the certificates with what is installed, and install on both phones. The central phone's build adds SCAN from a manifest outside the repository. (evidence: docs/evidence/otp06-hardening/manifest.json at 2b3a2bf8)
- [x] 7.3 Run P1 to P4 of D7. Commit the evidence folder that D7 describes: raw captures, manifest, checksums, and an adjudication by a fresh reviewer. `apply.md` holds the verdicts and links. A failed run stays recorded. (evidence: adjudication.md accepts every final-code case within its limits, at c8d5f320; the missed disconnect with scan-only mode on is recorded and owned by #208)
- [x] 7.4 Restore the central phone to a build without SCAN, leave Bluetooth on and the permissions as they were found, and end the device session. (evidence: cleanup/final-state.txt and, for the central's build, manifest.json as stated by the operator; session ended; at 2b3a2bf8)

## 8. Disposition of #120

- [x] 8.1 Write the table of every #120 item (M1 to M8, native-central interop, each lifecycle/radio case) with its evidence or its owning task in `apply.md`, for the pull request body. Ninth-client refusal under real load and the repeats under protected load name #102. (evidence: table in apply.md)

With the archive in finalize, not a task here: create `docs/dev/specs/ble-transport-hardening.mdx` and its `docs.json` entry by `docs/documentation-site.md`, `git add` them and run `docs/checks/check_site.py`.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
