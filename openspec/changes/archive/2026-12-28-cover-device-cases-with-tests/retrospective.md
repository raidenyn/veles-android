# Retrospective

## Wins
- The probes of the planning phase carried over: replaying recorded runs needed no product change.
- Breaking product code on purpose found one test that did not fail (`stale-address`).

## Misses
- Two cases were listed as automated although their test did not show the check: `one-phone-fails` sent its codes too late, and a browser assertion of `damaged-trust-store` could not fail. The whole-branch review found both; the deliberate breaks, one per kind, did not.

## Plan deviations
- See "Decided without you" in `brainstorm.md`.

## Skill/workflow compliance
- Direct execution with one whole-branch review and one re-review.

## Surprises
- One recorded macOS run held a host fault, which a replay repeats.

## Promote candidates
- For a table that says a check is covered, break the product once per row, not once per kind of test.
