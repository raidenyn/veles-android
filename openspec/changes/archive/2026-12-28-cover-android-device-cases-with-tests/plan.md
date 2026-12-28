Planning: detailed

# Android device cases: implementation plan

**Goal:** Every Android check of the device cases has a test in CI, or a stated reason why only a real phone shows it.

**Architecture:** Robolectric tests run the app's own delivery path and sharing service on a simulated phone; one replays a recorded run. A test-only Gradle module drives the installed debug app on the emulator from outside its process. The table beside the device cases names all tests.

**Tech Stack:** Kotlin, JUnit 4, Robolectric, Android Gradle plugin (`com.android.test`), UiAutomation, Vitest. No new dependency.

**Spec:** `specs/device-case-coverage/spec.md`, `specs/android-standalone-build/spec.md` and `design.md` (D1 to D7) in this folder. Read them first. `probes/` has code that ran; it needs names, comments and a split. Execution is decided in `brainstorm.md` under "Work decisions".

## Global constraints

- `A` is `android`, `U` is `android/app/src/test/java/me/nagaev/veles`, `S` is `android/system-tests`, `T` is `web-extension/test/device-matrix`, `P` is `probes` in this folder.
- Gradle runs from `A` with the JDK of `.java-version`; prefix a command with `JAVA_HOME=<that JDK>` when the shell has another one.
- Unit tests never sleep and never read the wall clock. Emulator tests wait for a named state with a bound and have no sleep.
- A new function scores at most 15: `python3 -I verify/complexity/cli.py show <files>`.
- No product code changes, except the breaks of Task 6, which are put back. If a test shows a fault of the product, do not adjust the test: file an issue, give the row `fault`, and list it in the pull request.
- No edit in `docs/evidence/`, `.agents/harness/` or `openspec/schemas/superspec/`. Only made-up codes. No issue number in a configuration file or an instruction file.
- Use an emulator of your own with API 33 `google_apis` x86_64, never a phone or an emulator that other work uses. A plain debug build is enough: a self-instrumenting test APK needs no common signature with the app, so the fixture keys are not needed.
- Commit after each task as `type(scope): description`; read `.agents/hooked-rules/repo-commit-types.md` first. Before each commit with Kotlin files: `./gradlew spotlessCheck detekt` from `A`.

## Order and intermediate states

Tasks 1 and 2 stand alone. Task 3 builds on 2. Task 4 needs the test names of 1 to 3. Task 5 describes the result. Until Task 4 the table still has the mark `android`, which its check allows, so every state passes CI.

## Review focus

1. A state that was there before the action: the test must see held code, running service and both notifications first (Task 2, `sharesAndHoldsACode`).
2. Tests that skip themselves on the CI emulator: the evidence has the counts (Task 6).
3. Sharing that comes back by itself where the test says that it needs a tap: `startsOnlyWithATap` (Task 2, step 3).
4. A setting that stays changed after a failed test: restored in `@After` from the value read before (Task 2, step 4).
5. A replay that compares nothing: the recorded run has four pulls, and the test asserts that number (Task 1).
6. A row that names a test which does not show the check (Task 4).

---

## Task 1: Simulated phone (tasks 1.1, 1.2)

**Files:** create `U/delivery/LockedPhoneTest.kt`; modify `U/sharing/SharingServiceTest.kt`, `A/build.gradle.kts`, `A/app/build.gradle.kts`.

- [ ] **Step 1: The record as an input.** In `A/build.gradle.kts` beside the fixtures, and adjust the comment that lists the paths outside `android/`:

```kotlin
extra["lockedPhoneRun"] = repositoryRootFile("docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/locked/run.json")
```

In `A/app/build.gradle.kts`, read it beside `protocolV1Dir` and add in the `afterEvaluate` block of `testDebugUnitTest`:

```kotlin
// LockedPhoneTest replays this record.
unitTest.inputs.file(lockedPhoneRun).withPropertyName("lockedPhoneRun").withPathSensitivity(PathSensitivity.NONE)
unitTest.systemProperty("veles.lockedPhoneRun", lockedPhoneRun.absolutePath)
```

- [ ] **Step 2: `LockedPhoneTest`** from `P/LockedPhoneTest.kt`, with `System.getProperty("veles.lockedPhoneRun")` in place of the relative path. Class comment: what is real (dependency graph, buffer, policy, clock), what is simulated, and the row `P.locked-default-policy` of the record. Split the replay into functions that read the states and the pulls, so that no function is long. Add `assertEquals(4, pulls.size)` to the replay. The names, which the table uses:
  - `the recorded locked phone gives the recorded answers`
  - `a code expires while the phone sleeps`
  - `codes that came before the computer are in its first pull`

