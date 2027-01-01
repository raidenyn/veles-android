## Design Summary

Gate D needs an independent review, fixes, evidence and an owner decision. This change does everything that needs no signed
candidate, because only the owner can build one, from `master`, after the merge:

1. It keeps the first review round (code at 63d39d6b) in the repository, with one entry for each finding and what happened to it.
2. It fixes the accepted findings, each with an automated test, and has the fixes reviewed again by the same reviewers.
3. It adds a Gate D matrix with a validator, whose decision stays `OPEN`, and fills the rows that can be shown now: pairing
   benchmark, independent rebuild, permissions, CSP, network, SBOM, licences and API compatibility.
4. It writes the Chrome Web Store texts from the code.
5. It maps each Gate B case to newer evidence, as the owner decided, and shows open gates before a publication is approved.
6. It files the follow-up issues for the signed candidate and for real certificates.

### Findings of round 1

The reviewers numbered their findings per part; these are the names used from here on. All were checked against the code.

| Id | Severity | What is wrong | Outcome |
|---|---|---|---|
| PROTO-01 | low | A 257th phone makes the trust store fail instead of refusing the pairing | fix |
| PROTO-02 | low | Copies of the pairing code and of `Ke` stay in memory in both wrappers | fix |
| PROTO-03 | low | An expired pairing window erases its code only at the next access | fix |
| CRYPTO-01 | low | Restarting sharing gives 5 new guesses inside the same 300 s | fix |
| CRYPTO-02 | low | Record type and length are visible over the air | owner: documented limit |
| HOST-01 | medium | `disconnected` is sent before the native link is released | reject: the connection handle is released, not the native link. This agrees with `native-link-release` and a test, and the connector waits for the link itself. The contract text gets clearer |
| HOST-02 | medium | Windows: each rejected notification queues one more failure command without a bound | fix |
| HOST-03 | medium | macOS: many discoveries can push a connect result out of the shared 16-slot queue | fix |
| HOST-04 | low | macOS: the ledger of links keeps every phone id until the host ends | fix |
| HOST-05 | low | A late error answer skips the checks of the port | fix |
| INST-01 | high | The maintenance engine can come from files that changed after the signature check | fix |
| INST-02 | high | Both "independent" builds come from one job, and the gate trusts its report | fix |
| INST-03 | medium | Windows: repair and uninstall miss a lone manifest or a lone registry value | fix |
| INST-04 | medium | Windows: the uninstaller starts the installed engine without checking it | reject: the uninstaller and the engine lie in one folder that the same user can write, so whoever replaces the engine can replace the check. INST-01 differs: there a check by the trusted, signed installer runs, and its result is bypassed |
| INST-05 | medium | macOS: a linked folder above the registration folder is followed | fix |
| INST-06 | medium | Publishing does not look at Gate D | owner: warn before the approval |
| INST-07 | medium | The drafted installers are not compared with the hashes that the signing gate checked | fix |
| INST-08 | medium | The Cargo build script check skips every normal registry crate | fix |
| INST-09 | medium | A production package accepts the extension id of another channel | fix |
| INST-10 | low | macOS has no cleanup helper outside the installation | reject: macOS can delete a running program's file, and what is left is reported as `cleanup_pending`, never as success |
| INST-11 | low | The npm check looks at one install hook per package | fix |
| INST-12 | low | The remote code check does not read the extension's `package.json` and build workflow | fix |
| PRIV-01 | high | The release workflow packages the development extension | fix |
| PRIV-02 | medium | The Test screen saves the pasted bank message in plain preferences | fix |
| PRIV-03 | medium | Any app can post a text that looks like a bank message | owner: not an issue |
| PRIV-04 | medium | The Veles notification is less private on the lock screen than the bank's one | fix |
| PRIV-05 | medium | An automatic copy that waits can still run after its code expired or its phone was removed | fix |
| PRIV-06 | medium | Codes stay in session storage when the connector page closes | reject: `otp-chrome-history` requires it ("the closing, reloading, freezing or discarding of the page MUST NOT clear events that are still live"); the older RFC text gets a note |
| PRIV-07 | low | The production page has a clipboard test | fix: development only |
| PRIV-08 | low | An empty script runs on all HTTPS pages | fix: removed |
| PRIV-09 | low | Unused widget libraries add three permissions | fix: removed; #23 can add them again |

## Outcome

