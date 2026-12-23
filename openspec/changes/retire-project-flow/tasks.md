## 1. The board tool goes

- [ ] 1.1 In one commit: delete `scripts/project_flow.py`, its tests, fake and fixtures, `.github/workflows/project-flow.yml` and `.github/project-flow.json`; remove their entries from `.github/components.json` and `verify/check-remote-code.mjs`; remove their tests from `scripts/tests/test_components.py`, `verify/test/workflow-contracts.test.mjs` (with the helpers that nothing else uses) and `native-bridge/installer/scripts/test_build_contract.py`; drop their mentions in `scripts/AGENTS.md` and `docs/verify.md`. Outcome: the script, contract and installer suites pass, and no assertion about another file changed.
- [ ] 1.2 Delete the skill `github-project` with its link. Outcome: the agent-file check and the instruction-file lint pass.

## 2. The rule and the page

- [ ] 2.1 Test first: the agent-file check and the instruction-file settings expect `repo-project-board.md` and `/docs/project-board.md` in place of the intake rule and `/docs/superspec-workflow.md`. Outcome: the changed tests fail on the old files; the task is ticked and committed together with 2.2.
- [ ] 2.2 Write `.agents/rules/repo-project-board.md` and `docs/project-board.md`; delete `.agents/rules/repo-tracker-intake.md`, `docs/superspec-workflow.md` and `docs/github-project-setup.md`; follow in `AGENTS.md`, `.agents/harness.json`, `CODEOWNERS`, `.mintignore`, `docs.json`, `docs/documentation-site.md` and `docs/openspec-workflow.md`. Outcome: the tests of 2.1 pass, and the site check passes.
- [ ] 2.3 Remove tracked work from the text and the pointer of `.agents/hooked-rules/repo-ship-flow.md` and regenerate the pointer block. Outcome: `pointers --check` and `scripts/hooked-rules.test.mjs` pass.

## 3. What a conductor run needs

- [ ] 3.1 In `openspec/decision-policy.md`, remove the row of the old tool and add the conductor's preamble and nine rows. Outcome: the comparison script of the onboarding prints nothing for the file.
- [ ] 3.2 Test first: `scripts/hooked-rules.test.mjs` holds a turn end with an open run mark once per phase, and holds none without a mark, with background work or in a session that does not own the run; in a run, a background subagent of Claude Code is denied; the settings test pins the two rules and two stops; without a mark no subagent call and neither `gh pr ready` nor `gh pr merge` is denied by a conductor rule. Outcome: the tests of the guard fail before the install; the task is ticked and committed together with 3.3.
- [ ] 3.3 Install `conductor-guards` with its own `install`, switch on its rule and its stop, regenerate the pointer block, add its `check` to `check-tooling.yml` and describe it in `docs/hook-delivered-rules.md`. Outcome: the tests of 3.2 and the contract test over the installed tools pass, and `AGENTS.md` has at most 40 lines.

## 4. Acceptance

- [ ] 4.1 Search the files outside `openspec/` for the old names, leaving out the documentation pages and navigation entries of the two retired capabilities (design, D5). Outcome: none is found.
- [ ] 4.2 In a throwaway clone, in a fresh session of Claude Code and of OpenCode: a turn end with an open run mark is held once with the text of `conductor-run`, a turn end without a mark is not held, and "take the next task" leads to no claim and no board write. Outcome: a table in the receipt with the tool versions; a step that one tool cannot show is named there.
- [ ] 4.3 Run every suite. Outcome: all pass; the count of removed tests is explained by the removed files.

**At the archive** (design, D5), after the specs are synced and in the same commit:

- delete the pages `docs/dev/specs/github-project-automation.mdx` and `docs/dev/specs/superspec-tracker-intake.mdx` with their `docs.json` entries;
- add the page `docs/dev/specs/project-board.mdx` with its entry;
- remove "tracked work" from the Purpose of `openspec/specs/superspec-workflow/spec.md`;
- run the site check without a coverage warning for `project-board`, and the search of 4.1 without exceptions.

**The pull request says:** the accepted losses and the two reports that end without a replacement; that open sessions need a restart; that the owner deletes the Actions environment only after the first task went through; and that the change is tooling only, so it has no device run.

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
