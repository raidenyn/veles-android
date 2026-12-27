# Retrospective

## Wins
- The portable rule (ledger, mark, held kind) was tested on Linux first; all four Mac runs passed on the first product build.

## Misses
- The radio switch ran as a bare binary on the Mac and caused a Bluetooth prompt, against the test-app rule. Run any Bluetooth
  call inside the signed test bundle.
- The run driver failed twice for its own reasons (an open connector tab, a refused picture) before a run counted.

## Plan deviations
- The run cases take no picture: the tool refuses one while a phone is stored under the name "Phone".

## Skill/workflow compliance
- TDD and the per-task ledger were followed; one whole-branch review, no fix round.

## Surprises
- A process test was already flaky on the base branch (3 of 60 parallel runs).

## Promote candidates
- The device-matrix picture check treats a phone name that is part of a page heading as a leak.