Outcome: ready
Authority: the task definition (RFC section OTP-21 and the issue) and the owner's answers below, all of 2026-12-29.
Assumptions:
- No production build of the extension exists today: the build refuses the placeholder for the production channel, and the only other production build is a test identity that is never shipped. The change adds a way to choose the channel without an id.
- `production` and `development` name the same id in `native-bridge/installer/config/extension-ids.json`, on purpose. INST-09 therefore checks the alias, not the resolved id.
- Gate B is open: `docs/gate-b/matrix.json` has 38 rows, all `NOT RUN`, although its issue is closed. `otp-protected-pull` forbids publishing a production extension before Gate B is accepted.
- Release 2026.11.10 is public and "Latest", and its extension ZIP 0.1.0 is a development build: its release manifest was read, and the workflow that built it has no production setting.
- Findings are real: each was read in the code at 63d39d6b; CRYPTO-01, PRIV-01, PRIV-05 and PROTO-01 were also shown by a reviewer's run.
- A release extension can be a production build while the Web Store id is open: the extension uses only the channel of the identity (`define` in `web-extension/vite.config.ts`), never the id.
- Cargo archives hold what INST-08 needs: all 520 crates locked by the four `Cargo.lock` files that `verify/check-cargo-build-scripts.mjs` reads are in the local cache; 113 have a build script, two of them not named `build.rs`; 3 of them hold a URL outside comments (`web_atoms`, `markup5ever`, `rustversion`).
- Both phones, the PC and the Mac can be used until the merge: the owner's answer below.
- The release build of the installer inputs needs no secret, so a pull request can build it twice on hosted computers: `build-native-*.yml` with `build-kind: release`.
Constraints: `AGENTS.md` and the node files; `.agents/rules/`; `openspec/decision-policy.md`; the wire contract does not change; signing keys stay untouched; no version, tag or release is made here; docs checks use only the standard library.

## Approach and alternatives

Review first, plan second: the findings decide the fixes. The review ran before this plan.

- **Gate D evidence:** the matrix form of Gate C, with its validator code shared, not copied. A new form was not considered: the owner knows this one.
- **Second build (INST-02):** a second producer job on its own computer, and the gate compares both trees itself. Comparing two reports was rejected: it is the finding.
- **Guess limit (CRYPTO-01):** one admission object for the process, and the charge times saved with the boot count, so that a new process keeps them. Only documenting the restart was rejected: it would weaken OTP2-CRY-008.
- **Lock screen (PRIV-04):** Veles takes over a stricter visibility of the source. Making every Veles notification secret, as the reviewer proposed, was rejected: users who let their lock screen show content would lose the code there.

## Key Decisions

The owner's decisions are under "Questions to the owner", with date and words. Others:

- The reports are stored as they were given, without local paths. GPT-6.3 Astra's partial reports are not stored as reviews; the review record says that it declined.
- The re-review uses the same models: GPT-6.2 Sol for the four parts, Claude Opus 5.6 for the cryptographic part and for what Sol declines.
- #267 and #268 were fixed on `master` (PR #276 and PR #277) before this plan, so neither needs the owner's exception.
- The Gate B cases become rows of the Gate D matrix, with their own decision there. `docs/gate-b/matrix.json` accepts only full `PASS` runs and stays untouched as the record of what was not run.
- `master` moved from 63d39d6b to 73ea3878 after round 1. The re-review covers everything that changed since 63d39d6b, not only the fixes.
- #232 looks fixed by the change that closed the bridge timeouts; the pull request names it, and the owner closes it. #233 (stale document) is fixed here.

## Work decisions

Design: detailed — two implementers could choose incompatible forms for the matrix, the second build and the copy cancellation.
Planning: detailed — the policy has no tasks-only row.
Execution: delegated — groups 2, 3 and 5 with 6 do not depend on each other, can run at the same time, and each needs the context of another stack (TypeScript, Kotlin, Rust).

| Deliverable | Inputs | Write scope | Check |
|---|---|---|---|
| Extension: tasks 2.1 to 2.7 and the browser half of 4.1 | `plan.md` groups 2 and 4, `design.md`, the extension specs, the record format of Task 1.5 | `web-extension/` | `npm test`, `npm run test:browser`, `npm run package:release` |
| Android: tasks 3.1 to 3.6 and the phone half of 4.1 | `plan.md` groups 3 and 4, `design.md`, the Android specs, the record format of Task 1.5 | `android/` | `:app:testDebugUnitTest`, lint, format, detekt, compile of the connected tests |
| Host and installer engine: tasks 5.1 to 5.3 and 6.1 to 6.4 | `plan.md` groups 5 and 6, `design.md`, the host and installer specs | `native-bridge/` without `installer/scripts/release_gate.py`, `test_release_gate.py` and `test_build_contract.py` | `cargo test` of both crates, the Python suites of the installer |
| The rest: groups 1, 7, 8 and 9, Task 2.8 | all | everything else | the check of each task, then the verify gate `task-end` as the combined check |

