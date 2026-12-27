## Design Summary

OTP-20 closes the hardening phase: every bound is enforced, hostile input changes nothing, keys go away in time, the local notification always wins, nothing sensitive leaks, and one matrix holds the Gate C evidence that the release owner accepts or rejects.

Most of this exists already from OTP-06 to OTP-19 and their follow-ups. Three read-only audits (phone, extension, host with Rust and tools) compared the code at `d688846` with the task. This change closes the gaps they found, adds the missing campaigns and records, runs the physical cases and asks for the acceptance.

## Outcome

Outcome: ready
Authority: section `OTP-20` of the accepted RFC `docs/rfcs/2026-08-21-otp-external-devices.md` with issue #102, which `openspec/decision-policy.md` trusts for the scope they settle; the owner's answers of 2026-12-27 below for devices, disruption, rerun scope and dropped cases.

Assumptions:
- A phone here can be locked and unlocked by adb — `dumpsys window policy` on the NE2215 (Android 15) gives `showing=true secure=false`, `CredentialType: NONE`; `AndroidPhoneStateSource` counts `isKeyguardLocked` as locked. The OnePlus 6T has its lock screen disabled and cannot be used for this case.
- A bank notification can be made at a chosen minute on the real path — `cmd notification post` was picked up as a bank message in the runs of #127 (its `retrospective.md`); the listener does not filter by source app.
- The phone's session engine can be erased from another thread — `PhoneSessionEngine.teardownInternal` is idempotent under its own `finality` lock, and a suspended operation checks the state again inside that lock.
- Only the step that runs at the moment of a link loss goes on; records still waiting are erased unread — `SessionHost.onDisconnected` ends the generation first, and `inboundLocked` checks that. The running step may be deleting a trust record or writing a pending one, so it is never cancelled. The keys are erased behind it, or without it before 1 s is over.
- Seeded campaigns need no new dependency — `native-bridge/host/fuzz` already has a seeded driver; 20,000 runs per target take 0.1 s, 0.9 s and 13 s on this computer. The JNI library is loaded by `testDebugUnitTest` (`rustHostJni`), the WASM package by Vitest.
- The host always answers a request within 30 s of receiving it — `REQUEST_TIMEOUT` in `native-bridge/host/src/core.rs` and `OTP2-BRD-020`. The page starts its own 30 s earlier, so a valid late answer can close the port today.
- The recorded evaluator hashes of the strict background check differ from today's files — checked by the audit; so a plain equality test cannot be the guard.
- The home devices are reachable — `homepc devices` lists both phones; the Mac answers.

Constraints:
- No contract change: `protocol/docs/veles-v1.md` and `protocol/v1/` keep their logic (`openspec/decision-policy.md`).
- No new dependency (`openspec/decision-policy.md`).
- Unit tests never sleep and never read the wall clock (`.agents/rules/repo-no-time-based-tests.md`). A campaign is bounded by a count, never by time.
- New functions score at most 15 (`.agents/rules/repo-cognitive-complexity.md`). `SessionHost.cancelPairings` is at 15, `NativeConnectorPort.handleMessage` and `Pairing.exchange` at 13.
- Every test file of the extension is listed in `web-extension/package.json` `scripts.test`.
- No signing key changes; the macOS test app keeps its identity and grant (`.agents/rules/repo-signing-keys.md`, `.agents/rules/native-bridge-test-app-tcc.md`).
- Behaviour changes run on real devices and in a real Chrome, end to end (`.agents/hooked-rules/repo-real-device-testing.md`).
- An instruction, skill or configuration file names no issue number, RFC path or board (`.agents/rules/repo-project-board.md`). Evidence, tests and change records may.
- A new capability needs `docs/dev/specs/<capability>.mdx` and its entry in `docs.json` (`docs/documentation-site.md`).
- No stored file holds a code, key, installation id, raw handle, address, label, account name or serial number.
- The phones are shared with other threads: agree who holds a device first, and never stop the emulator or the session for others.

