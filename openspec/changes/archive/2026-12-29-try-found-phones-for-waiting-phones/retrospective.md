# Retrospective

## Wins
- The recorded `other-fails` run reproduced the fault, and the device runs on both computers showed the same order.

## Misses
- The plan did not name a try that a connection limit refuses after its search closed. The apply review found it, and two
  narrower fixes followed before it held (4 review rounds).

## Plan deviations
- `tryDevice` returns early after a capacity refusal; the plan did not have this.

## Skill/workflow compliance
- Executed inline with test-first steps and a separate reviewer for the branch.

## Surprises
- The pinned Playwright has no browser for this container's system; its Docker image ran the check.

## Promote candidates
- Say in `web-extension/AGENTS.md` how to run `test:browser` where Playwright has no browser for the system.