The main session does group 1 first and is the integrator. It alone writes the shared files: `verify/` with `verify/complexity/baseline.tsv`, `.github/workflows/`, `docs/`, `docs.json`, `scripts/`, `config/`. A worker reports an edit that its task needs outside its scope, and the main session makes it, for example the contract test of 2.2, the vendored patch test of 5.2 and the dependency lists of 3.6. A worker does not commit; the main session commits each task with the subject from the plan.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: fails — a wrong design of the matrix or of the second build would invalidate later tasks.
- Reversible: holds — no removed requirement and no migration that cannot be undone.
- No staged review required: fails — device runs and an owner approval in GitHub are Ask rows for the planned work.

## Decided without you

- Review mode: per-artifact (criteria).
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- A new pull request label builds the unsigned release inputs twice and compares them. Without it the comparison could run only in the owner's release.
- Four findings are rejected with a reason: HOST-01, INST-04, INST-10, PRIV-06. The re-review must agree, else they are fixed.
- The answer about early versions is read as covering the Android app too, because a combined release always contains it.
- Reviewed: proposal, 3 rounds, clean
- Reviewed: design, 3 rounds, clean
- Reviewed: specs, 2 rounds, clean
- Reviewed: tasks, 2 rounds, clean
- Reviewed: plan, 2 rounds, clean
- INST-02 costs two more hosted builds in each installer release.
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply: one worker per group also for group 1, and each worker commits its own paths per task, not the main session. A task review covers one group.
- The second and later review rounds of GPT-6.2 Sol ran through OpenCode, because the Codex provider was disabled.
- The benchmark was not repeated after the review fixes: no code on the measured path changed.
- Verify found the review rows outdated under D12 after the D13 checks; rounds 8 to 12 closed that.
- The history browser test and the clipboard step of the host browser test fail on the development container; CI runs both.
- Head review, round 1: one low finding (the device-run record and the pull request still said that CI runs no Windows test with the fixture trust), fixed.

## Open Questions

None.

## Questions to the owner

### 2026-12-29: how to split Gate D

The signed candidate can be built only by the owner from master, after this pull request. Options: prepare here and accept the
candidate in a follow-up; sign from this branch; use today's master as the candidate.
Answer: "Prepare, then candidate (Recommended)". This pull request reviews, fixes, benchmarks, compares rebuilds, tests API
compatibility, writes the Web Store texts and a matrix whose decision stays OPEN, and closes the issue. A follow-up issue
that blocks #104 covers the release dispatch held at the draft, the signed installer runs, the re-review and the decision.

### 2026-12-29: who reviews

Answers: "Independent AI models (Recommended)", recorded in the matrix as the owner's exception (an independent agent review, not a
professional external audit), and for the models "Astra 6.3 Medium".

### 2026-12-29: signing identity

Answer: "Self-signed, as exception (Recommended)". Notarization, stapling, Gatekeeper and public trust are recorded as not met. A
follow-up issue tracks real certificates before general distribution.

### 2026-12-29: Chrome Web Store ID

Answer: "Keep the placeholder for now". Starting the installed bridge, the exact-origin check and the update matrix cannot run
on a signed candidate, and Gate D stays open until the ID is set.

### 2026-12-29: benchmark devices

Answer: "The devices we have (Recommended)". Minimum: OnePlus 6T (Snapdragon 845). Median: NE2215 (Snapdragon 8 Gen 1). Browsers: Chrome on
the owner's PC and MacBook. The report says that slower phones were not measured.

### 2026-12-29: known defects #267 and #268

Answer: "Accept as known limits". Gate D records both as the owner's exceptions, and the user documentation in #104 names them.

### 2026-12-29: devices in this task

Answer: "Use all, wait if blocked (Recommended)". Both phones, the PC and the Mac, whenever no other task holds them, until this task is
merged. The owner keeps the Mac awake and unlocked and answers system prompts when asked. A run that cannot happen is asked
about and waited for. The standing answers of `docs/device-runs.md` apply to the rest.

### 2026-12-29: replacement for a reviewer that declined

GPT-6.3 Astra declined parts 1 (protocol and cryptography) and 2 (native host) as adversarial vulnerability discovery and read no
code. Options: Kimi K3.1 Pro, Gemini Hydrogen, Claude Opus 5.6, or conformance only by Astra. Answer: "Try Sol 692", read as GPT-6.2 Sol,
the closest model available here; the owner was told so. Part 3 (installers) by Astra accepted no surface and called itself a
partial compliance review, so its "0 findings" is no review result, and Sol reviews that part too.

### 2026-12-29: cryptographic analysis that Sol declined

GPT-6.2 Sol reviewed the protocol code but declined the analysis of the SPAKE2 profile, the password transform, the reconnect and
record protection and the guessing limits. Options: Kimi K3.1 Pro, Gemini Hydrogen, Claude Opus 5.6, or record it as not reviewed.
Answer: "Claude Opus 5.6", for what Sol declines in every part. The question said that Claude models are co-authors of much of
this code; the matrix states it too.

### 2026-12-29: another app can post a text that looks like a bank message