- [ ] **Step 3: `SharingServiceTest`**: apply `P/SharingServiceTest.patch`. The names: `aServiceStartedAgainHasANewSessionHost`, `aServiceStartedAgainWithoutThePermissionDoesNotShare`.

- [ ] **Step 4: Run** `./gradlew testDebugUnitTest --tests '*LockedPhoneTest' --tests '*SharingServiceTest'`. Expected: 3 and 34 tests, no failure. These tests describe present behaviour, so they pass at once; Task 6 shows that they can fail.

- [ ] **Step 5: Commit** `test(android): replay the recorded locked phone and restart the sharing service`.

## Task 2: Module and ended app (tasks 2.1, 2.2)

**Files:** create `S/build.gradle.kts`, `S/src/main/java/me/nagaev/veles/system/{Phone.kt,SharingPhoneTest.kt,AppEndedTest.kt}`; modify `A/settings.gradle.kts`, `A/build.gradle.kts`, `A/gradle/libs.versions.toml`.

**Interfaces, used by Task 3:**

```kotlin
internal class Phone(instrumentation: Instrumentation, val app: String) {
    fun shell(command: String): String               // through `sh`, so quotes work
    fun <T : Any> await(state: String, read: () -> T?): T   // 60 s; AssertionError names the state
    fun awaitTrue(state: String, read: () -> Boolean)
    fun pid(): String?
    fun sharingRuns(): Boolean                       // the service record has isForeground=true
    fun hasSharingService(): Boolean                 // any record, also one that waits for its restart
    fun delivery(): String                           // the answer of DELIVERY_STATUS
    fun ownNotifications(): Set<String>              // id and tag, without the sharing notification and the group of Android
    fun hasStatement(tag: String): Boolean           // the notification of the other app
    fun postCode(tag: String, code: String)
    fun postStatement(tag: String)
    fun shows(text: String): Boolean
    fun tap(text: String): Boolean
}

abstract class SharingPhoneTest {                    // @RunWith(AndroidJUnit4::class)
    internal val phone: Phone
    protected lateinit var process: String           // the process that shares
    @Before fun sharesAndHoldsACode()
    @After fun putBack()
    protected fun statementStays(): Boolean          // tag: the name of the test, from a TestName rule
    protected fun startsOnlyWithATap()               // see step 3
    protected fun holdsANewCode()                    // asserts buffered=0, posts a code, awaits buffered=1
}
```

- [ ] **Step 1: The module.** `P/system-tests/build.gradle.kts` and `P/system-tests/gradle.patch`, plus:

```kotlin
// Both modules use the one emulator and install the same app.
tasks.matching { it.name == "connectedDebugAndroidTest" }.configureEach { mustRunAfter(":app:connectedDebugAndroidTest") }
```

Check with `./gradlew connectedDebugAndroidTest --dry-run`: `:app:connectedDebugAndroidTest` comes before `:system-tests:connectedDebugAndroidTest`. Check with `./gradlew assembleRelease --dry-run`: no task of `:system-tests` that builds an APK.

- [ ] **Step 2: `Phone`** from `P/system-tests/Phone.kt` with the interface above and a bound of 60 s. Keep these four points of the probe, each with a comment: commands go through `sh`; a service that waits for its restart is listed too, so `isForeground=true` is needed; Compose answers no search by text, so the tree is walked; after a tap wait until the screen is idle.

- [ ] **Step 3: `SharingPhoneTest`.** `@Before`, in this order: `assumeTrue` that `Build.HARDWARE` is `ranchu` or `goldfish`; read `settings get global hide_error_dialogs` and `locksettings get-disabled` and keep both; set `hide_error_dialogs` to 1; the setup of `P/system-tests/ProbeTest.kt` (force-stop, grants, listener, display on, channel of the other app); turn sharing on through the screen (tap "Start again" when it shows, else "Share with paired devices" while "Turn on sharing first" shows, until sharing runs); await one held code while posting it; post the statement; await `ownNotifications().size == 1` (the app posts its notification on its own, after the code is held) and await `statementStays()`; keep the process id. The app id is `InstrumentationRegistry.getArguments().getString("app", "me.nagaev.veles.debug")`.

`startsOnlyWithATap()` is `startAgainByTap()` of the probe, in this order: await that the service has no record (`hasSharingService()` is false), open Connections, await that "Start again" shows, assert that sharing does not run, tap and assert that the tap was taken, await that sharing runs, assert `buffered=0`.

- [ ] **Step 4: `putBack`.** Put back both settings (`settings delete global hide_error_dialogs` when the old value was `null`), wake the display, dismiss the lock screen, grant `BLUETOOTH_CONNECT`. The notifications of the other app stay; the shell has no command to cancel them, and the tags keep the tests apart. It does nothing when `@Before` was skipped.

- [ ] **Step 5: `AppEndedTest`.** Class comment: the rows of the record in D3. Tests:

