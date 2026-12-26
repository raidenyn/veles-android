Planning: detailed

# End the central's link on Stop: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (Execution is `direct`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every disconnect that the phone starts reaches a central that uses Veles, links of other apps stay untouched, the document says what Disable guarantees, and a test guards the refresh of the sharing card.

**Architecture:** `SharingGattServer` registers its use of a link with `BluetoothGattServer.connect(device, false)` when the central writes the Veles CCCD. The existing `cancelConnection` and `close` calls then work. A central that was turned away earlier is held and cancelled at that same write. No other product code changes.

**Tech Stack:** Kotlin, Robolectric, MockK, Compose instrumented tests, adb.

**Spec:** `specs/ble-transport-hardening/spec.md`, `design.md` and `brainstorm.md` of this change.

## Global Constraints

- Platform calls of the GATT server stay on the main looper.
- No new dependency and no new permission. `BLUETOOTH_SCAN` never enters a file of this repository's manifests.
- Unit tests do not sleep and do not read the wall clock. Physical instrumented tests may wait, as the existing ones do.
- New functions score at most 15 on cognitive complexity; `holdCentralLink` is at 15 and stays as it is.
- Never make a new signing key, uninstall an app or clear its data. Compare certificates before every install.
- Commits: `type(scope): description`, with the attribution line of the session.

## Order and intermediate states

Task 1 is the product change. Task 2 adds the tools for two of the runs. Task 3 is independent of both. Tasks 4 and 5 need a build that
holds Tasks 1 to 3, so commit those first and record that commit in the evidence. A fix after Task 4 or 5 in
`android/app/src/main` makes their evidence outdated: repeat the affected runs. Task 6 writes down what Tasks 4 and 5 showed.

## Review Focus

1. A central of another app must not be cut: Task 1 (never held) and Task 4 (`other-central`).
2. A client refused at the limit must really be disconnected, once, whatever it sends: Task 1 and Task 4 (`refused`).
3. A last record sent just before the phone closes the link must arrive: Task 5 (removal started in Chrome, where the phone answers and closes at once).
4. A central that was dropped, left and came back must be admitted as a new one: Task 1.
5. A permission revoked during setup must not crash the service: Task 1 (`connect` throws `SecurityException`).

---

### Task 1 (tasks.md 1.1): Hold the link of a Veles central

**Files:**
- Modify: `android/app/src/main/java/me/nagaev/veles/sharing/SharingGattServer.kt` (`onDescriptorWriteRequest`, `admitLink`, `remove`, `disconnect`, `close`)
- Test: `android/app/src/test/java/me/nagaev/veles/sharing/SharingGattServerTest.kt`

**Interfaces:** Produces, all private in the class: `held: MutableSet<String>` (main looper only), `dismissed` (`ConcurrentHashMap.newKeySet<String>()`), `holdLink(device: BluetoothDevice)`, `endDismissed(device: BluetoothDevice)`.

- [ ] **Step 1: Write the failing tests.** Take the CCCD write out of the helper `subscribe` into `private fun enableNotifications(device: BluetoothDevice)` (write and `flush()`), and use it in `subscribe`. Then add:

