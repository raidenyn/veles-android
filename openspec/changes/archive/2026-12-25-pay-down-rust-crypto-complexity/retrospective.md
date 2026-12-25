# Retrospective

## Wins
- The five characterization tests passed on the unsplit code first, and the whole-branch review found no behaviour change.
- The prototype kept as patches made the implementation a mechanical apply.

## Misses
- A cleanup command removed the worktree's copies of the fixture signing files, because a link step had failed and
  the removal did not check what the folder held. The originals were unaffected and the copies were restored on the
  owner's word. Check a folder before removing anything in it.
- `homepc emulator stop` ran while the sibling task was using the emulator. Ask the other thread first.

## Plan deviations
- The plan did not foresee that the emulator already held the debug app from another signer, nor that the Windows
  native host must be built with the test extension's origin (`VELES_ALLOWED_ORIGINS`).

## Skill/workflow compliance
- Followed; one whole-branch review by a fresh reviewer.

## Surprises
- The expiry case of the JNI script alone takes five minutes.

## Promote candidates
- None.
