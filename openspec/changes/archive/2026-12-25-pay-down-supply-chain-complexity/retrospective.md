# Retrospective

## Wins
- The split was measured and compared with the old code at planning time, so apply was the three patches and their checks.
- One apply review, verdict 0 critical, 0 high, 0 low.

## Misses
- Fault runs at planning filled `/tmp`: each fault got its own copy of `node_modules`.

## Plan deviations
- None.

## Skill/workflow compliance
- Direct execution with the executing-plans skill; no new test, since the change keeps behaviour.

## Surprises
- `verify-supply-chain.sh` needs Node 26.8.1, so it cannot run as a whole on this computer.

## Promote candidates
- None.
