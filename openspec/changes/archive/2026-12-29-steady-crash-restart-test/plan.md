Planning: detailed

# Steady crash restart test: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Tick the matching task of `tasks.md` when its steps are done.

**Goal:** `AppEndedTest` no longer fails by chance on the CI emulator, and a failed wait explains itself.

**Architecture:** Only the module `android/system-tests` changes. `Phone` keeps the shell commands, the new class `Screen` gets the accessibility tree, and the new file `RestartConditions.kt` gets the states of Android that decide a restart.

**Tech Stack:** Kotlin, `com.android.test`, `UiAutomation`, an API 33 emulator.

**Spec:** `specs/device-case-coverage/spec.md`, `design.md` and `brainstorm.md` of this change.

## Global Constraints

- No product code, workflow, dependency or test name changes.
- No fixed wait in a test; each wait has a named state and the bound of 60 s.
- Complexity at most 15 for each function; fewer than 15 functions in a class (detekt).
- `probes/prototype.patch` is the tested form of the change to the module. `git apply --check` it first; where it applies, use its parts instead of writing them again, and read each part.

## Review Focus

- "Start again" appears between the two reads → the switch stays as it is (Task 1, step 3).
- The accessibility tree is an old copy → `refresh()` before the state counts (Task 1, step 3).
- A test dies before `@After` → the exemption ends after 120 s (Task 2, step 2).
- The service is no longer sticky → the crash test still fails (Task 3, step 1).
- The emulator was just booted and is short of memory → the module passes (Task 3, step 2).

## Test environment

An API 33 `google_apis` x86_64 emulator that nobody else uses: not the shared emulator of the home PC. `spikes/otp-27/otp27/emulator.py` shows how to run one in a container, with the container image that `python3 spikes/otp-27/harness.py setup` builds. Four of its values differ here: `image.sysdir.1=system-images/android-33/google_apis/x86_64/`, `target=android-33`, `hw.cpu.ncore=2`, `hw.ramSize=2048`. `sdkmanager` gets the image `system-images;android-33;google_apis;x86_64`. The machine that planned this has all of it: `~/.cache/veles-274-probe/boot.sh <worktree>` wipes and boots the emulator and installs the app, `adb.sh` beside it is its adb, and `/work` in the container is the folder `run/`. Keep the image out of `/tmp`, it takes 8 GB. `adbd` must not run as root, because the shell of the tests would be root too and could post no notification. Build with `./gradlew :app:assembleDebug :system-tests:assembleDebug` in `android/`, install both APKs with `adb install -r -t`, and run one test with

```sh
adb shell am instrument -w -e class me.nagaev.veles.system.AppEndedTest#aCrashedAppSharesAgainInANewProcess \
  me.nagaev.veles.system/androidx.test.runner.AndroidJUnitRunner
```

---

### Task 1: The setup turns sharing on (tasks 1.1, 1.2)

**Files:**
- Create: `android/system-tests/src/main/java/me/nagaev/veles/system/Screen.kt`
- Modify: `Phone.kt`, `SharingPhoneTest.kt` in the same folder
- Create: `openspec/changes/steady-crash-restart-test/evidence.md`

**Interfaces:**
- Produces: `internal class Screen(private val ui: UiAutomation)` with `fun shows(text: String): Boolean`, `fun tap(text: String): Boolean`, `fun turnOn(text: String): Boolean`; `val screen: Screen` in `Phone`. `Phone.shows` and `Phone.tap` are gone.

- [ ] **Step 1: Write the probe**, a temporary test class `ProbeTest` in the module. First run `forceStopEndsSharingUntilItIsStartedAgain`, so that the switch is on. The probe force-stops the app, opens the connections screen as `openConnections` does, waits until "Start again" shows, and then does what the setup does when its first read missed it: `phone.shows("Turn on sharing first") && phone.tap("Share with paired devices")`. After it, it waits with `phone.awaitTrue("sharing runs") { phone.sharingRuns() }`, and in a `finally` it logs the output of `run-as me.nagaev.veles.debug cat shared_prefs/sharing.xml`.
- [ ] **Step 2: Run it.** Expected: FAIL with `Not within 60000 ms: sharing runs`, the message of CI, and the logged setting is `false`. Write the output to `evidence.md`.
- [ ] **Step 3: Move the screen code to `Screen` and add `turnOn`.** `turnOn` finds the control that holds the text and takes a tap, calls `refresh()` on it, and taps only when `refresh()` was true and `isChecked` is false. `turnSharingOn` becomes `phone.screen.tap(START_AGAIN) || phone.screen.turnOn(SHARE_SWITCH)`; its comment says why the switch may be on.
- [ ] **Step 4: Run `forceStopEndsSharingUntilItIsStartedAgain` again, because step 2 left the switch off. Let the probe call `phone.screen.turnOn("Share with paired devices")` and run it.** Expected: `turnOn` returns false, and a tap on "Start again" after it makes sharing run. Then turn sharing off by a tap on the switch and wait until it no longer runs, force-stop, open the screen again and call `turnOn` once more: it returns true and sharing runs. Write the output to `evidence.md` and delete `ProbeTest.kt`.
- [ ] **Step 5: Run** `./gradlew :system-tests:detekt spotlessCheck` in `android/` and `python3 -I verify/complexity/cli.py show android/system-tests/src/main/java/me/nagaev/veles/system/*.kt`. Expected: pass, no function listed.
- [ ] **Step 6: Commit** `test(android): tap the share switch only while it is off`.

