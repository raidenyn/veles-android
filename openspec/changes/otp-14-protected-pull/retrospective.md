# Retrospective

## Wins
- The device runs on Windows and macOS matched the specs on the first pass; no product code changed after them.

## Misses
- The test harness waited a fixed number of event-loop turns while Web Crypto runs on a thread pool. The new tests
  hung on a loaded machine and blocked the push checks twice; I first called it a load flake.
- The first fix left a gap the re-review found: restoring a patched crypto method dropped the new counter.

## Plan deviations
- The macOS run used an agent on the Mac over a T3 link, not `homepc`, because SSH could not reach the Mac.

## Skill/workflow compliance
- Direct execution under `executing-plans`; whole-branch review of 3 rounds on claude-opus-5-6.

## Surprises
- Two task threads share the same phones and test package name, and one install replaced the other's mid-run.
- The Mac's address changed because of its private Wi-Fi MAC address.

## Promote candidates
- Give each task's device-test build its own application id suffix, so parallel runs do not replace each other.