```kotlin
@Test fun aSubscribedLinkIsHeldOnceBeforeItIsReleased() {
    val a = device("a")
    subscribe(a)
    enableNotifications(a)
    subject.close()
    verify(exactly = 1) { platform.connect(a, false) }
    verifyOrder {
        platform.connect(a, false)
        platform.cancelConnection(a)
        platform.close()
    }
}

@Test fun aCentralThatNeverSubscribesIsNeverHeld() {
    val a = device("a")
    connectOnly(a)
    callback.captured.onMtuChanged(a, 185)
    flush()
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
    subject.close()
    verify(exactly = 0) { platform.connect(any(), any()) }
}

@Test fun aNewLinkOfTheSameCentralIsHeldAgain() {
    val a = device("a")
    subscribe(a)
    drop(a)
    subscribe(a)
    verify(exactly = 2) { platform.connect(a, false) }
    subject.close()
}

@Test fun aRefusedCentralIsDisconnectedOnceWhenItSubscribes() {
    eightClients()
    val ninth = device("8")
    connectOnly(ninth)
    callback.captured.onMtuChanged(ninth, 185)
    flush()
    verify(exactly = 0) { platform.connect(ninth, any()) }
    enableNotifications(ninth)
    enableNotifications(ninth)
    verify(exactly = 1) { platform.connect(ninth, false) }
    verifyOrder {
        platform.connect(ninth, false)
        platform.cancelConnection(ninth)
    }
    subject.close()
}

@Test fun aCentralDroppedByTheDeadlineIsDisconnectedWhenItSubscribes() {
    val a = device("a")
    connectOnly(a)
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
    callback.captured.onMtuChanged(a, 185)
    flush()
    enableNotifications(a)
    verifyOrder {
        platform.connect(a, false)
        platform.cancelConnection(a)
    }
    subject.close()
}

@Test fun aDismissedCentralThatLeftIsAdmittedAsANewOne() {
    val a = device("a")
    connectOnly(a)
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(6))
    drop(a)
    connections.clear()
    subscribe(a)
    sendRecord(a)
    assertEquals(1, connections.size)
    assertEquals(1, records)
    verify(exactly = 1) { platform.connect(a, false) }
    subject.close()
}

@Test fun aCentralDroppedWhileItsSubscriptionWaitsIsDisconnected() {
    val a = device("a")
    connectOnly(a)
    callback.captured.onMtuChanged(a, 185)
    flush()
    ShadowSystemClock.advanceBy(Duration.ofSeconds(6)) // The overdue sweep runs before the write below.
    enableNotifications(a)
    verify(exactly = 1) { platform.connect(a, false) }
    verifyOrder {
        platform.connect(a, false)
        platform.cancelConnection(a)
    }
    subject.close()
}

@Test fun aHeldLinkThatWasReleasedIsNotHeldAgain() {
    val a = device("a")
    subscribe(a)
    val descriptor = service.captured.getCharacteristic(SharingGattServer.NOTIFY_UUID).getDescriptor(SharingGattServer.CCCD_UUID)
    callback.captured.onDescriptorWriteRequest(a, 9, descriptor, false, true, 0, BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE)
    flush()
    enableNotifications(a)
    verify(exactly = 1) { platform.connect(a, false) }
    subject.close()
}

@Test fun aRevokedPermissionDuringSetupIsReported() {
    val a = device("a")
    every { platform.connect(a, false) } throws SecurityException()
    subscribe(a)
    assertEquals(SharingAvailability.PermissionRequired, states.last())
    subject.close()
}
```

- [ ] **Step 2: Run** from `android/`: `./gradlew testDebugUnitTest --tests "me.nagaev.veles.sharing.SharingGattServerTest"` (`JAVA_HOME` is a JDK 21). Expected: all new tests but `aCentralThatNeverSubscribesIsNeverHeld` fail, because `connect` is never called.
- [ ] **Step 3: Implement** by design D1 to D4:
  - `holdLink(device)`: when the address is in `admitted` and `held.add` returns true, call `server?.connect(device, false)`. Its KDoc says: the central opened this link, so Android ignores `cancelConnection` and `close` until the server registers its own use; other apps' centrals also reach this server, so nothing may call it before the central used the Veles service.
  - `endDismissed(device)`: `server?.connect(device, false)`, then `server?.cancelConnection(device)`.
  - `onDescriptorWriteRequest`: after the size check, when `dismissed.remove(device.address)` returns true, `post { endDismissed(device) }` and return. Otherwise the `postValue` block starts with the same check: a dismissed address gets `endDismissed(device)` and the block ends with `false`; any other gets `holdLink(device)`. Move the rest of the block into a function when the complexity check asks for it.
  - In `disconnect(id)` read `id in held` before `remove(id)`.
  - `dismissed` changes exactly as the table of D3 says and `held` as the end of D2 says. `remove(id)` clears `held` but never `dismissed`: a refused central's MTU callback runs through `disconnect(id)` and `remove(id)` before it writes the CCCD.
- [ ] **Step 4: Run** the same command, then `python3 -I verify/complexity/cli.py show <the main file>`. Expected: PASS, the older tests of the class too; no function above 15.
- [ ] **Step 5: Commit** `fix(android): end the central's link when sharing stops`.

