---
pointer: "Never edit .agents/harness/: it is an installed release of the tools"
skills: ["agent-harness-hook-runtime", "agent-harness-verify-gate", "agent-harness-rule-engine", "agent-harness-hooked-rules", "agent-harness-instruction-files", "agent-harness-commits", "agent-harness-conductor-guards", "agent-harness-superspec-guards", "harness-setup", "agent-harness-hook-runtime:agent-harness-hook-runtime", "agent-harness-verify-gate:agent-harness-verify-gate", "agent-harness-rule-engine:agent-harness-rule-engine", "agent-harness-hooked-rules:agent-harness-hooked-rules", "agent-harness-instruction-files:agent-harness-instruction-files", "agent-harness-commits:agent-harness-commits", "agent-harness-conductor-guards:agent-harness-conductor-guards", "agent-harness-superspec-guards:agent-harness-superspec-guards", "harness-setup:harness-setup"]
protects: [".agents/harness/"]
---

`.agents/harness/` is an installed release of the harness tools. Never edit a file there by hand. It changes only through a tool's `install` or `update`, or through the repository's own script that pins a release. To change how a tool behaves here, edit `.agents/harness.json` or a rule in `.agents/hooked-rules/`; to fix the tool, change its source and release it.
