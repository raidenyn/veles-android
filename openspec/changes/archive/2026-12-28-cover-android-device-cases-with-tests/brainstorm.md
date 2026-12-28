## Design Summary

Four device cases check only what the Android phone does, and `stop-app` and `pull` check it in part. Two kinds of tests cover that without phones:

1. **Robolectric** (`:app` unit tests): the app's own delivery path, built by its real dependency graph, runs on a simulated phone. One test replays the recorded locked-phone run and compares each answer with the record. Others cover the expiry while the phone sleeps, a code that came before a computer connected, a service that Android starts again and a service that starts without its permission.
2. **Emulator** (new Gradle module `:system-tests`): the tests run in their own APK, turn sharing on in the installed debug app, and then force-stop it, crash it, revoke its Bluetooth permission or lock the screen. They check what Android leaves: the process, the service, the notifications, the held codes.

`coverage.json` names these tests. The mark `android` ("covered by the Android task") disappears from the table and its format. `force-stop`, `process-ended`, `permission-revoked`, `locked-default-policy` and `pull` become automated cases and move to the release set. `stop-app` stays a device case, because only a real radio shows that its link ends.

No product code changes.

## Outcome

Outcome: ready
Authority: issue #266, which the conductor's start instruction names as the design approval. It fixes the two kinds of tests, the table, the scope and the acceptance.

Assumptions:
- Tests inside the app's process cannot check a force-stop, a crash or a revoked permission — each of them ends the process, and the instrumentation of `:app` runs in it.
- A module with the plugin `com.android.test` that instruments itself can do it, and `connectedDebugAndroidTest` runs it — probe on 2026-12-28 (`probes/system-tests/`) with AGP 9.3.0: Gradle installed both APKs and ran the tests; `./gradlew connectedDebugAndroidTest --dry-run` lists `:app` and then `:system-tests`. The module has no release variant (`assembleRelease --dry-run` names none of its tasks). It needs no new artifact: the plugin is part of the Android Gradle plugin, and all libraries are in the version catalog.
- The emulator of CI can share over Bluetooth — probe with the API 33 `google_apis` image (revision 17) and emulator 37.3.10 in a container: Bluetooth is on after the boot, and the sharing service runs in the foreground.
- The emulator behaves as the recorded phone did (`docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/phone-cases.md`) — probe, by hand and by tests that passed in every run (12 s for four of them):
  - crash: new process, sharing comes back by itself, no held code, the app's and the other app's notifications stay;
  - revoked `BLUETOOTH_CONNECT`: the process ends, sharing does not come back, no held code, notifications stay;
  - force-stop: the process ends, sharing stays off until "Start again", no held code, the app's own notifications are gone, the other app's stay;
  - swipe lock: `blocked` with the display off and on the lock screen, `eligible` with the same code after the unlock. The same with a PIN.
- The recorded locked-phone run can be replayed through the real dependency graph — probe `probes/LockedPhoneTest.kt`: the recorded answers `blocked, blocked, event, empty` came back, and a code expired over a simulated deep sleep.
- The tests notice broken product code — probe: with `SystemClock.uptimeMillis()` in `SystemDeliveryClock` the expiry test failed, and with `START_NOT_STICKY` in `SharingService` the crash test failed.

What the probes taught, and the tests must respect:
- An accepted bank notification is removed by Veles. The device cases post only such a notification, so their check "the bank's notification stays" compares two empty lists. The emulator tests post a second notification that Veles does not accept, and assert that it is there before the action.
- After a force-stop Android 13 starts the app's process again for the notification listener. "Stopped" therefore means: no sharing service, no held code, another process id.
- `dumpsys activity services` still lists a service that waits for its restart. Only a record with `isForeground=true` counts as running.
- `am crash` with the app in front shows a system dialog and leaves the process alive until it is answered. The setting `hide_error_dialogs` avoids that.
- The lock screen of the emulator is off by default; `locksettings set-disabled false` gives the swipe lock.
- Compose answers no accessibility search by text; the tree must be walked. A second tap on the switch before the screen changed takes the first one back.
- After a revoked permission Android still tries to start the service once. A grant before that attempt would let sharing come back without a tap. The attempt is over when `dumpsys` has no record of the service.
- With a class filter the unqualified `connectedDebugAndroidTest` fails in the module that does not have the class.
- Android waits 1 s, or 11 s after several restarts, before it starts a crashed service again.

