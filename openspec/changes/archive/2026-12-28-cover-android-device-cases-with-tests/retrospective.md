# Retrospective

## Wins
- The probes of the planning phase ran on a real emulator, so the emulator design held without a change (`evidence.md`).
- Both deliberate breaks of product code failed the intended test with a readable message.

## Misses
- The first setup of the emulator tests tapped a toggle in a retry loop: 2 of about 10 runs failed.
- A commit took in the build output of the new module. It was amended before any push, and the module got its `.gitignore`.
- The whole-branch review found a stale module list in `docs/android.md`.

## Plan deviations
- The setup taps the sharing control once and then waits.

## Skill and workflow compliance
- Direct execution with one whole-branch review (0 critical, 0 high, 5 low) and one verify iteration.

## Surprises
- `check-android-layout.sh` check 4 already fails on the merge base; no CI job runs it.

## Promote candidates
- A new Gradle module needs its `.gitignore` in the task that creates it.
