## MODIFIED Requirements

### Requirement: The closeout rule is hook-delivered and guards the stop
The closeout rule SHALL be the hook-delivered rule `.agents/hooked-rules/repo-superspec-closeout.md`. It MUST be
delivered at the apply, verify, continue and archive skills and at `openspec instructions verify` and
`openspec instructions finalize`, and MUST declare the stop predicate `superspec-finalize-pending`
of the harness tool `superspec-guards` (capability `hooked-rule-delivery`).

Its body MUST open with this instruction: after the last apply task, run verify and then finalize in the same
turn, without asking, because the owner durably authorizes finalize to push the feature branch, create or update
the pull request and mark it ready; stop only when verify fails, finalize cannot create or confirm the pull
request, a rule requires asking the user (a device or browser is unavailable, a blocker, an ambiguity) or the user
said to stop. Its always-on pointer MUST carry the same
authorization in one line.

`openspec/config.yaml` `operations.apply.guidance` MUST carry the same instruction as its own entry, one sentence
citing `.agents/hooked-rules/repo-superspec-closeout.md`, next to the separate entry that points to the apply stop
(capability `superspec-review-gate`).

#### Scenario: Apply finishes
- **WHEN** an agent finishes the last apply task
- **THEN** the closeout rule and the apply guidance in its context tell it to run verify and then finalize without asking

#### Scenario: Agent stops to ask
- **WHEN** the agent ends its turn after apply to ask whether to push or open the pull request
- **THEN** the stop gate blocks the stop once with the closeout rule and a line telling it to finalize now

#### Scenario: A rule requires asking
- **WHEN** a required device is unavailable after apply and the stop gate blocks the agent's stop
- **THEN** the agent says that a rule requires it to ask and ends its turn, and that next stop is not blocked

#### Scenario: Apply guidance
- **WHEN** `openspec instructions apply` is run
- **THEN** its guidance tells the agent to run verify and finalize without asking and names `.agents/hooked-rules/repo-superspec-closeout.md`