### Task 2 (tasks.md 1.2): Physical cases for the refused and the other central

**Files:** Modify `android/app/src/androidTest/java/me/nagaev/veles/sharing/SharingLifecyclePhysicalTest.kt`

**Interfaces:**
- Consumes: `SyntheticTransportFixture.occupiedSlots: Int`, `Signal`, `output`, `stamped`, `requireScanner` of that file.
- Produces: the argument `-e occupied N` (0 to 8, default 0) of `holdRealService`, and the tests `refusedCentralIsDisconnected` and `otherCentralStaysConnected`, which write `lifecycle-central.json`.

- [ ] **Step 1: `holdRealService`** sets `SyntheticTransportFixture.occupiedSlots` from the argument before it starts the service, and sets it to 0 in its `finally`.
- [ ] **Step 2: Add the shared part** in the test file: `private fun findPeripheral(events: MutableList<JSONObject>): BluetoothDevice` (the scan of `holdCentralLink`, with the events `scan_started` and `discovered`), and `private inner class CentralLink(events: MutableList<JSONObject>)` with a `BluetoothGattCallback` that adds the events `connection`, `services`, `mtu` and `cccd` with `status` and `extra`, and `fun await(kind: String, millis: Long): Signal?`, which returns null on a timeout or when the link ends first. `holdCentralLink` stays unchanged.
- [ ] **Step 3: Add the two tests.** Both write the file, then assert that the status is `PASS`, and close the client in `finally`.

| Test | Steps | `PASS` when |
| --- | --- | --- |
| `refusedCentralIsDisconnected` | connect, discover services, MTU 517, `setCharacteristicNotification`, write `ENABLE_NOTIFICATION_VALUE` to the CCCD | the disconnect comes within 5 s after the CCCD write |
| `otherCentralStaysConnected` | connect, MTU 517, then nothing for 15 s | no disconnect came in these 15 s |

- [ ] **Step 4: Check** `python3 -I verify/complexity/cli.py show <the file>` (no new function above 15) and `./gradlew assembleDebugAndroidTest spotlessCheck detekt`. Expected: success.
- [ ] **Step 5: Commit** `test(android): add refused and other centrals to the lifecycle runs`.

### Task 3 (tasks.md 2.1): Guard the refresh of the card

**Files:** Create `android/app/src/androidTest/java/me/nagaev/veles/sharing/RecheckEffectTest.kt`

**Interfaces:** Consumes `RecheckEffect(onRecheck: () -> Unit)`.

The app cannot send the protected adapter broadcast. So the test gives the effect a `ContextWrapper` through `LocalContext` that keeps the receiver, filter and flags of `registerReceiver(receiver, filter, flags)` and the receiver of `unregisterReceiver`, and calls neither on the real context.

Every run on a phone in this task, the ones of Step 2 too, comes after Task 4, Steps 1 to 3: agreement on the phones, fixture build, certificate comparison.

- [ ] **Step 1: Write the tests** with `createAndroidComposeRule<ComponentActivity>()` and a counter in `onRecheck`:

| Test | Action | Assertions |
| --- | --- | --- |
| `checksWhenTheScreenComesToTheFront` | show; move the activity to `STARTED`, then `RESUMED` | count 1, then 2 |
| `checksWhenTheAdapterChanges` | show; call `onReceive` of the kept receiver with `Intent(BluetoothAdapter.ACTION_STATE_CHANGED)` on the main thread | count goes from 1 to 2; the filter holds exactly that action; the flags are `Context.RECEIVER_NOT_EXPORTED` |
| `stopsListeningWhenTheScreenLeaves` | show; move the activity to `STARTED` | the unregistered receiver is the registered one |

- [ ] **Step 2: Prove that the tests can fail.** In turn remove `current()` at the top of the effect, the body of `onReceive`, and the `unregisterReceiver` call; run the class each time; note which test fails; restore the file. `git diff` of `RecheckEffect.kt` is empty afterwards.
- [ ] **Step 3: Run on a phone** with `adb -s <serial> shell am instrument -w -e class me.nagaev.veles.sharing.RecheckEffectTest me.nagaev.veles.otp23.test/androidx.test.runner.AndroidJUnitRunner`. Expected: `OK (3 tests)`.
- [ ] **Step 4: Commit** `test(android): cover the recheck of the sharing card`.

