Planning: detailed

# BLE Transport Hardening Implementation Plan

> **For agentic workers:** run this through `openspec-apply-change` and the schema's executor choice (Execution: direct). Steps use checkbox (`- [ ]`) syntax for tracking; tick the matching item in `tasks.md` when its outcome holds.

**Goal:** Close M1, M2, M5, M7 and M8 of issue #120 with automated checks, and record physical evidence for the lifecycle cases that two phones can produce.

**Architecture:** `SharingGattServer` keeps its main-looper model; a small `PendingIngress` registry takes over every copied callback value until the looper processes it, so close can erase what is left. Two guards make manual inspections permanent: a Gradle task on the merged release manifest and a JVM test over the sources.

**Tech Stack:** Kotlin, Android (minSdk 33, target 35), AGP 9.3, JUnit 4, MockK, Robolectric 4.14.1, AndroidX Test.

**Spec:** `specs/ble-transport-hardening/spec.md`, `specs/ble-sharing-availability/spec.md` and `design.md` in this change folder (D1 to D7).

## Global Constraints

- No new dependency, no protocol change, no change to a limit: 8 peers, 16 values per peer, 512 bytes per value.
- Unit tests never sleep and never read the wall clock; drain or advance the Robolectric looper.
- Run Gradle from `android/`. Test sources of the package: `android/app/src/test/java/me/nagaev/veles/sharing/` (below: `T/`); main sources: `android/app/src/main/java/me/nagaev/veles/sharing/` (below: `M/`).
- Never regenerate, replace or commit a signing key; never uninstall an app or clear its data; compare certificates before `adb install -r`.
- Commit subjects are Conventional Commits, `type(android): …`. The push needs `node .agents/harness/verify-gate/cli.mjs run task-end` for HEAD.
- `BLUETOOTH_SCAN` never enters a file of this repository's manifests.

## Order and intermediate states

Tasks 1 to 4 are independent in behaviour but Tasks 2 and 3 edit the same class, so run them in order. After every task the module compiles and its tests pass. Task 5 documents what 1 to 4 built. Task 6 needs all of them. Task 7 runs on the exact commit that Task 6 checked; a later code change needs the affected cases again.

## Review Focus

- A callback that races with close on a binder thread: the value is erased or refused, never left behind (Task 2, `admitAfterCloseCopiesNothing`).
- Close called from inside the block that is processing a value (a failure state tears the service down): the slot is freed once and the copy is zeroed (Task 2, `closeWhileProcessingErasesTheValueOnce`).
- Close called twice, as `fail()` and `onDestroy()` can do: the second call is harmless (Task 2, `secondCloseIsEmpty`).
- Bluetooth is off when the late success arrives, so there is no advertiser: nothing is thrown (Task 3, `lateSuccessWithoutAdvertiserIsHarmless`).
- A permission declared as `uses-permission-sdk-23` by a library: the guard sees it (Task 4, Step 3).

---

### Task 1: Least-privilege receiver (tasks 1.1 to 1.3)

**Files:**
- Modify: `M/SharingService.kt` (the `registerReceiver` call in `onStartCommand`)
- Test: `T/SharingServiceTest.kt`
- Create: `android/app/src/androidTest/java/me/nagaev/veles/sharing/BluetoothStateReceiverTest.kt`

- [ ] **Step 1: Write the tests** in `SharingServiceTest`, using the existing `singleAdvertisementPhone()` and `startedService()`:

```kotlin
@Test fun bluetoothStateReceiverIsNotExported() {
    val app = singleAdvertisementPhone()
    startedService()
    val wrapper = shadowOf(app).registeredReceivers.single { it.intentFilter.hasAction(BluetoothAdapter.ACTION_STATE_CHANGED) }
    assertEquals(Context.RECEIVER_NOT_EXPORTED, wrapper.flags and (Context.RECEIVER_EXPORTED or Context.RECEIVER_NOT_EXPORTED))
}

@Test fun bluetoothOffBroadcastStopsTheService()
```

