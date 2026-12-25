## REMOVED Requirements

### Requirement: The reviewer roster is the single source of models

**Reason**: The fork's rule names the reviewer: the model the owner named, else the session's own model.

**Migration**: `openspec/schemas/superspec/rules/reviewer.md` and `procedures/fallback-retry.md`. The roster file is deleted.

### Requirement: The agent asks for the reviewer preset first

**Reason**: The fork takes the owner's named model or the session's own, so there is nothing to ask.

**Migration**: The schema's `rules/reviewer.md`.

### Requirement: Every planning file is reviewed before it is used

**Reason**: The fork owns the planning reviews: one review per file, or one combined review for a low-risk change. The owner accepted this loss.

**Migration**: The schema's planning reviews; `superspec-workflow`, "Planning reviews leave a note".

### Requirement: openspec/config.yaml carries thin hooks

**Reason**: The configuration no longer calls a veles gate.

**Migration**: `superspec-workflow`, "Planning reviews leave a note" and "Apply is followed by verify and the ship flow".

### Requirement: A review pass is bounded

**Reason**: The fork bounds the rounds itself.

**Migration**: The schema's `procedures/round.md` and `procedures/check.md`.

### Requirement: Two reviewers run in order with a bounded confirmation

**Reason**: The fork has one reviewer.

**Migration**: None. The owner accepted this loss.

### Requirement: Escalation at a cap explains the problem to a human

**Reason**: The fork decides what happens after the cap: one writable fix round and one check round, then a stop.

**Migration**: The schema's `procedures/fix.md` and `procedures/check.md`, and the policy row about it.

### Requirement: Review records bind approvals to content

**Reason**: The fork binds no approval to a hash. The owner accepted this loss.

**Migration**: None. The review of the pull request's head is bound to a commit by the schema.

### Requirement: Only significant fixes reopen review

**Reason**: It depends on the hashes and the rounds that go away.

**Migration**: None.

### Requirement: The review-records audit runs whenever verification runs

**Reason**: There are no records to audit.

**Migration**: None. Old records stay in the archive unchanged.

### Requirement: The workflow stops before apply

**Reason**: The fork always goes on to apply. The owner accepted this loss.

**Migration**: The schema's planning hand-over; `openspec/decision-policy.md` decides when to ask.

### Requirement: The schema fork carries the gate and records its divergences

**Reason**: The schema folder has no local edits any more.

**Migration**: `superspec-workflow`, "The schema folder is the fork's copy".

### Requirement: The review-gate and roster rules are hook-delivered

**Reason**: Both rules are deleted.

**Migration**: `hooked-rule-delivery`, "Moments": `superspec-reminder` and `repo-ship-flow`.