### Task 4 (tasks.md 3.1): Two-phone runs

**Files:** Create `docs/evidence/ble-link-release/<short commit>/`

Roles: the peripheral is the OnePlus 6T (`ONEPLUS_A6013`), the central is the OnePlus 10 Pro (`NE2215`); `homepc devices` shows their serials. A serial never goes into a file of this repository.

- [ ] **Step 1: Agree on the phones.** `homepc ensure`, `homepc devices`; ask the other sessions that `ListAgents` shows. Do not stop the emulator and do not run `homepc session end` while another session uses a device. A phone that is missing: Park, as `task-run` says.
- [ ] **Step 2: Build.** Copy the git-ignored `android/config/android_keys/` from the main checkout when it is missing here. Build the peripheral with `./gradlew --init-script config/android_keys/fixture-signing.gradle assembleDebug assembleDebugAndroidTest`. Build the central separately with a second init script in the scratch directory that adds a manifest with `BLUETOOTH_SCAN` (`usesPermissionFlags="neverForLocation"`) through `androidComponents.onVariants(selector().withBuildType('debug')) { it.sources.manifests.addStaticManifestFile(<path>) }`. Copy each pair of APKs away before the next build. `/tmp` on this machine is small: keep build output off it.
- [ ] **Step 3: Install.** Compare `apksigner verify --print-certs` of the new APK with the installed one, then `adb install -r -t -g` for the app and the test APK. A mismatch: stop and ask.
- [ ] **Step 4: Run the cases.** Before each: wake both phones, `wm dismiss-keyguard`, delete `files/lifecycle-ready` and `files/lifecycle-stop` with `run-as`. Class `me.nagaev.veles.sharing.SharingLifecyclePhysicalTest`, arguments `-e lifecycle true -e run_id <id>`. Start the peripheral, wait for its `lifecycle-ready`, start the central. For `stop` and `bluetooth-off` wait for the central's `lifecycle-ready` before the action; the other two cases have none. Log each action with the host's time and the central's `date +%s%3N` read directly before it; measure the 5 s on the central's clock.

| Folder | Peripheral | Central | Action | Expected in `lifecycle-central.json` |
| --- | --- | --- | --- | --- |
| `stop` (twice) | `holdRealService` | `holdCentralLink` | create the peripheral's `lifecycle-stop` | `PASS`, a disconnect within 5 s of the action |
| `bluetooth-off` (twice) | the same | the same | `cmd bluetooth_manager disable`; sample `dumpsys bluetooth_manager` for `state:` until the central ends | `PASS`, a disconnect within 5 s of the action, and a sample `BLE_ON` after it |
| `refused` (twice) | `holdRealService -e occupied 8` | `refusedCentralIsDisconnected` | none | `PASS` |
| `other-central` (twice) | `holdRealService` | `otherCentralStaysConnected` | none | `PASS` |

  Read the status in the JSON; the instrumentation of `holdCentralLink` says `OK` even when the JSON says `FAIL`. When no sample is `BLE_ON`, the radio went off fully and the run proves nothing: check `settings get global ble_scan_always_enabled` (1) and repeat. Android allows five scan starts in 30 s, so leave time between runs. Turn Bluetooth on after each `bluetooth-off`. After every run create the peripheral's `lifecycle-stop` when the action did not, and wait until its instrumentation has ended: `holdRealService` otherwise runs for up to 180 s into the next case.
- [ ] **Step 5: Record the card** on the peripheral, sharing enabled on the Connections screen, Home scrolled to the card, texts read with `uiautomator dump`: running; Bluetooth off; Bluetooth on with Home in front all the time; `BLUETOOTH_CONNECT` revoked and the app opened; granted, Home button, app opened. Expected: "On. Paired devices nearby can connect."; "Turned on, but not running." with "Bluetooth is off."; the stopped line; "Turned on, but not running." with "The Nearby devices permission is missing."; the stopped line. Save to `card.txt`.
- [ ] **Step 6: Write the evidence:** the JSON files, instrumentation outputs, `actions.log`, adapter samples, `card.txt`, a `manifest.json` (commit, APK hashes, certificate, phone models and builds, found and restored settings, what is not covered) and `SHA256SUMS`. Search the folder for Bluetooth addresses, serials, accounts and device names; none may remain. A failed run stays in the folder with its reason.
- [ ] **Step 7: Commit** `docs(android): add the evidence of the link release`.

