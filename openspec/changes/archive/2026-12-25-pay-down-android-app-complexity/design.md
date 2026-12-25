## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. The scores are in `proposal.md`.

## Goals / Non-Goals

**Goals:**

- The 13 functions and every function split from them score 15 or less.
- The same observable behaviour, texts, layout, test tags and log lines.

**Non-Goals:**

- Other entries of the baseline.
- New files, new screens, new tests, or a cleaner state model of the debug screen.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Layout.** An extracted composable that emits several children adds no `Column` or `Box`. The debug screen's column spaces its direct children by 12 dp, so a wrapper would change the picture.
- **State.** `fallbacksExpanded` stays in the card, outside the branch for a check in progress: an opened list stays open after a check. The debug screen's `run` and its state stay in `PairingDebugContent`.
- **Connections actions.** `remember(viewModel)` stays the only key. The factory gets the same view model, context and launcher that the object captured before.
- **Navigation.** View models are created inside the destination's content, so their owner is still the back stack entry. `OpenConnectionsEffect` comes after `NavHost`, which gives the controller its graph.
- **Handler chain.** An unusable config is skipped with the same two log lines, and the chain is replaced once per emission. The restart loop, its cancellation rule and the delay stay in `start`.
- **Companion callback.** Every result is still resumed only while the continuation is active, and `manager()` is still asked before the coroutine suspends. The `catch` stays around the whole suspend call.
- **Inbound records.** `deliver` asks `removals.accepts` before the class check, after the heartbeat and `app_error` branches. All refusals end in the same `authorization` stage.
- **Outbound records.** `sealApplication` checks state, exhaustion and class before it reads the clock, and the heartbeat gate before it reads the keys. It still runs under the `finality` lock, and an early heartbeat reserves no sequence.
- **Conformance runner.** Every effect name belongs to exactly one table, and an unknown name still throws the same error. In `record`, `expectedRx` is changed only after the step's `opened` value is known.
- **Device tests.** The injected callback and the check after it stay two separate turns of the main thread with `waitForIdleSync` between them. File names, JSON fields, limits and waits stay.

## Risks / Trade-offs

- [A screen changes without a failing test, since the navigation and the debug screen have no test of their own] → both are opened and used on a device, and the layout rule is checked in review.
- [A refusal of the session engine gets another stage or order] → the scenario comparison in `brainstorm.md`, the engine's unit tests, and codes sent to a real computer.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