The second sets the shadow adapter to `STATE_OFF`, sends `Intent(BluetoothAdapter.ACTION_STATE_CHANGED)` through the application, idles the main looper, and asserts availability `BluetoothOff`, `isStoppedBySelf` and no foreground notification.

- [ ] **Step 2: Run** `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.SharingServiceTest"`. Expected: the first new test fails with `expected:<4> but was:<2>`; the second passes, because teardown exists already.
- [ ] **Step 3: Change the flag** to `RECEIVER_NOT_EXPORTED`, with a comment that `system_server` sends this protected broadcast and that some other Bluetooth broadcasts come from another uid and would not arrive.
- [ ] **Step 4: Run the class again.** Expected: PASS.
- [ ] **Step 5: Write `BluetoothStateReceiverTest.nonExportedReceiverGetsTheStateBroadcast`.** Skip with `assumeTrue` when there is no adapter or `BLUETOOTH_CONNECT` is not granted. Register a receiver with `RECEIVER_NOT_EXPORTED` that counts down a latch for any `ACTION_STATE_CHANGED`. Toggle with `UiAutomation.executeShellCommand("cmd bluetooth_manager disable")` (or `enable` when it was off), read its output to the end, and skip when it does not contain `Success`. Wait at most 15 s for the latch. In `finally`, unregister, restore the found state with the opposite command and wait for it with `cmd bluetooth_manager wait-for-state:STATE_ON` or `STATE_OFF`.
- [ ] **Step 6: Run it on the 6T** from the fixture build of Task 7, Step 3: `adb -s 2be02e41 shell am instrument -w -e class me.nagaev.veles.sharing.BluetoothStateReceiverTest <test package>/androidx.test.runner.AndroidJUnitRunner`. Expected: `OK (1 test)`, not an assumption skip; read `dumpsys bluetooth_manager` afterwards and see `enabled: true`. Until Task 7 only compile it: `./gradlew :app:compileDebugAndroidTestKotlin`.
- [ ] **Step 7: Commit** `fix(android): stop exporting the Bluetooth state receiver`.

### Task 2: Erase waiting copies on close (tasks 2.1 to 2.4)

**Files:**
- Create: `M/PendingIngress.kt`, `T/PendingIngressTest.kt`
- Modify: `M/IngressBudget.kt`, `M/SharingGattServer.kt`
- Test: `T/IngressBudgetTest.kt`, `T/SharingGattServerTest.kt`, `T/SharingGattServerTelemetryOffTest.kt`

**Interfaces:**
- Produces: `IngressBudget.MAX_PAYLOAD_BYTES: Int`, and

```kotlin
internal class PendingIngress(private val budget: IngressBudget) {
    class Entry internal constructor(val id: String, val bytes: ByteArray, val tracked: Boolean, val admission: RecordAdmission)
    data class Discarded(val id: String, val size: Int)
    sealed interface Admission {
        data class Accepted(val entry: Entry) : Admission
        data object OverLimit : Admission
        data object Closed : Admission
    }
    fun admit(id: String, value: ByteArray, tracked: Boolean): Admission
    fun take(entry: Entry): Boolean
    fun close(): List<Discarded>
}
```

- [ ] **Step 1: Write `PendingIngressTest`** (plain JUnit) with these tests:
  - `closeErasesEveryWaitingCopyAndFreesItsSlot`: admit `byteArrayOf(1, 2, 3)` for `a` and `b`, close; both `entry.bytes` equal `ByteArray(3)`; the source arrays are unchanged; `take` returns false for both.
  - `closeReportsOnlyTrackedEntries`: one tracked entry for `a` (3 bytes), one untracked for `b`; `close()` returns `listOf(Discarded("a", 3))`.
  - `takenEntryBelongsToTheCaller`: after `take(entry)` returned true, a second `take` returns false, close reports nothing and leaves `entry.bytes` untouched.
  - `admitAfterCloseCopiesNothing`: `admit` returns `Closed`.
  - `overLimitCopiesNothing`: the 17th value of one peer and a value of a ninth peer return `OverLimit`; after one `take` plus `admission.release()` the peer is accepted again.
  - `releaseAfterCloseIsHarmless`: `entry.admission.release()` twice after close throws nothing.
  - `secondCloseIsEmpty`.
