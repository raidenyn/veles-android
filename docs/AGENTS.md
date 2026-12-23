# docs/AGENTS.md

Docs, decisions and the agent-file check; superspec schema: a copy of its fork, version 6. Rule/node:
`docs/agent-guidance.md`; OpenSpec: `docs/openspec-workflow.md` and `docs/openspec-skills.md`; OpenCode
needs the `opencode-rules` plugin pinned in `opencode.json`: `docs/opencode-rules.md`.

The agent-file check is four commands (`docs/agent-guidance.md`). Each names the file of a
violation, exits non-zero on errors and zero with warnings, and never runs `openspec update`.

## Hook-delivered rules

Start at the repository root, with no parent `CLAUDE.md` or `CLAUDE.local.md`; add one
`.agents/hooked-rules/<scope>-<topic>.md` file, run `node .agents/harness/rule-engine/cli.mjs pointers`,
then the check. Each rule adds one line to the root, which is capped at 40 lines: compress or link before
adding. Moments, gates, the push proof and what is not caught: `docs/hook-delivered-rules.md`.

## Documentation site

`docs.json` and the allowlist `.mintignore` at the root publish the Mintlify site from `docs/user/`, `docs/dev/`
and `openspec/specs/`. A new capability needs `docs/dev/specs/<capability>.mdx`; run the site check above after
`git add`. Rules and layout: `docs/documentation-site.md`.

## Rules

None.

> **Run your agent from the repository root.** Scoped rules in `.agents/rules/` load only from there; if you started in this folder, read this folder's rule files listed below by hand.