## Approach and alternatives

Close real gaps with small changes in the existing places, prove the bounds with seeded campaigns inside the normal test runs, and collect old and new evidence in one validated matrix.

- **Coverage-guided fuzzing** (cargo-fuzz, Jazzer, fast-check) was considered. It needs new dependencies and a nightly toolchain. The seeded campaigns run on every pull request and repeat exactly; the matrix says that they are not coverage guided.
- **One pull request per component** was considered. The gate needs one commit under test and one acceptance, and a conductor run has one pull request.

## Key Decisions

- Keys: 1 s after a link loss the session and pairing keys are gone on both endpoints even when a step still hangs. That step may finish its trust change, and a removal that both sides confirmed is still reported as that.
- Local notification: a failing settings read or clipboard never stops it, and the bank's notification is removed only when Veles can show its own.
- Page timer: the page waits 5 s longer than the bridge. A late error is still tolerated once; every other late answer stays a violation, because then the bridge broke its own bound.
- Backup: the typed test text, the raw-log setting and the sharing switch are not backed up or transferred. Bank patterns and app settings still are.
- Limits: each component names its limits once, uses these names where it enforces, and one test per component compares them with `limits.json` and names the limits it does not own.
- Owner, 2026-12-27, phone lock: "Swipe lock only".
- Owner, 2026-12-27, disruption: "All, but no reboot (Recommended)".
- Owner, 2026-12-27, rerun scope: "New cases plus regression (Recommended)".
- Owner, 2026-12-27, dropped cases: "Yes, they hold (Recommended)".

## Work decisions

Design: detailed — the erasure bound, the matrix invariants and what each physical case proves could be decided in incompatible ways.
Planning: detailed — the policy has no tasks-only row, and the tasks share interfaces and a frozen commit.
Execution: direct — groups 1, 4 and 5 change the same files of the phone and of the extension, and the runs share devices and one frozen commit.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the material assumptions were tested before this design.
- Reversible: holds — no stored form changes and no requirement is removed.
- No staged review required: fails — the plan ends in the owner's Gate C acceptance, which the policy marks Ask.

## Decided without you

- Review mode: per-artifact, by the criteria.
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The issue has no Start section and no task file, so there was no reconcile step. The RFC section and the issue's lists are the task. The issues it depends on (#101, #120, #127, #257, #259) are closed.
- #232 is fixed here for good: its first case is fixed already, the rest is the page timer above.
- Found while planning: in some places the phone and the extension keep an incomplete trust record after a wrong activation proof, a record type that pairing does not allow or an error record, against the protocol's state table. Fixed here, since it is malformed traffic; the contract does not change (design D6a). The user pairs again in these cases.
- Left as it is: the phone does not start sharing by itself when Bluetooth returns or after a restart of the phone. The RFC calls restoration best effort, and `docs/otp-19-multi-peer.md` tells the user what to do.
- Left as it is: the bridge does not wipe every copy of an encrypted record. It never holds a key or a readable code.
- The strict proof of the bridge's last output byte and pipe closure stays with #125, by the owner's decision of 2026-12-26 in `docs/evidence/otp07-follow-up/ledger.md` (rows 3.3). The matrix links it as an exception. Captures that #125 can use are named in its rows.
- Left as it is: open notification bugs #60, #61 and #66 to #68. They are not about external devices and have their own issues.
- Gate B's matrix still reads `NOT RUN`. The acceptance request for Gate C says so.
- The macOS runs without an adapter and with the service held by another program stay an exception, by the owner's decision of 2026-12-26 in the same ledger (row 2.1).
- Reviewed: proposal, 2 rounds, clean
- Reviewed: design, 4 rounds, clean
- Reviewed: specs, 4 rounds, clean
- Reviewed: tasks, 3 rounds, clean
- Reviewed: plan, 3 rounds, clean
- Reviewer: claude-opus-5-6 for apply reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Tasks ticked with a part that comes later: the five spec pages of task 8.5 are written when the change is archived.
- Whole-branch review: two defects and two regressions of their first fix are fixed; deferred minors are listed in the pull request.
- Two rulings on Gate C rows during the runs: `P.stop-during-start` is a pass although the Bluetooth service dump kept an entry under "Ongoing advertising" (two searches found no advertising); `P.key-loss` is a pass with the limit that the already open session delivered one more code.
- A rebuilt extension of the same source has another file hash than the one of the runs; the cause is not established.
- After the review fixes, one phone ran sharing start and stop and a pairing window cancel on the new build; no more was run, by the owner's decision.
- Design D1 does not mention that a removal still being answered keeps its keys until the reply; left as a verify warning.
- Reviewer: claude-opus-5-6 for head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Head review, low findings: the matrix now says that the case `port closed with a request open` was not repeated at the frozen commit (rows `W.port-closed`, `M.port-closed`), and four taken-over rows name their covering rows better. Statuses and the decision are unchanged. Two outdated source comments are left, so that the product code stays the one the evidence names.

