# Retrospective

## Wins

- The independent adjudication refused three rows that the validator alone would have accepted; the rerun fixed both faults.
- Frozen commit, external anchor and two clones per computer made every verdict traceable to one source tree.

## Misses

- Two cases did not exercise what they claimed: scanning hygiene ran with the scan stopped, and held-service recovery only
  scanned. Unit tests with fakes passed because the fakes did not model either.
- Records listed installed software of the test computers; this was seen only before publication, not at design time.
- Three rerun attempts were lost to setup slips (monitor not named, wrong phone fixture, Mac adb tunnel closed).

## Plan deviations

- Two monitor limits of design D8 and D9 needed an owner decision during apply (empty registry key, unreadable macOS folders).
- The evidence commit is followed by a second frozen commit for three rows (design D13 extended).

## Skill and workflow compliance

- Executed inline with tests first; one implementation was written before its tests (ledger ruling, task 7).

## Surprises

- The Windows audit log records no event for creating a registry key by path.
- macOS protects several hundred folders from a full comparison.

## Promote candidates

- A case list should name, for each action, what must be running while an observation is taken.
