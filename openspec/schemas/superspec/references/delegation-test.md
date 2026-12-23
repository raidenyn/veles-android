# Delegation test

Execution may be `delegated` only when all of these hold:

- the agent can name separate deliverables and their acceptance checks;
- each worker can start from a stable contract without waiting for another worker to decide it;
- write scopes are disjoint, or a designated integrator owns every shared edit;
- each worker can verify its own result and the integrator can name a final combined check;
- there is a concrete gain: the environment can run independent work concurrently, or workers need distinct bodies of context that would otherwise displace what the main session needs.

The availability of child agents alone never justifies delegation. Independent review is available in either mode.

Record the split under the Execution line:

| Deliverable | Inputs | Write scope | Check |
|---|---|---|---|
| <what it delivers> | <contract and files it starts from> | <files it alone writes> | <how it is verified; the integrator's combined check> |