### Task 5 (tasks.md 3.2): A computer as the central

**Files:** Create `docs/evidence/ble-link-release/<short commit>/desktop.md`

- [ ] **Step 1: Set up** one computer by `docs/otp-12-gate-b-runbook.md`, "Prerequisites and conventions" and "Common commands": Windows (`homepc`) first, the Mac (`homepc --host mac`) when Windows is not available, there with the signed test app of `.agents/rules/native-bridge-test-app-tcc.md`. A dedicated Chrome profile, `web-extension/dist` of the development channel, the native host of this commit. The phone is the OnePlus 6T with the APK of Task 4. Neither computer reachable: Park.
- [ ] **Step 2: Pair**, then run and note time and text on both sides:

| Action | Expected |
| --- | --- |
| Connect from Chrome | the phone shows the device as connected |
| Turn sharing off on the phone | within 5 s and without a click the phone's row in Chrome leaves "Connected"; it may read "Reconnecting…", "Searching…" or "Not connected"; record the text |
| Turn sharing on, connect from Chrome | connected again without a new pairing |
| Remove the phone in Chrome while connected | Chrome reports the removal without its warning that the phone "may still list this computer"; the phone no longer lists the computer |
| Pair and connect again, then remove the computer on the phone | the phone shows "Pairing removed on both devices."; Chrome no longer lists the phone |

  A page that does not reconnect by itself after sharing restarts is known (#241) and no failure here. The removal in Chrome is the check of the last record: the phone sends `removal_response` and closes the link at once. When Chrome warns there, that record was lost, which is a defect of this change. In the removal on the phone the computer sends the last record, so that row only shows that nothing else broke.
- [ ] **Step 3: Write `desktop.md`** with versions, times and texts; no pairing code, installation id or key. Update `SHA256SUMS`.
- [ ] **Step 4: Restore.** Remove the test pairing, turn sharing off, install the build without `BLUETOOTH_SCAN` on the central phone, delete the `lifecycle-*` files, check that Bluetooth is on and `ble_scan_always_enabled` is as found. Close the test Chrome profile. End the `homepc` sessions only when no other session uses them.
- [ ] **Step 5: Commit** `docs(android): add the desktop check of the link release`.

### Task 6 (tasks.md 3.3): The transport document

**Files:** Modify `docs/otp-06-transport.md`

- [ ] **Step 1: Replace** in "Scope and operation" the sentences from "For each link that means closing" to "stays on (#208)." with these facts: the server registers its use of a link when the central turns on notifications, since Android otherwise ignores its disconnect. Disable therefore ends the radio link of every central that finished setup, also when Bluetooth goes off and its scan-only mode stays on. What can stay: a link whose central never turned on notifications, because the phone cannot tell it from a client of another app, and a link that another app on the phone registered too. No Veles service or data path remains on such a link. A link that another app uses without registering ends together with Veles.
- [ ] **Step 2: In the table of "Follow-up hardening (#120)"**, the row "Lifecycle and radio cases": replace "the central's link surviving: #208" by "the central's link: ended, see [Link release](#link-release-208)". The row keeps its owner #102.
- [ ] **Step 3: Add `## Link release (#208)`** at the end: cause in two sentences with the AOSP function names `GATT_Disconnect` and `gatt_update_app_use_link_flag`; the fix, and why the hold waits for the CCCD; a table of the runs of Tasks 4 and 5 with their real results and a link to the evidence; what is not shown (other phone models, a real second app that serves a central, the computer that was not used, a link shared with another app). The card's text was fixed by #211 and is only recorded here.
- [ ] **Step 4: Check** that every link resolves, then run `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: PASS.
- [ ] **Step 5: Commit** `docs(android): state what turning sharing off guarantees`.
