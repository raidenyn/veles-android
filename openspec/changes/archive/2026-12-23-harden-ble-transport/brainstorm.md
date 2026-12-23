## Design Summary

Issue #120 keeps the review findings that OTP-06 deferred. M3, M4, M6 and native-central interop were resolved by #123, which is merged. This change closes what is left in the Android app and its build, and gives the radio matrix an explicit disposition.

| Item | Resolution in this change |
|---|---|
| M1 receiver export | Register the Bluetooth state receiver with `RECEIVER_NOT_EXPORTED`; prove Bluetooth-off teardown on a phone |
| M2 ingress cleanup | One registry owns every copied callback value that waits for the main looper; closing the server erases the copies and frees the budget. Tests pin 8 × 16 × 512 = 65,536 bytes |
| M5 late advertising success | `onStartSuccess` after close stops that server's own advertisement and publishes nothing |
| M7 release permissions | A Gradle guard compares the merged release manifest with an exact permission list and runs inside the existing release guard job |
| M8 dependency boundary | A unit test holds an exact allowlist of references between the transport packages and the rest of the app, in both directions |
| Lifecycle/radio matrix | Run on the two home phones: Bluetooth off while connected, permission loss, stop while starting, process restoration. Ninth-client refusal under real radio load and every repeat under protected load stay with #102, which already lists them |

## Outcome

Outcome: ready

Authority: issue #120, an RFC follow-up (OTP-06, OTP-20) that the conductor's start instruction names as the design approval. It settles the scope and allows an item to move to a separate task when that task is linked and gate ownership is kept. The issue has no Start section, so there was no reconcile step to run beyond comparing each item with today's code.

Assumptions:

- A non-exported receiver gets `BluetoothAdapter.ACTION_STATE_CHANGED`. Android delivers to a non-exported receiver only from the system uid, root or the app itself, and some Bluetooth broadcasts come from the separate Bluetooth uid. Checked on 2026-12-23 on the OnePlus 6T (Android 15): Bluetooth was switched off and on, and `dumpsys activity broadcasts` shows `act=android.bluetooth.adapter.action.STATE_CHANGED` with `caller=android 1308:system/1000 uid=1000`. Bluetooth was on again afterwards. API 33 was not measured; task 1.3 adds an instrumented test that the API 33 CI emulator runs where it has a Bluetooth adapter.
- M2 is still open. `SharingGattServer.close()` calls `handler.removeCallbacksAndMessages(null)`, and `post` skips its block when `closed` is set, so the `finally` that zeroes the copy never runs in either case. Read in `SharingGattServer.kt`.
- M5 is still open. `onStartSuccess` goes through `post`, which drops it after close. `close()` stops advertising, but it skips that when the adapter returns no advertiser or throws `SecurityException`.
- The transport packages (`sharing`, `session`, `pairing`, `trust`, `crypto`) refer to the rest of the app only through `R`, `BuildConfig`, `common.ui.TestTags` and `permissions.PermissionsActivity`; the only reference in the other direction is `PermissionsScreen` to `sharing.SharingCard`. Found by a source scan of `src/main` and `src/release` on 2026-12-23.
- The merged release manifest requests 12 permissions, none of them scan, location or internet. Read from a release build of 2026-11-20 in another worktree; task 4.1 reads it again from this branch.
- Two phones are reachable: OnePlus 6T and OnePlus 10 Pro, both Android 15. A SCAN permission for the central role came from an external fixture manifest in OTP-23, never from the repository.

Constraints:

- Behaviour changes need a real device run (`.agents/hooked-rules/repo-real-device-testing.md`).
- Unit tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Reuse the fixture signing key; compare certificates before `adb install -r`; never uninstall, clear data or regenerate a key (`android/AGENTS.md`, `.agents/rules/repo-signing-keys.md`).
- No new dependency (`openspec/decision-policy.md`).
- Conventional Commits, and `verify-gate run task-end` before a push (`.agents/hooked-rules/`).
- Android MTU, fragmentation and queue limits stay as the frozen protocol has them (`protocol/docs/veles-v1.md`).

