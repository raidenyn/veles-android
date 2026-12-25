---
pointer: "After apply and at a stop before finalize, reread openspec instructions apply; read this file then if it was not."
skills: ["openspec-apply-change", "openspec-verify-change", "openspec-archive-change"]
stops: ["superspec-finalize-pending"]
---

After the last apply task, and at a turn end before `finalize.md` exists, run
`openspec instructions apply --change <name>` and follow it. When every task is
ticked and the CLI omits the `apply:` block, read the top-level `apply:`
instruction in `openspec/schemas/superspec/schema.yaml` and follow it.
