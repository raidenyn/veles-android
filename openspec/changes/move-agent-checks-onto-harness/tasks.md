## 1. Update the installed harness tools

- [x] 1.1 Update `hook-runtime` to 0.11.0 and `verify-gate` to 0.9.1 with their own `update` from the v5.0.1 bundle; change the expected `PreToolUse` runtime timeout in `check_agent_files.py` and its tests from 10 to 30
- [x] 1.2 See the updated gate work in a live session: a failing edit reports, a ticked task runs the gate, a turn end runs the gate. The runtime is loaded anew for each hook call, so the applying Claude Code session can show this; the new 30-second timeout needs a session started after 1.1. Correct `docs/verify.md` where the behaviour differs

## 2. Commit message checks

- [x] 2.1 Add the `harness.node` requirement (Node 24) to `scripts/verify-commands.json` and require it for `tooling.scripts-test` and `tooling.verify-tests`; move the provisioned-machine stub of `test_verify.py` to Node 24 and add a case where Node 22 makes only the harness entries `NOT RUN`
- [x] 2.2 Install `commits` 0.2.0 and write its settings; add `test_commit_settings.py` with every case of `test_commitlint.py` in the mode that now carries it, and the differences between the two modes; repeat the old-against-new title comparison on the final settings and keep its output
- [x] 2.3 Rewrite `.githooks/commit-msg` for Node 24 and its test: valid and invalid message without Python on `PATH`, no Node, Node 22
- [x] 2.4 Move `pr-title.yml` and `commit-guard` to `lint --title` with the pinned Node and the base-commit rule of design D5; rewrite their workflow contract with an equivalent for every mutation; run the new `pr-title` script in the contract suite against a base with the tool, with only a stand-in `commitlint.py` that records its arguments and with neither, including a breaking body and a title with shell syntax
- [x] 2.5 Read the type list of the commit-type guide test from `.agents/harness.json`; delete `scripts/commitlint.py` and `test_commitlint.py`; update every document, rule and comment that names them, `build.gradle.kts` included

## 3. Instruction-file check

- [x] 3.1 Install `instruction-files` 0.1.1 and write its settings; repeat the old-against-new comparison on the final settings and keep its output
- [x] 3.2 Add `scripts/tests/test_instruction_files.py`: a clean fixture built from the settings, one seeded violation per old case, and the caps at their boundaries
- [x] 3.3 Pin both settings sections exactly in `docs/checks/test_check_agent_files.py`, with `nodes.paths` equal to `NODE_FILES`
- [x] 3.4 Add the pinned `setup-node` and the lint to `docs / agent-files`, and the `docs.instruction-files` entry to `scripts/verify-commands.json`; extend the docs workflow contract as design D8 says, keeping every existing mutation; correct the "plain Python" comments in the workflow and the contract
- [x] 3.5 Trim `check_agent_files.py` and its tests to the groups design D7 leaves there; keep the regular-file check of `.claude/settings.json` and the documented skill list; correct the docstring of `scripts/agent_rules.py` that refers to the removed parser

## 4. Checks of the tool copies

- [x] 4.1 Add `check` of `commits` and `instruction-files` to `check-tooling.yml`, a contract test that every tool in the lock has a `check` step, and a component-map test that `.agents/harness.json` and a file under `.agents/harness/` select `tooling` and `docs`

## 5. Documentation

- [x] 5.1 Update `docs/agent-guidance.md`, `docs/ci.md`, `docs/verify.md`, `docs/hook-delivered-rules.md`, `docs/openspec-skills.md`, `docs/documentation-site.md`, `docs/AGENTS.md`, `CONTRIBUTING.md` (Node 24 for the hook) and the `scripts-verify-commands` rule to the pair of checks and the new validator

## 6. Acceptance

- [x] 6.1 Show that each tool's `check` fails on a changed byte, and that the `commit-guard` loop names a bad commit in a local range
- [x] 6.2 Run `python3 -I scripts/verify.py --branch` on the committed branch and fix what it finds
- [x] 6.3 Prepare the pull request text: the Node 24 requirement, the restart of Claude Code and OpenCode sessions, no device run because no product code changes, and the evidence to add once CI has run (`pr-title` took the base-commit branch)
