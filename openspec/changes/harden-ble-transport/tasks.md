## 1. Receiver privilege (M1)

- [ ] 1.1 Failing unit tests in `SharingServiceTest`: the state receiver is registered with `RECEIVER_NOT_EXPORTED`; an adapter-off broadcast to a started service publishes `BluetoothOff` and stops it. The second may pass before the change; say so in `apply.md`.
- [ ] 1.2 Register with `RECEIVER_NOT_EXPORTED` in `SharingService`; 1.1 passes.
- [ ] 1.3 Instrumented `BluetoothStateReceiverTest`: a non-exported receiver gets the state broadcast after a shell toggle; it restores the adapter state and is skipped without an adapter or a working toggle. It passes on the 6T.

## 2. Waiting copies (M2)

- [ ] 2.1 Failing tests for `PendingIngress` (D1) and for `IngressBudget.MAX_PAYLOAD_BYTES` = 65,536 (D2).
- [ ] 2.2 Implement `PendingIngress` and the constant; 2.1 passes.
- [ ] 2.3 Failing `SharingGattServerTest`: values from two peers wait, the server closes, the retained copies are all zero, no slot is in use and a later looper run delivers nothing. Rewrite `disabledTelemetryDoesNoQueuedInboundBookkeeping`: with diagnostics off, waiting copies are registered but not tracked.
- [ ] 2.4 Use `PendingIngress` in `SharingGattServer` and remove the old bookkeeping; 2.3 and every existing `sharing` test pass.

## 3. Late advertising success (M5)

- [ ] 3.1 Failing `SharingGattServerTest` cases: success after close stops the own callback and publishes nothing; the same when close had no advertiser; a stop during start with a second server running leaves that server's advertisement alone; `SecurityException` and `IllegalStateException` from the late stop are ignored.
- [ ] 3.2 Implement D3; 3.1 passes.

## 4. Permanent guards (M7, M8)

- [ ] 4.1 Add `releasePermissionGuard` (D5) and make `releaseHookGuard` depend on it; `./gradlew :app:releaseHookGuard` passes and its log shows both.
- [ ] 4.2 Prove the guard: add `BLUETOOTH_SCAN` to the manifest, then separately export the sharing service; the guard fails each time and names the cause. Revert both and record the output in `apply.md`.
- [ ] 4.3 Add `TransportBoundaryTest` (D6) with its violating samples, and the source directories as inputs of the unit-test task; it passes on the current sources.

## 5. Documentation

- [ ] 5.1 Update `docs/otp-06-transport.md` with a section that gives each #120 item its resolution and evidence link, correct the "still deferred" list, and name both guards; update the `release-hook-guard` row in `docs/ci.md`.

## 6. Local checks

- [ ] 6.1 `spotlessCheck`, `detekt`, `lintDebug`, `testDebugUnitTest`, `:app:releaseHookGuard` and `openspec validate --all` pass.

## 7. Physical runs

- [ ] 7.1 Add the opt-in `SharingLifecyclePhysicalTest` (D7). It has four tests: `holdRealService`, `holdCentralLink`, `stopWhileStarting`, `scanFindsNoPeripheral`. Without its argument all are skipped.
- [ ] 7.2 Record the found state of both phones (Bluetooth, fixture app version and permissions). Build the fixture APKs with the existing fixture key, compare the certificates with what is installed, and install on both phones. The central phone's build adds SCAN from a manifest outside the repository.
- [ ] 7.3 Run P1 to P4 of D7. Commit the evidence folder that D7 describes: raw captures, manifest, checksums, and an adjudication by a fresh reviewer. `apply.md` holds the verdicts and links. A failed run stays recorded.
- [ ] 7.4 Restore the central phone to a build without SCAN, leave Bluetooth on and the permissions as they were found, and end the device session.

## 8. Disposition of #120

- [ ] 8.1 Write the table of every #120 item (M1 to M8, native-central interop, each lifecycle/radio case) with its evidence or its owning task in `apply.md`, for the pull request body. Ninth-client refusal under real load and the repeats under protected load name #102.

With the archive in finalize, not a task here: create `docs/dev/specs/ble-transport-hardening.mdx` and its `docs.json` entry by `docs/documentation-site.md`, `git add` them and run `docs/checks/check_site.py`.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