### Task 2: The restart after a crash (tasks 2.1, 2.2)

**Files:**
- Create: `android/system-tests/src/main/java/me/nagaev/veles/system/RestartConditions.kt`
- Modify: `Phone.kt`, `SharingPhoneTest.kt`, `AppEndedTest.kt` in the same folder

**Interfaces:**
- Consumes: `Phone.shell(command: String): String`, `Phone.app`, `BOUND_MILLIS` (becomes `internal`).
- Produces, all `internal fun Phone.…`:
  - `processRecord(): String` runs `logcat -b events -d | grep -E ' am_[a-z_]+ *: .*<app>' | tail -n 20`
  - `fixMemoryLevel()` runs `cmd activity memory-factor set NORMAL`
  - `exemptFromIdleLimits()` runs `cmd deviceidle tempwhitelist -d <2 * BOUND_MILLIS> <app>`
  - `putBackRestartConditions()` runs `cmd activity memory-factor reset` and `cmd deviceidle tempwhitelist -r <app>`

- [ ] **Step 1: Add `processRecord` and append it to the message of `await`** after `Not within … ms: <state>`, on a new line. Push `probes/hold-restart.sh` to `/data/local/tmp`, start it with `adb shell su 0 timeout 75 sh /data/local/tmp/hold-restart.sh` in the background, and run the crash test beside it. Expected: the script prints `held after <n> waits`; the test FAILS with `sharing runs in a new process`, and the message has a line `am_stop_idle_service` with `SharingService`. Write it to `evidence.md`.
- [ ] **Step 2: Add the other three functions and call them:** `fixMemoryLevel` in `setUpTheApp` before the force-stop, `exemptFromIdleLimits` in the crash test just before `am crash`, `putBackRestartConditions` in `putBack`. The comments say why: Android puts restarts off under memory pressure, and Android 13 may drop the restart of an app that counts as idle. The comment in the crash test also says what the exemption leaves open: that an app without it always comes back, and may start its foreground service from the background.
- [ ] **Step 3: Run the crash test three times, each beside a new `hold-restart.sh`.** Expected: `held after <n> waits` and `OK (1 test)` each time. A run without the line `held` does not count.
- [ ] **Step 4: Run detekt, spotless and the complexity check** as in Task 1. Expected: pass.
- [ ] **Step 5: Commit** `test(android): keep the restart of a crashed app from being dropped`.

### Task 3: Proof and documentation (tasks 3.1 to 3.4)

**Files:**
- Modify: `docs/android.md` (the paragraph "Emulator tests of the ended app"), `evidence.md`

- [ ] **Step 1: Deliberate break.** In `SharingService.onStartCommand` change the last `return START_STICKY` to `START_NOT_STICKY`, build, install and run the crash test. Expected: FAIL with `sharing runs in a new process`. Put it back; `git diff -- android/app` prints nothing. Rebuild and install the app.
- [ ] **Step 2: Cold boots.** Three times: wipe the emulator's data, boot, install both APKs and run the whole module at once. Expected: `OK (4 tests)` each time. For the exemption run the crash test alone and read `cmd deviceidle tempwhitelist` at once, before its 120 s end: it names no uid. As a control set the exemption by hand: the same read names the app's uid; remove it with `-r`. `settings get global hide_error_dialogs` prints `null`. For the memory level run `am kill-all` and then `cmd activity memory-factor show` a few times, without any `set` or `reset` before it: Android's own level leaves `NORMAL` when the cached processes are gone, while a level that a test left fixed stays `NORMAL`. Expected: at least one read is not `NORMAL`. As a control, run `memory-factor set NORMAL` afterwards and repeat: every read is `NORMAL`; then `reset`. When Android's own level does not leave `NORMAL`, write that this was not shown, and claim nothing.
- [ ] **Step 3: Documentation.** Add to the paragraph in `docs/android.md`: the tests fix the memory level, and the crash test exempts the app from Android's idle limits for two minutes, because Android 13 may otherwise put off or drop the restart; so the test does not show that Android always restarts the app. Say too that an exempt app may start a foreground service from the background, so the test does not show that an app without the exemption may. Run `python3 docs/checks/check_site.py --root .` in the root. Expected: pass.
- [ ] **Step 4: Follow-up issue**, before the pull request, by the `task-run` skill's follow-up reference. Title: `Sharing can stay off after a crash on Android 13`. Content: the order of events from `brainstorm.md`, that it was seen on the emulator only, that the app then offers "Start again", and that a fix must respect the limits of Android for starting a foreground service from the background. Write the number to `evidence.md`.
- [ ] **Step 5: Run** `npx vitest run test/device-matrix/coverage.test.ts` in `web-extension/` and `openspec validate steady-crash-restart-test --strict`. Expected: pass.
- [ ] **Step 6: Commit** `docs(android): name the states that the emulator tests fix`.

The change touches no contract with real devices, so no device case runs; the pull request says so. In CI the job `android / instrumented-tests` must show 4 tests of `:system-tests`, none skipped.
