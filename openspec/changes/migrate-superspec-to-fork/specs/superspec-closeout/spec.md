## REMOVED Requirements

### Requirement: Closeout starts when finalize confirms an open PR

**Reason**: The fork's `finalize` step owns the way from verify to the merge.

**Migration**: The schema's `finalize` instruction; `superspec-tracker-intake`, "Tracked work follows the ship flow", for the tracker steps.

### Requirement: A local merge closeout asks before pushing to the default branch

**Reason**: The policy file is the one home of this decision.

**Migration**: The row "A push to `master` after a local merge" of `openspec/decision-policy.md`; `superspec-tracker-intake` keeps the tracker part.

### Requirement: Green means required checks succeeded on the current head

**Reason**: The schema's ready gate owns it.

**Migration**: The schema's ready gate; `superspec-workflow`, "The ship rule adds what master needs", names the documented checks, and "The decision policy says when to decide, ask or stop" what an empty set means.

### Requirement: CI fixing is bounded

**Reason**: The owner replaced the fixed limits: solve it, and ask only for a global change far beyond the pull request.

**Migration**: The row about failing checks of `openspec/decision-policy.md`.

### Requirement: Sync and archive run exactly once, when checks are green

**Reason**: The fork archives before the pull request opens. The owner accepted this loss.

**Migration**: The schema's `finalize` instruction.

### Requirement: Closeout documentation is reviewed with the session's reviewers

**Reason**: The review of the whole pull request covers these files. The owner accepted this loss.

**Migration**: The schema's head review.

### Requirement: Pull request comments are handled safely

**Reason**: The schema reads comments; the parts it lacks are policy rows.

**Migration**: `superspec-workflow`, "The decision policy says when to decide, ask or stop".

### Requirement: The agent monitors to merge and never merges on its own

**Reason**: The fork arms auto-merge after its gate, without a human approval. The owner accepted this loss. The fixed polling interval goes too: the agent's host decides how it waits.

**Migration**: The schema's `finalize` instruction and `procedures/monitor.md`; `superspec-workflow`, "The ship rule adds what master needs", keeps the report of a blocker and the report at a stop.

### Requirement: After a merge the applicable follow-ups are completed, Done last

**Reason**: Only the tracker steps are veles's own.

**Migration**: `superspec-tracker-intake`, "Tracked work follows the ship flow".

### Requirement: The closeout rule is hook-delivered and guards the stop

**Reason**: The rule is deleted.

**Migration**: `hooked-rule-delivery`, "Moments" and "Stop gate".
