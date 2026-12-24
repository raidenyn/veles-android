## Design Summary

The check before a push takes 26 seconds to 7.5 minutes in a built checkout and up to 26 minutes when much is compiled.
Two causes are removed: slow checks that CI runs anyway (Android lint, the release hook guard, the supply-chain check) leave
the local task gate, and the push check reuses the passes that the turn-end command recorded for the same inputs. So that a
reused pass covers what a fresh run on the clean checkout would see, the key of a pass also says whether git tracks a changed
file, and commands declare the files of other nodes that they read. What stays undeclared is a known limit; CI runs fresh.

## Outcome

Outcome: ready
Authority: owner decision of 2026-12-24, quoted in Key Decisions
Assumptions:
- CI runs the three checks and blocks the merge on them — `check-android.yml` (jobs `lint`, `release-hook-guard`) and
  `build-supply-chain.yml`, both needed by `ci-ok` in `ci.yml`.
- A `test` without `related` is left out of the task gate and stays in the branch gate — `plan()` in `scripts/verify.py`;
  shown by `test_real_table_slow_checks_are_left_to_the_branch_gate_and_ci`.
- Without a change of the key, reuse at the push would be wrong: a pass recorded while a new file is untracked matches after
  its commit, although checks that list tracked files never saw it — reproduced by a failing test before the fix
  (`test_pass_with_an_untracked_file_does_not_cover_its_commit`).
- The slow steps are the ones named — the step logs of the runs of November and December 2026: `releaseHookGuard` 3 to
  10 minutes after an app code change, `lintDebug` up to 3 min 21 s, `verify-supply-chain.sh` about 42 s.
Constraints: `docs/verify.md` and `.agents/rules/scripts-verify-commands.md` (the table is the single source of commands);
`.agents/rules/repo-no-time-based-tests.md`; `.agents/harness/` is an installed release and is not edited; the decision
policy's "never weaken or skip a check" is about getting a failing pull request green, and no check leaves CI here.

## Approach and alternatives

- **Chosen: leave the three checks to CI and the branch gate, reuse passes at the push.**
- **Rejected: lower the time limits to 3 minutes now.** A run at its limit is a failure and blocks the push; the limit also
  holds 105 seconds of reserves.
- **Rejected: the Gradle configuration or build cache.** The owner parked it in pull request 193 for its small gain.

## Key Decisions

- **2026-12-24, owner**, on the proposal to leave `releaseHookGuard`, `lintDebug` and the supply-chain check to CI and to let
  the push check reuse passes: "yes, move the slow checks to CI and reuse passes". The proposal named the cost: a lint or
  release-guard failure shows up in CI instead of before the push.
- **2026-12-24, owner**: "finalize the changes properly with openspec. Create PR, make it green and merge".

## Work decisions

Design: inline — the decisions above and the specs leave no choice on which two implementers would differ materially
Planning: detailed — the repository has no opt-in for tasks-only plans
Execution: direct — the change is small and its parts share the same scripts and page

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — each part can be corrected without redoing the others
- Reversible: holds — no requirement is removed or renamed; a revert restores the old behaviour
- No staged review required: holds — no Ask or Stop row covers the planned work
Re-check: holds
Re-check: holds (apply)
Batched review: 3 rounds, clean

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 3 rounds, clean
- The implementation was written and tested before this change folder existed; the folder records it, and the reviews judge it.
- The three checks become `test` entries without `related`, the form the table already has for a command outside the task
  gate, instead of a new table field.
- The key of a remembered pass gets the tracked state and a new version, so every record made before is a miss.
- Batched review, round 1: two high findings (undeclared files of other nodes; a stale scenario in `agent-guidance-layout`) and
  one low, all fixed. Round 2: one high finding rejected, because `tooling.verify-tests` and `native-host.build-contract` are
  branch-only, so no remembered pass covers them; one low finding fixed by narrowing the requirement.
- Whole-branch review, round 1: no critical or high finding; two low ones (`verify/cargo-tools.toml` and two files checked only for
  existence were not declared as inputs), both fixed. Round 2, over the fix: clean.
- Head review, round 1: no critical or high finding; one low one (the root Gradle commands did not declare `verify/cargo-tools.toml`),
  fixed, with a test over the real table.

## Open Questions

None.