```kotlin
@Test fun forceStopEndsSharingUntilItIsStartedAgain() {
    phone.shell("am force-stop ${phone.app}")

    phone.awaitTrue("the old process is gone") { phone.pid() != process }
    phone.awaitTrue("the app's own notifications are gone") { phone.ownNotifications().isEmpty() }
    assertTrue(statementStays())
    startsOnlyWithATap()
    holdsANewCode()
}

@Test fun aCrashedAppSharesAgainInANewProcess() {
    val own = phone.ownNotifications()

    phone.shell("am crash ${phone.app}")

    phone.awaitTrue("sharing runs in a new process") { phone.pid().let { it != null && it != process } && phone.sharingRuns() }
    assertEquals(own, phone.ownNotifications())
    assertTrue(statementStays())
    holdsANewCode()
}

@Test fun aRevokedPermissionEndsSharingUntilItIsGranted() {
    val own = phone.ownNotifications()

    phone.shell("pm revoke ${phone.app} android.permission.BLUETOOTH_CONNECT")

    phone.awaitTrue("the old process is gone") { phone.pid() != process }
    // Android tries to start the service once more; without the permission it ends itself.
    phone.awaitTrue("the restart is over") { !phone.hasSharingService() }
    assertEquals(own, phone.ownNotifications())
    assertTrue(statementStays())
    phone.shell("pm grant ${phone.app} android.permission.BLUETOOTH_CONNECT")
    startsOnlyWithATap()
    holdsANewCode()
}
```

The listener may need a moment after a new process, so `holdsANewCode` posts inside its wait, as the setup does.

- [ ] **Step 6: Run** `./gradlew :system-tests:connectedDebugAndroidTest`. Expected: 3 tests, none skipped, no failure.

- [ ] **Step 7: Commit** `test(android): check on the emulator what a stopped app leaves`.

## Task 3: Lock screen and CI (tasks 2.3, 2.4)

**Files:** create `S/src/main/java/me/nagaev/veles/system/LockedScreenTest.kt`; modify `.github/workflows/check-android.yml`, `verify/test/workflow-contracts.test.mjs`.

- [ ] **Step 1: `LockedScreenTest`** extends `SharingPhoneTest`, one test:

```kotlin
@Test fun aCodeWaitsBehindTheLockScreen() {
    phone.shell("locksettings set-disabled false; input keyevent KEYCODE_SLEEP")
    awaitDelivery("blocked policy=unlocked_only interactive=false unlocked=false buffered=1")

    phone.shell("input keyevent KEYCODE_WAKEUP")
    awaitDelivery("blocked policy=unlocked_only interactive=true unlocked=false buffered=1")

    phone.shell("wm dismiss-keyguard")
    awaitDelivery("eligible policy=unlocked_only interactive=true unlocked=true buffered=1")
}
```

`awaitDelivery(state)` awaits that `phone.delivery()` contains the text.

- [ ] **Step 2: Run** the module three times in a row with `--rerun` for its connected task. Expected: 4 tests each time, none skipped. Then compare `settings get global hide_error_dialogs` and `locksettings get-disabled` with the values before the first run.

- [ ] **Step 3: Contract test first.** In `assertAndroidCheckLayout` require both result folders of `instrumented-test-results`, and add a mutation without the line of `system-tests`. Run `node --test verify/test/workflow-contracts.test.mjs`; it fails.

- [ ] **Step 4: Workflow.** `path:` becomes a block with `android/app/build/outputs/androidTest-results/` and `android/system-tests/build/outputs/androidTest-results/`. The existing pattern `path: android/app/build/outputs/…` in the test and in its mutations changes with it. The test passes.

- [ ] **Step 5: Commit** `test(android): check the lock screen on the emulator`.

## Task 4: Table and component map (tasks 3.1, 3.2)

**Files:** modify `T/coverage.ts`, `T/coverage.test.ts`, `T/coverage.json`, `T/README.md`, `docs/device-runs.md`, `.github/components.json`, `scripts/tests/test_components.py`.

- [ ] **Step 1: Failing test.** In `coverage.test.ts` the empty row now gives `by-test: "works" has no test or device`, and a new line of the table of problems is a row `{ check: 'links end', device: 'd', android: 'x' }` (cast as in the line "an unknown field") with the problem `by-device: unknown field android`. Run `npx vitest run test/device-matrix/coverage.test.ts` in `web-extension`; both fail.

- [ ] **Step 2: Format.** Remove `android` from `Row`, `FIELDS`, `automated` and `rowProblems`. Both lines pass; the check of the repository now fails and names each row with the mark.