## Questions to the owner

### 2026-12-27: Lock of the test phone

Question: which lock may the 20-minute run use on the NE2215: a temporary PIN (recommended), the swipe lock that it has, or a lock by the owner's hand?

Answer: "Swipe lock only"

### 2026-12-27: Disruption of the devices

Question: Bluetooth toggles on all devices, ended Chrome and host processes of the test profiles, a removed and replaced test host, a revoked phone permission and deleted pairing data of the debug apps: all without a reboot (recommended), all with phone reboots, or no data loss?

Answer: "All, but no reboot (Recommended)"

### 2026-12-27: How much is run again

Question: new cases plus one regression pass on each computer (recommended), the whole matrix again, or only new cases?

Answer: "New cases plus regression (Recommended)"

### 2026-12-27: Cases dropped for #127

Question: do the drops of macOS permission denial, Windows without an adapter and the macOS ambiguous address hold for Gate C?

Answer: "Yes, they hold (Recommended)"

### 2026-12-27: Six rows that the adjudication did not pass

Question: Gate C has 47 PASS, 0 FAIL and 6 rows NOT RUN: `P.ninth-client` (a debug counter filled the slots),
`P.log` (only the locked run and the last 19 minutes were captured), `W.connect-to-absent-phone` (the error came before
the 20 s limit), `W.browser-storage` and `M.browser-storage` (`storage.session` holds codes by design) and
`W.no-expired-code-after-restart` (no stored record). Narrow the first five claims to what was observed and rerun the
sixth, then accept; or ask again after that; or reject Gate C. The question also listed the limits of the passed rows:
the open session that delivered one more code after the key loss, the macOS phone that did not come back by itself in
two of three tries, the old trace files left out of the app data scan, and what no run shows.

Answer: "Fix rows, then accept (Recommended)": narrow the five claims, rerun the Windows check, and record ACCEPTED
when it passes; when it does not, ask again.

The rerun passed (`docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/rerun.md`). The second adjudication
found the narrowed `P.ninth-client` wording still wrong, because all eight slots were freed, not one; the claim now says
"connects after the slots are free".

### 2026-12-27: Product code changed after the Gate C acceptance

Question: the whole-branch review found two defects in the Android app (no erasure limit when a session is ended on
purpose; an unexpected Bluetooth error could end the process), and their first fix caused two more. All are fixed
test-first, so the app differs from the frozen commit of the runs. Freeze again and rerun the rows whose code changed,
rerun everything, or keep the acceptance on the old commit with the difference stated?

Answer: "Keep the old evidence": no rerun; accept on the old build, with the changed files named in the matrix notes and
the pull request (`docs/evidence/gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/after-the-runs.md`).

## Open Questions

None.
