## Design Summary

Eighteen Rust functions of the native host score above the cognitive complexity limit of 15: nine in the shipped code,
nine in tests and the fuzz driver. Split each into functions of the same file, with no behaviour change, and remove
their entries from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/216, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived changes `2026-12-25-pay-down-android-sharing-complexity` and `2026-12-25-pay-down-connector-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `5777fce`. The highest of the eighteen now scores 15, no new function scores 11 or more, `cli.py update` removes all eighteen entries and adds none, and `cli.py check --full` passes.
- The split keeps behaviour: in the clone all 414 tests of the crate pass before and after it, with no assertion changed.
- Old and new code agree on random input. One program linked both versions and compared 3.6 million envelopes through `parse_request` (both phases) and `parse_strict`, 32 000 event sequences through the ingress and 994 000 through the admission gate, 303 000 fragment programs and 9000 core programs. Every request kind and refusal stage occurred, and every ingress status except the two that need a contended or poisoned lock. The smoke driver prints the same result before and after for a fixed seed and 3000 executions per target.
- The WinRT code compiles and passes clippy with `-D warnings` for `x86_64-pc-windows-msvc`, checked from Linux. No test runs its split functions; only a run on Windows does.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`). The stall guards that the contention tests already have stay as they are.
- Shipped host code changes, so it runs through a real Chrome with a phone (`.agents/hooked-rules/repo-real-device-testing.md`, issue).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).

## Approach and alternatives

Extract functions into the same file: a method where the state of a type is needed, a free function where it is not.
Moving code to new modules was not chosen: it would make the diff harder to compare and does not lower a score further.

## Key Decisions

- One pull request for all eighteen functions: they form one path from the frame to the radio, and one run in Chrome covers it.
- `parse_request` keeps the envelope checks and wraps the result; one function per request kind returns the body or the refusal. The order of the checks stays, because the stage is visible in the error.
- In `winrt.rs` only whole waits, one closure and one arm move. Every object that the caller held during a wait is still held during it.
- `fragment_stream` of the test model becomes a struct with the state of one run. It reads the input bytes in the same order, so the committed corpus keeps its meaning.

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
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds (apply)
- Specs skipped (`skip_specs: true`): no requirement changes.
- The Python entries of `native-bridge/host/scripts/` and the entries of `native-bridge/installer/` stay: the issue lists the Rust functions of the host only.
- No new test: the portable functions have direct tests today, and old and new code were compared on random input. A test of the WinRT functions needs a radio.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- The device run uses Chrome on Windows with one phone: `winrt.rs` runs only there, and the other changed code is the same on macOS.
- Device run on the OnePlus 6T in place of the NE2215, where adb cannot grant the sensitive-notification access.
- The whole-branch review ran before the device run, so that a fix could not force a second run.

## Open Questions

None.