- [ ] **Step 3: Rows** by the table in D4, tests in its order after those that a row has. Files: `android/system-tests/src/main/java/me/nagaev/veles/system/{AppEndedTest,LockedScreenTest}.kt`, `U/delivery/{LockedPhoneTest,DeliveryRecordsTest}.kt`, `U/sharing/{SharingServiceTest,MultiPeerIsolationTest}.kt`, `android/app/src/androidTest/java/me/nagaev/veles/connections/ConnectionsPairingRemovalTest.kt`, `android/app/src/androidTest/java/me/nagaev/veles/pairing/PairingInstrumentedTest.kt`, `web-extension/test/delivery/connector-pull.test.ts`. Open each named test and make sure that it shows the check.

- [ ] **Step 4: List.** Add `force-stop`, `locked-default-policy`, `permission-revoked`, `process-ended` and `pull` to the list in `docs/device-runs.md` in alphabetical order. The README of `T` loses the sentence about `android`. The test passes.

- [ ] **Step 5: Component map, test first.** In `test_components.py`:

```python
def test_every_file_of_the_device_case_table_selects_the_extension(self):
    table = json.loads((ROOT / "web-extension/test/device-matrix/coverage.json").read_text())
    files = {test["file"] for rows in table.values() for row in rows for test in row.get("tests", [])}
    self.assertTrue(any(name.startswith("android/system-tests/") for name in files))
    for name in sorted(files):
        with self.subTest(name):
            self.assertIn("web-extension", owner_nodes(name, CMAP))
```

Use the names that the file has for the root and the JSON module. Add a second test: `locked/run.json` selects `android`, and `coverage.json` selects `tooling`. Both fail; add the `ci-paths` of D6; both pass, and so does `python3 scripts/components.py check`.

- [ ] **Step 6: Commit** `test: name the Android tests in the table of device cases`.

## Task 5: Documentation (task 3.3)

**Files:** modify `docs/android.md`, `docs/ci.md`, `android/AGENTS.md`.

- [ ] **Step 1: `docs/android.md`, "Testing Approach":** the module, what it is for, why it is not part of `:app`, that it runs on emulators only and changes the lock screen and the app's permissions there, the command `./gradlew :system-tests:connectedDebugAndroidTest` from `android/`, the argument `-Pandroid.testInstrumentationRunnerArguments.app=<id>` for a build with another id, and that the root alias runs only `:app`. The replay of a recorded run in one sentence.
- [ ] **Step 2: `docs/ci.md`:** the row of `android / instrumented-tests` names both modules; the paragraph about `ci-paths` names the record and the Android test folders.
- [ ] **Step 3: `android/AGENTS.md`:** the first paragraph names `:system-tests`, the command with a class filter becomes `./gradlew :app:connectedDebugAndroidTest -P…class=…`, and the command list gets the line of the new module. `docs/android.md` says that a class filter needs the task of its module. Keep it within the size limit that the docs check enforces.
- [ ] **Step 4: Run** `python3 docs/checks/check_site.py` and `node .agents/harness/verify-gate/cli.mjs run turn-end`. Commit `docs(android): describe the emulator tests of the ended app`.

## Task 6: Proof and close (tasks 4.1, 4.2)

**Files:** create `evidence.md` in this folder.

- [ ] **Step 1: Break for Robolectric:** `SystemClock.uptimeMillis()` in `SystemDeliveryClock`. Expected: "a code expires while the phone sleeps" fails. Put it back.
- [ ] **Step 2: Break for the emulator:** `START_NOT_STICKY` at the end of `SharingService.onStartCommand`. Expected: `aCrashedAppSharesAgainInANewProcess` fails with "sharing runs in a new process". Put it back; `git diff --stat -- android/app/src/main` prints nothing.
- [ ] **Step 3: Record** in `evidence.md`: break, test, message; the versions of emulator and image; the counts of all runs. No personal path, host name or serial.
- [ ] **Step 4: Full run**, the independent commands at the same time where the computer allows it: from `A` `./gradlew testDebugUnitTest lintDebug spotlessCheck detekt` and `./gradlew connectedDebugAndroidTest`; in `web-extension` `npm test`, `npm run lint` and the type and format checks of its `package.json`; `python3 -m unittest discover -s scripts/tests`; `node --test verify/test/workflow-contracts.test.mjs`; `sh verify/check-android-layout.sh`; `python3 -I verify/complexity/cli.py check`; `python3 docs/checks/check_site.py`; `openspec validate cover-android-device-cases-with-tests --strict`; `node .agents/harness/verify-gate/cli.mjs run turn-end`. When a command name differs from the repository's documentation, the documentation counts.
- [ ] **Step 5:** After the draft pull request ran, read the uploaded `instrumented-test-results`: 4 tests of `:system-tests`, 0 skipped. Add the numbers to the pull request. State there: no real-device run, because no product code and no contract changed; the finding about the empty notification lists of the device cases; the module and its plugin without a new artifact; the five cases that moved.
- [ ] **Step 6: Commit** `docs(openspec): record the evidence of the Android device cases`.
