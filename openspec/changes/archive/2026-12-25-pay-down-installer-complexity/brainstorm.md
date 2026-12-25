## Design Summary

Thirty-four Rust functions of the installer engine score above the cognitive complexity limit of 15: 26 in the shipped
code, eight in tests. Split each into functions of the same file, with no behaviour change, and remove their entries from
`verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/218, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-native-host-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `fadadf0`. The highest score is 15, `cli.py update` removes all 34 entries and adds none, and `cli.py check --full` passes after each of the four patches.
- The split keeps behaviour on Linux: all 244 tests of the crate pass before and after it.
- It keeps behaviour on Windows and macOS: the prototype passes every test of the crate on the PC (Windows, 243 tests, 11 of them in `native_windows`) and on the Mac (macOS 26.5, 251 tests, 6 of them in `native_macos`). The base commit passes the same 243 on the PC. No installer was built or run there yet; Task 6 of `plan.md` does that.
- Old and new code agree on random input. One program linked both versions and compared 200 000 runs of the cleanup helper (completion bytes and call order), 500 000 cleanup requests, 500 000 signature inventories and 1 000 000 lookups in PE resource trees. Accepted and refused input both occurred in each.
- The code passes clippy with `-D warnings` for Linux, `x86_64-pc-windows-msvc` and `aarch64-apple-darwin`.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Shipped installer code changes, so it runs on real machines and through Chrome, which starts the installed host (`.agents/hooked-rules/repo-real-device-testing.md`, issue).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- The acceptance matrix stays as it is; a debug build is no acceptance evidence (`native-bridge/installer/AGENTS.md`, `docs/otp-25-installers.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).

## Approach and alternatives

Extract functions into the same file. Moving code to new modules was not chosen: it would make the diff harder to
compare and does not lower a score further.

## Key Decisions

- One pull request for all 34 functions: they form one engine, and one install run on each system covers it.
- Four commits by area (cleanup and signature inventory; platform; operations and transaction; tests), because each keeps the build and all checks green alone.
- In `uninstall` and the transaction code the order of durable steps stays; only whole steps move into functions.
- `payload_directories` was written out in both `Plan.prepare` and `RepairPlan.prepare`; the two copies become one function.
- The tests keep their cases and assertions. Where a loop counted cases to prove that both windows of a crash were met, a small struct counts them now.

## Work decisions

Design: inline — the approach is extraction inside each file, and the rules that keep the order are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks share the baseline file and the checks, and the code is already measured.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — source, tests and a generated list only; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds
Batched review: 2 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds (apply)
- Specs skipped (`skip_specs: true`): no requirement changes.
- No new test: the split functions are covered by tests today, and old and new code were compared on random input.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- Two effects happen earlier than before, with the same result: the cleanup helper closes the opened root before it reports a deadline or a deferred entry, as it already did on success; and after a successful removal the coordinator is dropped inside `finish_file_removal`.
- The device run uses the fixture channel, whose folder, host name and registration are separate from the production ones. Its extension id is changed in a throwaway clone only, so that Chrome can start the installed host.
- The Mac holds a fixture installation of 2026-11-09. The run moves it aside and puts it back, and does not remove it.
- The device run left `homepc session end` out on both machines and released the keep-awake leases instead, since other work ran on them.
- The one low finding of the apply review that touches code is not fixed: the doc comment of `check_recorded_history` still names "the signed carrier above".
- The Windows self-uninstall step was repeated with a debug build of the base commit, although it matched the plan's expected result, because it did not show the cleanup helper succeeding.
- The macOS install failure from an unreadable process is in the base commit too. It is reported in the pull request and no issue was filed for it.
- The CodeQL check, which is not required, fails on `rust/access-invalid-pointer` in `require_private_ace`. Not changed: the read moved unchanged out of `validate_private_directory_handle`, where the same alert (#29) is open on `master`, and the pointer comes from `GetAce` on a live ACL after a null check. The alert is not dismissed.

## Open Questions

None.

## Questions to the owner

### 2026-12-25: A dead or replaced process blocks the macOS device run

**Question:** `install` failed on the Mac with `inspection-denied`, for this branch and for a build of the base commit alike. The installer cannot identify two browser helpers that still ran from a binary an app update had removed. End them, restart the apps, or skip the Mac run?

**Answer:** End the two helpers.

**Question:** The run still failed: one dead child process of the running Google Chrome was left, which only a restart of that Chrome removes. Who restarts it, or is the Mac run skipped?

**Answer:** "Do that yourself. I don't have access to the Mac now". The agent quit Chrome and opened it again after the run.