- [ ] **Step 2: Extend `IngressBudgetTest`** with `payloadBoundIsExactly64KiB`: `assertEquals(65_536, IngressBudget.MAX_PAYLOAD_BYTES)`, and fill 8 peers with 16 slots each, count 128 successful acquisitions, then see a 17th and a ninth peer refused.
- [ ] **Step 3: Run** both classes. Expected: compilation fails on the missing names.
- [ ] **Step 4: Implement** both by design D1 and D2. Move `BoundedAdmission` into `PendingIngress.kt`. Make the limits `const val` and name the constant in the class comment, with "excluding object overhead".
- [ ] **Step 5: Run** both classes. Expected: PASS.
- [ ] **Step 6: Write the server tests.** In `SharingGattServerTest`, read the private `pending ingress` field by reflection to keep references to the waiting entries, as `SharingGattServerTelemetryOffTest` does today for its map:
  - `closeErasesCopiesThatWaitForTheLooper`: subscribe `a` and `b`, write one frame each without idling, keep the entries' `bytes`, `subject.close()`, assert all zero, idle the looper, assert `records == 0`.
  - `closeWhileProcessingErasesTheValueOnce`: a listener whose `onRecord` calls `subject.close()`; after idling, the record was delivered once, the processed entry's `bytes` are zero and nothing is thrown.
  - `writeAfterCloseIsRefused`: write after close; the registry holds nothing and no record arrives.

  In `SharingGattServerTelemetryOffTest`, replace `disabledTelemetryDoesNoQueuedInboundBookkeeping` with `disabledTelemetryRegistersWaitingCopiesUntracked`: one waiting entry with `tracked == false`, delivered normally after a flush. Keep `disabledTelemetryCloseLeavesNoDroppedEvidenceBehind` unchanged.
- [ ] **Step 7: Run** `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.*"`. Expected: the new tests fail on the missing registry field.
- [ ] **Step 8: Use the registry in `SharingGattServer`** in a field named `pendingIngress`, by design D1. Remove `QueuedInbound`, `inboundLock`, `queuedInbound`, `queuedSeq`, `trackQueuedInbound`, `untrackQueuedInbound` and the nested `BoundedAdmission`. `tracked` is today's `trackReceived` argument. `postMalformed` and `postUnsupported` keep using the budget directly. In `close()`, both build types take the same path.
- [ ] **Step 9: Run** the same command. Expected: PASS, including `closeReportsQueuedInboundWorkAsDroppedInsteadOfSilentlyRemovingIt` and `ingressSaturationIsReportedAtTheDroppedFrameBoundary` unchanged.
- [ ] **Step 10: Commit** `fix(android): erase waiting Bluetooth values when the GATT server closes`.

### Task 3: Late advertising success (tasks 3.1, 3.2)

**Files:**
- Modify: `M/SharingGattServer.kt` (`advertising`, `close`)
- Test: `T/SharingGattServerTest.kt`

**Interfaces:**
- Produces: `private fun stopAdvertisingQuietly()` in `SharingGattServer`.

- [ ] **Step 1: Write the tests**, with the existing `advertisingCallback()` helper:
  - `lateSuccessStopsItsOwnAdvertisement`: close, then `onStartSuccess`, idle; `verify(exactly = 2) { advertiser.stopAdvertising(callback) }` (one from close, one late) and the state list is unchanged.
  - `lateSuccessStopsWhenCloseHadNoAdvertiser`: `bluetoothLeAdvertiser` returns null during close and the advertiser again afterwards; exactly one stop, after the success.
  - `lateSuccessWithoutAdvertiserIsHarmless`: the advertiser is still null; nothing is thrown and no state is published.
  - `lateSuccessLeavesTheNextServerAlone`: start and close a first server, start a second one and capture its callback; the first callback's success never leads to `stopAdvertising(second)`, and the second's success publishes `Advertising`.
  - `lateStopFailureIsIgnored`: `stopAdvertising` throws `SecurityException`, then `IllegalStateException`; nothing escapes the looper.

  Keep `advertisingCallbacksAfterCloseAreIgnored` as it is: it asserts states only.
