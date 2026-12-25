## Design Summary

Thirteen functions of the Android app score above the cognitive complexity limit of 15: seven in shipped code, one in
the debug pairing screen, two in the conformance runner and three in device tests. Split each into private functions,
composables or one private class in the same file, with no behaviour change, and remove their entries from
`verify/complexity/baseline.tsv`.

## Outcome

Outcome: ready
Authority: the change's input, https://github.com/raidenyn/veles-android/issues/221, filed as part of the pay-down that #210 started and started by the owner through the project board; `docs/cognitive-complexity.md` "Pay the list down" is the precedent for the method, and `openspec/changes/archive/2026-12-25-pay-down-android-sharing-complexity/` for the same work in the same app. One viable approach, established and permitted.
Assumptions:
- Every function reaches 15 or less by extraction alone: proved in a scratch clone at `af73de2`. `cli.py update` removes exactly the 13 entries (154 to 141), no new function scores above 12, and `cli.py check --full` passes. The scores are in `proposal.md`.
- The split keeps the tested behaviour: in the clone all 1099 Android unit tests pass, with the assertions unchanged, and the device tests compile.
- The split of the conformance runner and the session engine changes no observation: in the clone both versions wrote every step, session flag and the answer for each of the 60 effect names, for all 35 scenario runs of `ScenarioConformanceTest`. The two files of 2400 lines are byte-identical.
- The split passes the Android style checks: `:app:detekt`, `spotlessCheck` and `lintDebug` pass in the clone.
- The devices are there: `homepc devices` lists the NE2215 and the OnePlus 6T, both on Android 15 and both with the fixture package, and `homepc emulator list` lists `Pixel_10_Pro`.
Constraints:
- Split, rename or move only, no behaviour change (issue; `docs/cognitive-complexity.md`).
- New functions score at most 15, no exemption, no number raised by hand (`.agents/rules/repo-cognitive-complexity.md`).
- detekt: at most 4 returns, 7 parameters, 140 columns and cyclomatic complexity below 20 (`android/config/detekt/detekt.yml`).
- Unit tests never sleep or read the wall clock (`.agents/rules/repo-no-time-based-tests.md`). The opt-in device tests keep the waits they have.
- Shipped Android code changes, so the affected flows run on a real device or emulator (`.agents/hooked-rules/repo-real-device-testing.md`, issue).
- Signing keys are reused, never regenerated; no uninstall and no data clearing of an installed app (`.agents/rules/repo-signing-keys.md`, `android/AGENTS.md`).
- `task-end` passes for HEAD before a push (`.agents/hooked-rules/repo-pre-push-checks.md`).

## Approach and alternatives

Extract inside the same file. Moving the extracted composables or the session checks to new files was not chosen: they
have one caller each, and a move makes the diff harder to compare with the old code for no gain in the score.

## Key Decisions

- One pull request for all 13 functions: the splits are independent, small and share one device session.
- Composables that emit several children (`GrantSections`, `PairingWindow`, `PeerList` and others) have no layout of their own, so the parent column still arranges the same children.
- State that must survive a change of branch stays where it is: `fallbacksExpanded` stays in `SensitiveNotificationsCard`, all state of the debug screen in `PairingDebugContent`.
- `PhoneSessionEngine` gets one check, `classAllows`, that `deliver` and `sealApplication` share. Both had the same three conditions with the direction as the only difference.
- The effect table of the conformance runner is split by subject into four tables, beside the two that exist. Every entry moves unchanged.
- The observed peripheral of `SharingInteropPhysicalTest` becomes a private inner class, because its local functions shared five variables.

## Work decisions

Design: inline — the approach is extraction inside one file, and the rules that keep behaviour equal are written down.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks are small and share the baseline file and the Gradle build folder, so there is no gain in a split.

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
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Specs skipped (`skip_specs: true`): no requirement changes.
- No new unit test: the moved branches of the engine, the reloader, the companion service and the card have tests today. The debug screen and the navigation have none and are checked on a device.
- `@Suppress("CyclomaticComplexMethod")` of the effect table stays, with its reason, on each of the four tables that the split makes: detekt counts one branch per effect name. It is not an exemption from the cognitive limit. The one on `PhoneScenario.record` goes away.
- The prototype's result is kept as patches in `patches/`, so that the implementation applies what was measured.
- The screen tests of task 2.2 ran on the NE2215, not on the emulator: espresso and MockK cannot run on its Android 17 image with 16 KB pages, and the merge base fails the same tests there. The pairing vectors ran on the emulator.

## Open Questions

None.

## Questions to the owner

### 2026-12-25: Emulator already has the debug app from another signer

The Pixel_10_Pro emulator has `me.nagaev.veles.debug` signed with another key, so the pairing
vectors and screen tests could not install. Options: a separate package (recommended), uninstall
the old app and its test package, or skip the emulator tests.

Answer: uninstall the old app, then run the plan's commands as written.
