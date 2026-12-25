## Design Summary

Three functions of the shared Rust crypto core score above the cognitive complexity limit of 15: the FFI command
dispatcher `Registry.dispatch_at`, which ships in the Android app and the browser extension, and two test functions.
Split each into functions of the same file, with no behaviour change, and remove their entries from
`verify/complexity/baseline.tsv`. Before the split, five new tests pin dispatcher branches that move and that no test
pinned.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/223, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived change `2026-12-25-pay-down-extension-session-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `7e90df4`. No split or new function scores above 10, `cli.py update` removes the three entries and adds none, and `cli.py check --full` passes.
- The split keeps behaviour: in the clone all existing Rust tests pass unchanged, with and without the `conformance` feature, and the five new tests pass on the code before the split and after it.
- Old and new dispatcher agree on the same commands: 120 000 generated commands (truncated, oversized, bit-flipped, wrong version, clock jumps, full registry) and 1500 full handshakes with one step disturbed. Answers that depend on no fresh entropy are compared byte for byte, the others by status, length and handle.
- The tests notice a broken split: of 18 deliberate faults in the moved code, the suite with the new tests finds 17. The other one is the overflow of the 64-bit handle counter, which no caller can reach.
- `cargo clippy` with denied warnings passes for the host, `host-jni`, `conformance` and WASM builds in the clone. The WASM, JNI and loopback runs were not made there; they are tasks of the plan.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- The command interface stays as `protocol/docs/otp-03-api.md` describes it: status bytes, eight executions, 300 seconds, destruction of a handle after a failure.
- Clippy runs with denied warnings, `arithmetic_side_effects` included (`rust/Cargo.toml`, `rust/build.gradle.kts`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`); `dispatch_at` takes the time as a parameter.
- Shared Rust code changes, so it runs through both consumers, on an Android phone and in a real Chrome, with the end-to-end scenario across them (`.agents/hooked-rules/repo-real-device-testing.md`, issue).
- Signing keys are reused, never regenerated or replaced (`.agents/rules/repo-signing-keys.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).

## Approach and alternatives

Extract private methods and functions into the file that holds the code today. A new module for the registry was not
chosen: `api.rs` holds nothing else, and a move would only make the comparison with the old code harder.

## Key Decisions

- One pull request for all three functions: about 275 added and 140 removed lines in one crate, and one device run covers them.
- The normal start and the `conformance` start share `free_handle` and `admit`, but each keeps its own order of checks, because the two orders differ today.
- `advance` keeps the execution in one local variable and lends it to `step`, so the commands on a live execution copy no secret state more often than before. `admit` takes the new execution by value, which can leave one more temporary copy on the stack; `protocol/docs/otp-03-api.md` already says that compiler temporaries carry no erasure promise.

## Work decisions

Design: inline — the approach is extraction inside each file, and the order rules are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks run in order and share the baseline file, so there is no independent split.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — source, tests and a generated list only; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds
Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 2 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- Five characterization tests are added, although the issue asks only for the split.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- `crypto_fixture_outputs_decode_byte_for_byte_and_negatives_bind_to_existing_positives` scores exactly 15 and stays as it is: it is within the limit and not on the list.
- The JNI test script runs on an emulator, not on a phone: it installs `me.nagaev.veles.debug`, which the phones hold with a signer whose key is not on this machine. The phone runs the JNI library in the end-to-end flow.
- The end-to-end run uses one phone and Chrome on Windows: the changed code is the same WASM file on macOS.
- Apply, whole-branch review (round 1 of 5, head `10f8b55`): 0 critical, 0 high, 1 low. The low one, the record quoting the owner word for word, was fixed by paraphrase before any push.
- Head review, round 1: 0 critical, 0 high, 2 low, both fixed: the short-start assertion used a bad role, so it could not show that the length is checked first; the first answer of the owner was still quoted.
- Finalize: a short retrospective was written; it also records a cleanup mistake of the device run (worktree key copies removed, restored on the owner's word).

## Open Questions

None.

## Questions to the owner

### 2026-12-25: worktree key copies and the emulator signer
1. A cleanup command of the device run removed `android/config/android_keys/` of this worktree (two copies of the fixture signing files; the originals in the main checkout are unchanged). May they be restored from the main checkout?
2. The emulator's `me.nagaev.veles.debug` has another signer and there is no second AVD (plan Task 5 Step 1). How should the JNI tests run?

Answers, the same day:

1. The owner agreed. The two copies were restored from the main checkout and compared byte for byte.
2. The owner decided not to search for the old app's signing key and to remove the old app from the
   emulator, in step with the thread of the sibling task. That thread removed it and handed the
   emulator over; the JNI tests then installed cleanly.