The review calls it a medium finding (PRIV-03); the open feature #25 would limit each bank to chosen source apps. Options: leave it to #25
and record an exception; build #25 here; keep #25 separate but wait for it. Answer: "It's not an issue". The finding is closed by the
owner; #25 stays a normal feature request.

### 2026-12-29: publishing while Gate D is open

The review calls it a medium finding (INST-06) that the publish workflow does not look at the Gate D decision. Options: show the decision and the
open rows before the approval; block publication until the matrix is accepted for exactly these files. Answer: "Warn before
approval (Recommended)".

### 2026-12-29: record type and length are visible over the air

Finding CRYPTO-02 (low). Options: document it as a limit; pad the length later; hide length and type later. Answer: "Document as a
limit (Recommended)".

### 2026-12-29: Gate B was never decided

The issue of Gate B is closed with all 38 cases `NOT RUN`. Options: map the cases to later evidence and run the rest on the signed candidate; run all 38
again; accept now. Answer: "Reuse later evidence (Recommended)". This change maps the cases; what has no evidence is run in the
follow-up issue, where the owner decides Gate B and Gate D together.

### 2026-12-29: early versions while Gate B is open

`otp-protected-pull` forbids publishing a production extension before Gate B is accepted. Options: allow early versions with a warning; keep the rule and refuse in
the publish job. Answer: "Yes, with a warning (Recommended)". The spec changes: the approval page shows Gate B and Gate D as open, and the
release notes say that it is not the stable release.

Reading of the last answer: a combined release always holds the app too, so it also replaces the condition of the RFC entries for OTP-14 and
OTP-15 that the app is not used or published before Gate B.

### 2026-12-30: a leftover process stops the macOS debug installer

The installer on the Mac ended with "could not confirm that it is idle": one `chrome-native-host` helper of another app, started by the
owner's own Chrome, runs from a program file that an app update removed. The installer run of 2026-12-25 met the same fault with the base
code. Options: end that one process; the owner quits Chrome; record the macOS install, repair and uninstall as not run. Answer: "End only
that helper (Recommended)".

### 2026-12-30: the approval of the comparison run

Draft pull request #282: the run that builds the installer inputs twice waited for the approval of `native-installer-debug`; it signs nothing
and uses no secret. Options: approve; do not approve, and the comparison stays not run. Answer: "Approved it".

### 2026-12-30: the Windows compiler moved on

The comparison run of #282 failed on Windows before the build: the runner image `windows-2025-vs2026` 20261213.340 has MSVC 14.52, and
`native-bridge/installer/config/tools.lock.json` pins 14.51. This branch did not cause it; an installer release from `master` would stop the same
way. Options: update the three MSVC values here and add the label again; leave the lock, record the Windows comparison as not run and file a
follow-up. Answer: "Update the lock here (Recommended)".

### 2026-12-30: the approval of the second comparison run

The run with the updated tool lock waited for the same approval. Answer: "Approved it".

### 2026-12-30: the rest of PRIV-05 (pull request #282)

A computer clock that is set backwards while the request of an automatic copy is under way lets an expired code be copied,
by at most the time that message was under way. Five review rounds are done and round 5 reports the finding as open. How
should it be closed: accept it with one more privacy check of the last fix, accept it without one, or redesign the copy so
that the worker asks the page again before it writes?

Owner's answer (2026-12-30): "Accept, one more check (Recommended)" — record it as a known limit in the owner's words and
run one extra privacy review, the sixth.

### 2026-12-30: the pre-dispatch part of the known limit (PRIV-13)

The accepted limit also holds any pause of the page between reading the time left and sending the request. Accept the wider
limit too?

Owner's answer (2026-12-30): "Accept it (Recommended)".

### 2026-12-30: the expiry wording (PROTO-07)

The spec did not name the accepted limit. The sentence is added; no review round is left to check it. Record the finding as
covered by the acceptance, or run one more protocol check?

Owner's answer (2026-12-30): "One more check".

### 2026-12-31: five matrix rows without a proof

`D.network` (host and installer unchecked), `D.sbom` and `D.licences` (no list and no licence check for the Android app's
Gradle dependencies), `D.abi` (nothing checks the release libraries) and `D.store-texts` (only the permission list is
tested) cannot be proven with the checks that exist. File a follow-up issue, or build the checks in this pull request?

Owner's answer (2026-12-31): "Build the checks here".

### 2027-01-01: CodeQL alerts block PR #282

PR #282 has every required check green, but the code scanning rule appears to block it: CodeQL reports `.github/workflows/build-web-extension.yml:57` and `verify/verify-sboms.mjs:27` as new, and both are open on master. Dismiss them, or fix them in this pull request?

Answer (owner): fix both here. The web extension build now checks out the event commit and fails unless it is the requested one, and the purl escaping replaces every `@`.
