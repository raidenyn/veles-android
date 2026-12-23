# OpenSpec: version, update procedure and the superspec fork

The CLI range is stated in [`CONTRIBUTING.md`](../CONTRIBUTING.md): `>= 2.3.0, < 3` (2.4.2 last verified;
1.x is unsupported). Do not repeat the range elsewhere. The generated skill list is in
[`docs/openspec-skills.md`](openspec-skills.md).

## Update procedure

Run updates on Linux or macOS only — `openspec update` under Windows has not been shown to work on 2.x.
The procedure is:

1. Assert `openspec --version` is in the supported range.
2. Run `openspec update --dry-run`.
3. Run `openspec update` and commit the regenerated skills.
4. Run `openspec update` again to prove idempotence (an empty diff).

A newer 2.x that rewrites skill text is a normal "regenerate skills" diff, not a failure.

Generated skills live in `.agents/skills/openspec` and `.agents/skills/openspec-*`, with one
`.claude/skills/<name>` symlink per skill.
Never hand-edit them: `openspec update` overwrites them, and lasting changes belong in another
skill or in `openspec/config.yaml`. `.agents/skills/.openspec-target` is a tool-ID list, not version
metadata, and is excluded when the two skill directories are compared.

CI does not install the OpenSpec CLI; the structural agent-file check catches a 1.x regression through the
forbidden legacy directories.

## The `superspec` schema

`openspec/schemas/superspec/` is a copy of the schema folder of [raidenyn/superspec](https://github.com/raidenyn/superspec),
which extends OpenSpec with brainstorming, planning reviews, receipts and a ship flow. OpenSpec does not manage this
folder. `openspec/schemas/superspec/.superspec-source.yaml` names the source and the commit.

**Never edit the folder.** It equals the fork's folder at that commit, and the next update overwrites an edit. A local
need goes to one of these places:

| Need | Place |
|---|---|
| when an agent decides, asks or stops | `openspec/decision-policy.md` |
| a rule at a moment of the workflow | a rule in `.agents/hooked-rules/` ([hook-delivered rules](hook-delivered-rules.md)) |
| a rule for one planning file, an action after apply | `openspec/config.yaml` |
| what a session does with an issue or a board | [`docs/project-board.md`](project-board.md) |

A defect of the schema is reported to the fork.

**Update.** Run the skill `superspec-setup` in its update mode on a clean tree. It merges the fork's new commit, asks
where the two sides disagree, writes a report to `openspec/superspec-updates/` and makes one commit. Afterwards compare
`.agents/hooked-rules/superspec-reminder.md` with the skill's template: the two are equal on purpose.