Constraints:
- Unit tests never sleep and never read the wall clock (`.agents/rules/repo-no-time-based-tests.md`). The emulator tests wait for a state with a named bound and contain no sleep.
- New functions score at most 15 (`.agents/rules/repo-cognitive-complexity.md`).
- No instruction file, skill or configuration file names an issue number, a project or a login; tests and the records of a change may (`.agents/rules/repo-project-board.md`).
- No new dependency (`openspec/decision-policy.md`).
- `verify/test/workflow-contracts.test.mjs` fixes the emulator script of CI to `./gradlew connectedDebugAndroidTest`, the four jobs of `check-android.yml` and the path of the uploaded results.
- `android/` must not reference the root build, and the spec lists what it may read outside its folder (`openspec/specs/android-standalone-build/spec.md`). The recorded run is added to that list.
- Every file outside the extension that the table names must select the extension's CI node (`openspec/specs/device-case-coverage/spec.md`).
- Committed evidence is not changed. The repository is public: no serial, host name, account name or personal path. Only made-up codes are posted.
- A change to the contract with real devices needs a run on real devices (`.agents/hooked-rules/repo-real-device-testing.md`). This change touches no product code.

## Approach and alternatives

**Emulator tests in their own Gradle module.** Alternatives: a Python script that drives the emulator over adb after the Gradle run, which would need a second command in the CI step, its own adb handling and its own reports; and the test orchestrator, a new dependency that still runs each test inside the app's process. The module runs with the present CI command, and its tests have names that the table can hold.

**Real dependency graph in Robolectric.** Alternative: build the coordinator by hand with fakes, as `DesktopDeliveryCoordinatorTest` does. That is already covered. The new tests show that the parts are wired together: the real reading of the lock screen, the real clock, the default policy and the pull answer.

**A Bluetooth link in the emulator.** The harness in `spikes/otp-27/` can connect a simulated central to the emulator. It needs Docker, a pinned emulator and Bumble, and stays outside CI. The issue puts Bluetooth out of scope.

## Key Decisions

- A check is covered when the code or the Android behaviour that produces its result runs in the test. The rule of the table stands: what a simulation replaces stays a `device` reason, unless another case is about exactly that. "The session ends and the next one is new" is, on the phone, a process that is gone with its keys, and a new session host. That the radio link ends with the process is what `stop-app` checks, and it stays a device case.
- `kill-open`, `kill-scheduled` and `stop-app` keep their device reason for the phone that comes back, because the phone must advertise again on a real radio. Their rows get the emulator test of the restart.
- The field `android` leaves the format of the table, so no check can be left with a promise.
- Rows of other cases with an Android side get the tests that exist already (design D4).
- Android's own redaction of codes for listeners (Android 15) is not covered: CI runs API 33.

## Work decisions

Design: detailed — what counts as "ended" and which cases become automated could be decided in incompatible ways.
Planning: detailed — the policy has no tasks-only row, and the table needs the names of all tests.
Execution: direct — the parts are small and share the table, the component map and the CI contract.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — both kinds of tests were probed with their hardest cases before the design.
- Reversible: holds — only tests, a test module, a table and documentation change; no requirement is removed or renamed.
- No staged review required: holds — no planned step is an Ask or a Stop.
Re-check: holds
Batched review: 3 rounds, clean

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Batched review: 3 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The issue has no Start section and no task file, so there was no reconcile step. The issue text is the task.
- No run on real devices is planned: no product code and no contract changes. `docs/device-runs.md` was read; no item of its checklist is needed.
- The new Gradle module uses the plugin `com.android.test`, which is part of the Android Gradle plugin that the build already uses. No artifact is added.
- The root alias `./gradlew connectedDebugAndroidTest` keeps running only `:app`. Changing the root build file selects almost every CI node and counts as a release input of two components.
- Finding, not changed here: the device cases compare the bank's notifications before and after, and both lists are empty, because Veles removes an accepted notification. The emulator tests cover the check with a notification that stays.
- The probes stay in `probes/` of this folder as the starting point. They are not reviewed test code, and nothing runs them.
- Moving five cases to the release set means that a task that changes their behaviour no longer runs them on devices, unless it touches the contract with real devices.
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, ruling: the emulator test taps the sharing control once and then waits, because a second tap turned sharing off again. A tap that is lost fails the setup with a named state.
- Apply, whole-branch review: 1 round, 0 critical, 0 high, 5 low. The low findings are deferred:
  - `docs/android.md` still says that `settings.gradle.kts` includes only `:app` and `../rust`; `:system-tests` is missing.
  - `LockedPhoneTest`: the message "the code stays for the next computer" is checked with a second pull of the same session.
  - `SharingPhoneTest` leaves the app's permissions, its listener access and sharing on; it puts back the two global settings.
  - `Phone`: the 60 s bound does not end a shell command that hangs.
  - The count of skipped emulator tests in CI is read from the pull request's run.
- The container has no Git identity. Each commit names the identity of the logged-in account's earlier commits through environment variables; no configuration changed.
- `sh verify/check-android-layout.sh` fails at check 4 (`:rust:installCargoNdk` runs twice), also on the merge base. CI does not run the script. Not changed here.
- Head review: 0 critical, 0 high, 4 low. Fixed: the module list in `docs/android.md`, the message of the second pull in `LockedPhoneTest`, and a note of what the emulator tests leave. Deferred: the 60 s bound does not end a shell command that hangs.

## Questions to the owner

None.

## Open Questions

None.