- [ ] **Step 2: Run** `--tests "me.nagaev.veles.sharing.SharingGattServerTest"`. Expected: the first two fail on the call count.
- [ ] **Step 3: Implement** design D3.
- [ ] **Step 4: Run** `--tests "me.nagaev.veles.sharing.*"`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(android): stop an advertisement that starts after its server closed`.

### Task 4: Permanent guards (tasks 4.1 to 4.3)

**Files:**
- Modify: `android/app/build.gradle.kts`
- Create: `T/TransportBoundaryTest.kt`

- [ ] **Step 1: Add `releasePermissionGuard`** next to `releaseHookGuard`, by design D5: an abstract task class with `@get:InputFile abstract val manifest: RegularFileProperty` and `@get:Input abstract val expectedPermissions: SetProperty<String>`, registered from `androidComponents.onVariants(selector().withBuildType("release"))` with `variant.artifacts.get(SingleArtifact.MERGED_MANIFEST)`. Expected names:

```
android.permission.BIND_NOTIFICATION_LISTENER_SERVICE
android.permission.POST_NOTIFICATIONS
android.permission.BLUETOOTH_CONNECT
android.permission.BLUETOOTH_ADVERTISE
android.permission.FOREGROUND_SERVICE
android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE
android.permission.REQUEST_COMPANION_PROFILE_WATCH
android.permission.RECEIVE_SENSITIVE_NOTIFICATIONS
android.permission.WAKE_LOCK
android.permission.ACCESS_NETWORK_STATE
android.permission.RECEIVE_BOOT_COMPLETED
me.nagaev.veles.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
```

  A comment separates the application's own names from the four that AndroidX libraries merge in. If this branch's manifest differs from the list, find the declaring library in the merger report before changing it, and record that in `apply.md`; a scan, location or internet permission is a finding, not a list entry.
- [ ] **Step 2: Make `releaseHookGuard` depend on it and run** `./gradlew :app:releaseHookGuard`. Expected: `BUILD SUCCESSFUL` and one line from each guard.
- [ ] **Step 3: Prove it fails**, one temporary edit of `android/app/src/main/AndroidManifest.xml` at a time, each with `./gradlew :app:releasePermissionGuard`:
  1. `<uses-permission android:name="android.permission.BLUETOOTH_SCAN" />` → fails, names it;
  2. `<uses-permission-sdk-23 android:name="android.permission.ACCESS_FINE_LOCATION" />` → fails, names it;
  3. `android:exported="true"` on `SharingService` → fails, names `exported`;
  4. `android:foregroundServiceType="connectedDevice"` on `NotificationListener` → fails, names the service.

  Revert each, see `git diff --exit-code android/app/src/main/AndroidManifest.xml` succeed, and record the four messages in `apply.md`.
- [ ] **Step 4: Write `TransportBoundaryTest`** by design D6, with `internal fun boundaryViolations(files: Map<String, String>): List<String>` in the same file; keys are paths relative to the source root. Tests:
  - `productionSourcesRespectTheBoundary`: scans both source roots (`src/…` or `app/src/…`, like `ReleaseGuardStringsTest.firstExisting`), asserts that every transport package contributed at least one file and that the list is empty.
  - `transportUsingOtpCodeIsFound`: samples for `import me.nagaev.veles.otp.handlers.RegexMessageHandler`, for the same name written out in a function body, and for `import me.nagaev.veles.*`.
  - `transportUsingSharedOtpStateIsFound`: `me.nagaev.veles.common.TestResultFlow`.
  - `otpUsingTheTransportIsFound`: `me.nagaev.veles.sharing.SessionHost` in `me/nagaev/veles/otp/NotificationListener.kt`.
  - `allowedReferencesPass`: `me.nagaev.veles.R.string.sharing_title`, `me.nagaev.veles.BuildConfig` and a transport-to-transport import.
- [ ] **Step 5: Register the inputs:** in the `afterEvaluate` block, add `src/main/java` and `src/release/java` with `unitTest.inputs.dir(…)`, relative path sensitivity and one property name each.
- [ ] **Step 6: Run** `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.TransportBoundaryTest"`. Expected: PASS.
- [ ] **Step 7: Commit** `test(android): guard the release permissions and the transport boundary`.

