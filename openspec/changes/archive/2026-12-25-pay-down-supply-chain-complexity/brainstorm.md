## Design Summary

Seventeen JavaScript functions of the supply-chain verifier score above the cognitive complexity limit of 15, up to 68:
thirteen in the policy checks of `verify/` and four in `verify/test/workflow-contracts.test.mjs`. Split each into functions
of the same file, with no behaviour change, and remove their entries from `verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/226, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" and the archived changes `2026-12-25-pay-down-installer-tooling-complexity` and `2026-12-25-pay-down-native-host-script-complexity` are the precedents for the method. One viable approach, established and permitted.
Assumptions:
- The issue's list is current: its 17 entries are the entries of these files in the baseline at `d9acdfb`.
- Every function reaches 15 or less by a split alone: proved in a scratch clone at `d9acdfb`. The highest of the 17 now scores 13, the highest new function 15. `cli.py update` removes the 17 entries and adds none, and `cli.py check --full` passes after each patch.
- The split keeps behaviour: the 119 tests of `verify/test/` pass before the change and after each patch, and `workflow-contracts.test.mjs` holds the same number of lines with an assertion, 935.
- Old and new code agree on random and directed input: 2 262 150 cases with no difference. Compared were the results, and the text and exit code of every error, so the order of the checks too. The cases:
  - the two comment strippers 600 000, `scanRemoteCode` 12 000, `flowValues` 800 000, `callerJobKeys` 300 000
  - `parseStandardManifest` 200 000, `cargoDevOnlyPackages` 150 000, `selectShippedCargoComponents` 150 000, `validateSboms` 12 000
  - `verifyCargoBuildScripts` 8 000, `verifyNpmInstallScripts` 6 000 with a local stand-in for `npm pack`, `verifyVendoredPatches` 1 500 altered copies of the crate
  - the two workflow contracts 22 650: each line removed, repeated or commented out, random edits, and the mutations that the test file names, alone and in pairs
- The comparison can see a fault: of 25 faults planted in the new code it found 24, four of them only after the input was extended. The extended input showed no difference either. The last one, leaving out the status function check, cannot be seen: the check before it already rejects the same workflows.
- The real tools agree: the five changed checkers, run on this repository with its real SBOMs and dependencies, give the same output, the same reports and exit code 0 with the old and the new code.
- No open pull request changes a file of `verify/`.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- The checkers keep the exit codes 0, 1 and 2, and a failed check is never reported as a pass (`verify/AGENTS.md`).
- Tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- A finding of the key scan is a stop (`.agents/rules/repo-signing-keys.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).
- A behaviour change needs a device run (`.agents/hooked-rules/repo-real-device-testing.md`). This change has none and touches nothing that ships.

## Approach and alternatives

Extract functions into the same file. New modules were not chosen: a move lowers no score further, and the comparison with
the old code would be harder.

## Key Decisions

- One pull request for all 17 functions, in three commits: policy checks, SBOM verifier, workflow contract tests.
- The two comment strippers shared their whole structure. They become one function, `withoutComments`, that gets the two differences as arguments.
- `assertPublishReleaseCaller` becomes a list of 22 checks, about one for each comment block of the old function, called in the old order.
- `callerJobKeys` loses the variable `inOnBlock`: it was set, but nothing that decides the result read it.

## Work decisions

Design: inline — the approach is extraction inside each file, and the rules that keep the behaviour equal are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks share the baseline file and the checks, and the code is already measured.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is measured, and no later work builds on an open decision.
- Reversible: holds — scripts, tests and a generated list only; a revert restores everything.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the owner asked for no staged review.
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Batched review: 1 rounds, clean
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds (apply)
- Specs skipped (`skip_specs: true`): no requirement changes.
- No new test: the existing suites cover the split functions, and old and new code were compared on random and directed input.
- No device run, since behaviour does not change and nothing that ships is touched. In its place the real checkers run on this repository.
- `verify/verify-supply-chain.sh` as a whole needs Node 26.8.1, which this computer does not have. Its steps run one by one here, and CI runs the script.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.

## Open Questions

None.
