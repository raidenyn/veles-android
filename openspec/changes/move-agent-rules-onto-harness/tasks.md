## 1. Shared helpers

- [x] 1.1 Add `scripts/checkout.py` with `discover_checkout`, `CheckoutError`, `FileLock`, `LockTimeout` and their constants, copied unchanged from the old engine, with their tests; `scripts/verify.py` imports them from there. The old engine keeps its own copy (design D3).

## 2. Push check

- [x] 2.1 Add `--push` to `scripts/verify_gate.py`: a dirty checkout fails at once, otherwise the task gate runs without remembered passes under its own deadline; an unknown argument exits 2. The edit lint stays until task 3.2 (design D2).

## 3. The switch, in one commit

- [x] 3.1 Install `rule-engine`, `hooked-rules` and `superspec-guards` from the v5.0.1 bundle with their own `install`, and write the `rule-engine` and two-level `verify-gate` settings; a test pins both sections exactly (design D1).
- [x] 3.2 Make `scripts/verify_gate.py` read its limits from `gates`, run with remembered passes and a deadline on a clean tree as well, and lose the edit lint and the branch-pass shortcut with their tests (design D2).
- [x] 3.3 Convert the rules: remove the `opsx:` names, and give the push rule its new proof, pointer and text; regenerate the pointer block and keep `AGENTS.md` at 40 lines (design D4).
- [x] 3.4 Leave only the hook runtime in `.claude/settings.json` and only the two plugins in `opencode.json`, and make `check_agent_files.py` check exactly that; drop its engine import, pointer check, stop names and byte budget (design D5, D6).
- [x] 3.5 Add `scripts/hooked-rules.test.mjs`, which drives the real hook entry with veles's rules and settings. It replaces `RealRepoRuleTest`, which leaves `test_agent_rules.py` in this commit; the old engine's fixture tests stay until 5.1 (design D7).
- [x] 3.6 Wire the checks: tool `check` steps and the rule tests in `tooling / unit-tests`; `rule-engine check` and `pointers --check` in `docs / agent-files` and in the local table; `.agents/hooked-rules/` in the `ci-paths` of `tooling`; the contract and component tests that pin them (design D6).
- [x] 3.7 Run all tests of `scripts/tests`, `docs/checks`, `verify/test` and the new rule tests, then commit group 3 as one commit.

## 4. Proof that the new gate works

- [ ] 4.1 Confirm that a shell call in this session no longer starts `agent_rules.py`. If it still does, stop and ask the owner to restart the session.
- [ ] 4.2 In a throwaway clone with a change in the Android, Rust and extension nodes, run the real `run task-end`; it must pass and leave a proof for HEAD. Record the time. A failure stops the work before group 5.

## 5. Remove the old engine

- [ ] 5.1 Delete `scripts/agent_rules.py`, `scripts/opencode-hooked-rules/` and their tests, with their CODEOWNERS lines, the two patterns and samples that `check_agent_files.py` and its tests require, component overrides, table entries and CI steps (design D3).
- [ ] 5.2 Delete the hook mode of `scripts/verify.py` and `scripts/branch_pass.py`; tests that cover kept code through the hook go through `run_gate` instead (design D3).

## 6. PR title

- [ ] 6.1 Make `pr-title` always use the base commit's `commits` tool, and make a second validator branch a failing mutation in the contract suite (design D8).

## 7. Documentation

- [ ] 7.1 Rewrite `docs/hook-delivered-rules.md` for veles's rules, the push proof, the reminder, the helper-agent guard, the known limits and the restart of open sessions; update the short section in `docs/AGENTS.md` and the warning in `docs/opencode-rules.md`.
- [ ] 7.2 Update `docs/verify.md`, with the known limits of the spec, and `docs/ci.md`, `docs/agent-guidance.md`, `docs/openspec-workflow.md`, `docs/superspec-workflow.md`, `scripts/AGENTS.md` and `CONTRIBUTING.md` where they describe the old engine, hook mode or push command.
- [ ] 7.3 Search the repository for the removed names and commands outside `openspec/changes/archive/`; only text that states the history may remain. The main specs change at the closeout.

## 8. Live acceptance

- [ ] 8.1 Run the seven outcomes of "End-to-end verification and ship condition" in a fresh Claude Code session; record the version, the hook call time and each result.
- [ ] 8.2 Run the same outcomes in a fresh OpenCode session, `run --standalone` included. If a behaviour does not work, stop and ask the owner.
- [ ] 8.3 Write the verified tools and versions, and every outcome that could not be verified, into `docs/hook-delivered-rules.md`.

## 9. Closeout

- [ ] 9.1 Prepare the pull request text: the result of every live outcome with tool versions, everything not verified, the accepted differences of design D4, the request to restart open sessions, and that no product behaviour changed, so no device run applies.
- [ ] 9.2 Record in `apply.md` for the spec sync at archive: the Purpose texts of `hooked-rule-delivery`, `verification-stop-hook` and `affected-node-verification` still describe the deleted engine and hook mode, and are rewritten together with the sync of the deltas.
- [ ] 9.3 On the finished implementation, run `node .agents/harness/verify-gate/cli.mjs run task-end` on a clean commit; it passes. Every later commit, receipts included, makes that proof stale, so the command runs again after the last commit before each push.