### Task 5: Documentation (task 5.1)

**Files:**
- Modify: `docs/otp-06-transport.md`, `docs/ci.md`; with the archive, `docs.json`
- Create with the archive: `docs/dev/specs/ble-transport-hardening.mdx`

- [ ] **Step 1: Add a section "Follow-up hardening (#120)"** to `docs/otp-06-transport.md`: one table row per item with its resolution, test or evidence, and owner. Change the "Still deferred" line of the OTP-23 section and the earlier paragraph that starts "Deferred non-blocking review notes" so that both point there and no longer describe closed items as open or give 65,792 bytes. Say that the ingress payload bound is 65,536 bytes, that the later protected-delivery task edits the list in `TransportBoundaryTest`, and how to change the release permission list. The physical results come in Task 7.
- [ ] **Step 2: Update the row** `android / release-hook-guard` in `docs/ci.md`: it also runs `:app:releasePermissionGuard`.
- [ ] **Step 3: Run** `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: no `FAIL`. The site page of the new capability needs the archived spec, so it is made with the archive, as the note at the end of `tasks.md` says.
- [ ] **Step 4: Commit** `docs(android): record how the deferred transport items were closed`.

### Task 6: Local checks (task 6.1)

- [ ] **Step 1: Write and compile Task 7, Step 1 first**, so that the checked commit is the one that runs on the phones.
- [ ] **Step 2: Run** from `android/`: `./gradlew spotlessCheck detekt lintDebug testDebugUnitTest :app:releaseHookGuard`. Expected: `BUILD SUCCESSFUL`.
- [ ] **Step 3: Run** from the root: `android/scripts/check-raw-log.sh` and `openspec validate --all`. Expected: both exit 0.

### Task 7: Physical runs (tasks 7.1 to 7.4)

**Files:**
- Create: `android/app/src/androidTest/java/me/nagaev/veles/sharing/SharingLifecyclePhysicalTest.kt`, `docs/evidence/otp06-hardening/`

**Interfaces:**
- Consumes: `TransportMode.instrumentationEcho`, `SharingState.availability`, `SyntheticTransportFixture`.
- Produces: tests `holdRealService`, `holdCentralLink`, `stopWhileStarting` and `scanFindsNoPeripheral`; arguments `lifecycle=true`, `run_id` (`[A-Za-z0-9._-]{1,64}`); files in the app's `filesDir`: `lifecycle-service.json`, `lifecycle-central.json`, `lifecycle-stopstart.json`, `lifecycle-scan.json`, `lifecycle-ready`, `lifecycle-stop`.

- [ ] **Step 1: Write the class** by design D7. Take the scan, connect, MTU, subscribe and exchange steps from `SharingInteropPhysicalTest.cccdBeforeMtuIsRejectedOnRealRadio`, without its negative phase. `holdRealService` sets `TransportMode.instrumentationEcho` before it starts the service and resets it in `finally`. `stopWhileStarting` writes the ready file once the 20 pairs are settled as D7 defines it, waits for the stop file, then does the final start. All four write atomically, keep hashes and never payloads, and end after at most 180 s. Without `lifecycle=true` all are skipped. Commit `test(android): add the opt-in lifecycle fixture for two phones`.
- [ ] **Step 2: Record the found state, before any install.** Load the `homepc` skill and run `homepc ensure` and `homepc devices`. For both phones record Bluetooth on or off, and the fixture app's version and granted permissions, or that it is not installed.
- [ ] **Step 3: Build and install.** Copy the git-ignored `android/config/android_keys/` from the main checkout when the worktree lacks it. Build with `--init-script config/android_keys/fixture-signing.gradle assembleDebug assembleDebugAndroidTest`; for the central phone add a second init script and a manifest, both in the scratch directory, that add `BLUETOOTH_SCAN` (with `neverForLocation`) through `androidComponents.onVariants { it.sources.manifests.addStaticManifestFile(…) }`. Keep the two builds apart. Compare `apksigner verify --print-certs` with the installed package's certificate, then `adb install -r -t -g`. A missing key or a mismatch: stop and ask.
- [ ] **Step 4: Run Task 1, Step 6** on the 6T.
- [ ] **Step 5: P1.** Start `holdRealService` on the 6T and `holdCentralLink` on the 10 Pro. After the exchange: `adb -s 2be02e41 shell cmd bluetooth_manager disable`. Expected: `BluetoothOff` in the service file, no `SharingService` in `dumpsys activity services`, a disconnect in the central file. Enable Bluetooth, start again, see `Advertising` and a new exchange.
- [ ] **Step 6: P3.** Run `stopWhileStarting` on the 6T. When its ready file exists: `dumpsys bluetooth_manager` lists no advertiser of the fixture package, and `scanFindsNoPeripheral` passes on the 10 Pro. Write the stop file. Expected: the final start reaches `Advertising` and the test passes. To show that the scan can see the phone, run it against an `Advertising` service before the case and again after the final start, and see it fail with a result both times.
- [ ] **Step 7: P2.** Start sharing from the Home card. `adb -s 2be02e41 shell pm revoke <package> android.permission.BLUETOOTH_CONNECT`. Expected: Android ends the process; no service and no advertiser remain; the card asks for the permission. Grant it again (through the card if the shell may not) and start.
- [ ] **Step 8: P4.** Start sharing from the Home card, press Home, and end the process with `adb -s 2be02e41 shell run-as <package> kill -9 <pid>`. Expected: a new pid, `SharingService` in the foreground and `Advertising` on the card within 2 minutes. If Android does not restart it, record that and prove the manual Start.
- [ ] **Step 9: Collect the evidence.** After each case, and before the next run overwrites a file, pull the JSON with `adb -s <serial> exec-out run-as <package> cat files/<name>` and save the `dumpsys` and instrumentation output. Build `docs/evidence/otp06-hardening/` as D7 describes it: `manifest.json`, one folder per case and attempt, `SHA256SUMS`. Check that no Bluetooth address, serial or account name is in it. A failure caused by this change is fixed, checked by Task 6 again and rerun; the failed run stays in the folder. If a phone is unreachable, ask the owner as `task-run`'s Park says.
- [ ] **Step 10: Adjudicate.** Start a fresh read-only reviewer with the folder, D7's table and #120's evidence section; it checks the checksums and returns one verdict per case with its limits. Save its text as `adjudication.md`. A case it does not accept is rerun or stays recorded as not passed.
- [ ] **Step 11: Restore** by task 7.4 and run `homepc session end`. Fill the physical rows of `docs/otp-06-transport.md` and commit `docs(android): record the lifecycle runs on two phones`.

### Task 8: Disposition (task 8.1)

- [ ] **Step 1: Write the table** in `apply.md` for the pull request body, with a commit, test or evidence for each closed item. For M3, M4, M6 and interop, link the evidence of #123 that the issue names. For ninth-client refusal under real radio load, stale callbacks on hardware and the repeats under protected load, name #102 (and #101 for ninth-client behaviour).
- [ ] **Step 2: Check the table** against the checklist in #120: every item has exactly one row, and no row claims a run that did not happen.
