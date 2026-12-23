# Review record: closeout-docs — custom

- Artifact: `closeout-docs` (the seven main specs synced by the archive)
- Reviewer: custom (Opus 5.6, medium), named by the owner for this session
- Preset: custom (Opus 5.6, medium)
- Cap: 5 rounds per reviewer per pass
- Upstream hashes: none (the closeout documentation's upstream set is `none` per the review gate)

## Pass 1

### Round 1 — approve

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | medium | ci-pipeline: the workflow-contract scenario forbids every Node command but the lint, while "Docs node" requires three | fixed: the scenario names the three commands, as the contract test already enforces |
| 2 | low | `CONTRIBUTING.md` describes the agent-file check as two commands | fixed |
| 3 | low | `docs/AGENTS.md` states an output format that the rule engine's commands do not have | fixed |
| 4 | low | hooked-rule-delivery: two scenario titles still describe the old stop wiring | fixed: retitled, bodies unchanged |
| 5 | low | real-device-testing: the Purpose calls its rule always-on; older than this change | fixed |

Reviewer's verification: old spec plus delta equals the new spec for all seven, by script; no scenario lost, no delta
header left, the three Purposes match `apply.md`. Compared the specs with the settings, rules, scripts and workflows,
and ran the tool checks, the specs validation and the hooked-rule tests (13 passed).

Approved content: openspec/specs/affected-node-verification/spec.md sha256 376fe67635e5b6aa7bb708b8a6dd0010b01d443a5867af8677e906884123b5ec
Approved content: openspec/specs/agent-guidance-layout/spec.md sha256 b1adfc998a76d4901cbff462423f7ab7f8db8b8325e19c6b57e292cea5c8ff9c
Approved content: openspec/specs/ci-pipeline/spec.md sha256 ee685a6471f8b23553f7d7cb8afd0c4c37d51e49176f0a3d82973eccd24caf25 — re-pointed after the non-triggering fix 1
Approved content: openspec/specs/commit-conventions/spec.md sha256 25d6bf74b7e34d30705f8949c9127107aea8fedc302a11fce733a4f68ab8aaf5
Approved content: openspec/specs/hooked-rule-delivery/spec.md sha256 87d3cdfe3ed1b83c73a4b722a6c9f747a7eee9d4d6c7226c2445716c4359e201 — re-pointed after the non-triggering fix 4
Approved content: openspec/specs/superspec-closeout/spec.md sha256 ec03d7da555a6d4741acd3e97e271367d00d545c6226e9da3c0dc490de4e31c9
Approved content: openspec/specs/verification-stop-hook/spec.md sha256 99d0a812f2712d255d060c385a7b30d25d131275a7f3c2cb21e79747cd24ae98