## Approach and alternatives

The approach changes the existing classes in place and extends the two guard patterns the repository already has: a Gradle release guard (`releaseHookGuard`) and a unit test that reads sources (`ReleaseGuardStringsTest`).

- **M7, APK or merged manifest.** Reading the APK needs `aapt2` and a parser for its output. The merged manifest that AGP publishes as `SingleArtifact.MERGED_MANIFEST` is plain XML and is the input packaged into the APK. Chosen: the merged manifest.
- **M8, architecture-test library or source scan.** A library is a new dependency and would need the owner. The source scan is enough because the whole boundary is a list of names. Chosen: the scan.

## Key Decisions

- M7 compares the complete permission list, not only the Bluetooth and foreground-service names. A deny list would miss a permission nobody thought of, and the app promises no internet permission. A library update that adds a permission then needs a deliberate edit of the list.
- M8 covers both directions, because the later OTP delivery could be wired from the OTP side as well as from the transport side. The allowlist is the named place that the reviewed integration has to edit.
- The registry replaces the debug-only `queuedInbound` bookkeeping, so there is one record of waiting copies in every build. Diagnostics stay opt-in: an entry only produces telemetry when it was tracked on arrival.
- The registry copies the value under its own lock. A callback that races with close is then either registered and erased by close, or refused without a copy.
- Physical runs use the fixture application id, and the SCAN permission for the central phone comes from a manifest outside the repository.

## Work decisions

Design: detailed — the ownership and locking of waiting copies during close can be implemented in incompatible ways.
Planning: detailed — `openspec/decision-policy.md` has no opt-in row for tasks-only planning.
Execution: direct — the main code tasks edit the same class and its test, so their write scopes overlap.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the items are independent, and the one assumption that could change an approach (M1) was tested.
- Reversible: holds — no removed or renamed requirement, no data or install migration.
- No staged review required: holds — no planned work meets an Ask or Stop row; both phones are reachable, and the owner asked for no staged review.
Re-check: holds
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`, by the criteria.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Physical evidence is committed under `docs/evidence/otp06-hardening/` in the format #120 asks for: raw captures, checksums and a separate adjudication.
- The issue has no Start section; its checklist was reconciled with the code instead.
- M7 checks the full release permission list, which is stricter than the issue asks.
- M8 is recast. Since the issue was written the transport carries protected sessions, so "synthetic-only" now means that no production OTP code or data is connected to it. The guard holds that boundary.
- Ninth-client refusal under real radio load and all repeats under protected load are not run here. They need nine centrals or the protected delivery that does not exist yet. #102 already lists them and stays open; #101 lists ninth-client behaviour too.
- Apply found that the advertisement outlived Bluetooth off (a phone run; `master` has it too). Fixed here as part of M1: design D8, two spec scenarios, task 3.3.
- The whole-branch review ran before the last two-phone runs, not after all ticks, so that the runs are on the final code.
- Whole-branch review: rounds 1 to 4; round 1 had 1 high, round 3 1 critical and 1 high (both in the records), all fixed; round 4 clean apart from one citation, fixed.
- The D7 expectation that the central sees the disconnect is recorded as not met with scan-only mode on, not changed; follow-up #208 (filed during apply).
- Merging `master` (#207) crossed the new boundary twice. The OTP handler's use of `TrustEncoding.hex` is replaced by the same formatting in place, since no list entry may name an OTP handler; `VelesApplication` using `SharingState` is added to the list (it passes only the sharing-enabled flag).
- Head review low finding, not fixed: a `STATE_OFF` broadcast still queued after a completed Stop can set the card to `BluetoothOff` instead of `Disabled`; text only, seen by reading the code, and `master`'s receiver could do the same.
- The two-phone runs predate the merge of #207; `SharingService`, `SharingGattServer` and `PendingIngress` are unchanged since.

## Open Questions

None.
