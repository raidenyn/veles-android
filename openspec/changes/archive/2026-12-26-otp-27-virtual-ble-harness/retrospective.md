# Retrospective

## Wins
- The planning probe ran the whole chain first, so no design decision changed during apply.
- Recording from an empty cache passed on the first try, twice.

## Misses
- The plan's tests covered Ctrl-C and SIGTERM but not a closed terminal; the branch review found the leak.

## Plan deviations
- `XDG_RUNTIME_DIR` and `TMPDIR` became one folder (netsim writes `netsim.ini` to `TMPDIR`).

## Skill and workflow compliance
- Test-first per task, one whole-branch review with one re-review.

## Surprises
- Redirected output of the harness is buffered, so a script that waits for a step line must set `PYTHONUNBUFFERED`.

## Promote candidates
- None.
