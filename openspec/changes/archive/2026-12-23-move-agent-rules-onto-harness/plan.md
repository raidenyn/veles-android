# Move Agent Rules onto the Harness: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace veles's Python rule engine, its OpenCode plugin, its hook mode and its branch pass with the harness
tools `rule-engine`, `hooked-rules` and `superspec-guards` and a two-level verify gate.

**Architecture:** The harness hook runtime becomes the only hook on Claude Code and OpenCode. veles keeps its rule files,
the task gate in `scripts/verify.py` and a thin `scripts/verify_gate.py` with a turn-end mode and a push mode. The switch
is one commit; the old code is deleted only after a real run has proven the new gate.

**Tech Stack:** Node 24+ (CI pins 26.8.1), Python 3.8+ standard library with `unittest`, `node --test`, GitHub Actions.

**Spec:** `design.md` and `specs/` in this directory. Task numbers below match `tasks.md`.

## Global Constraints

- Harness release v5.0.1, the tag `dist-v5.0.1` of the harness repository (commit `a06509308b49`). `BUNDLE` below is the
  path of `skills/harness-setup/assets` in a checkout of that tag kept outside this repository.
- Versions: `rule-engine` 0.1.0, `hooked-rules` 0.19.0, `superspec-guards` 0.1.0. The four installed tools do not change.
- Never edit a file under `.agents/harness/`. A defect there is reported upstream.
- Python stays 3.8 compatible and standard library only. No new npm dependency.
- Tests never sleep or read the clock. At most four Node processes run at a time.
- `AGENTS.md` stays at 40 lines. A rule body stays at or under 4,096 bytes.
- A test is deleted only with the code it covers. A test of kept code is rewritten to reach it another way.
- Commit subjects are Conventional Commits; messages end with the session's `Co-Authored-By` line. Never skip a hook.
- No push before group 9. Texts with gated commands are written with the edit tools, not through a shell heredoc: the
  old engine matches them there.

## Review Focus

Inputs the specs imply but do not spell out, each pinned by a test in the named task:

1. A file name with a space or a non-ASCII letter makes the checkout dirty: the push check still refuses it (2.1).
2. `git status` itself fails: the push check fails and never treats the checkout as clean (2.1).
3. `.agents/harness.json` is missing, broken, or lacks a level: the script uses the limits of design D1 (2.1, 3.2).
4. A gated command after `&&`, in a second line or inside `$( … )`: denied (3.5).
5. A rule file with CRLF line endings: it still loads and its pointer is current (3.5).

---

## 1. Shared helpers

### Task 1.1: `scripts/checkout.py`

**Files:** create `scripts/checkout.py`, `scripts/tests/test_checkout.py`; modify `scripts/verify.py` (imports; lines
203, 3164, 3169, 4763), `scripts/tests/test_verify_py38.py` (`SOURCES`), `scripts/tests/test_verify_hook.py` (line 560:
`verify.checkout.CheckoutError`).

**Interfaces — produces:** `discover_checkout(cwd) -> Optional[Tuple[str, str]]`, `CheckoutError`,
`FileLock(path, sleep=…, …)`, `LockTimeout`, `GIT_SELECTION_VARIABLES`, `GIT_TIMEOUT_SECONDS`,
`NON_CHECKOUT_DIAGNOSTICS`, `LOCK_RETRY_SECONDS`, with the signatures they have in `scripts/agent_rules.py`.

- [ ] **Step 1:** Copy `CheckoutForTest`, `FileLockTest` and the `discover_checkout` cases of `DiscoveryFailureTest` from
  `test_agent_rules.py` to `test_checkout.py`, importing from `checkout`. Run
  `python3 -I -m unittest discover -s scripts/tests -p test_checkout.py`; it fails on the import. Cases that only
  test the engine's reaction stay behind.
- [ ] **Step 2:** Copy the names above, with the private helpers they call, into `checkout.py`. The run passes.
- [ ] **Step 3:** Make `verify.py` use `checkout` in place of `agent_rules`; `grep -n agent_rules scripts/verify.py` finds
  nothing. Add `checkout.py` and `test_checkout.py` to `SOURCES`.
- [ ] **Step 4:** `python3 -I -m unittest discover -s scripts/tests -p 'test_verify*.py'` passes. The old engine is
  unchanged.
- [ ] **Step 5:** Commit: `chore(scripts): share the checkout and lock helpers`.

## 2. Push check

### Task 2.1: `verify_gate.py --push`

**Files:** modify `scripts/verify_gate.py`, `scripts/tests/test_verify_gate.py`.

**Interfaces — produces:**

- `DIRTY = "verify: the push check needs a clean checkout; commit or remove the changes, then run it again"`
- `level_timeout_seconds(level, path=HARNESS_JSON) -> int`: `gates.<level>.timeoutSeconds`, else
  `{"turn-end": 1740, "task-end": 3600}[level]`; also for a value that is not a positive number.
- `push_run(verify, ctx, budget, clean=tree_clean) -> int`
- `main(argv=None, env=None) -> int`: `[]` is the turn-end mode, `["--push"]` the push mode, anything else prints a usage
  line to stderr and returns 2.

- [ ] **Step 1:** Add class `PushRun` with the module's fakes:
  - `test_a_dirty_checkout_is_refused_before_any_run`: returns 2, logs exactly `DIRTY`, `run_gate` is not called.
  - `test_a_clean_checkout_runs_without_remembered_passes`: one `run_gate("task", None, …, use_passes=False)` call,
    `ctx.deadline` is the start plus the budget, returns 0.
  - `test_a_tree_that_becomes_dirty_during_the_wait_is_refused`: the lock is held once, the second `clean` answer is
    False; returns 2 with `DIRTY`.
  - `test_a_lock_held_past_half_of_the_budget_fails`, `test_a_run_cut_short_fails`,
    `test_an_unexpected_not_run_fails`: each returns 2.
  - `test_a_failure_returns_1`.
  - `test_a_timeout_names_the_steps`, for both modes: the output names the timed-out step, a finished one with `OK` and
    one as `not reached`.

  Add to `Settings`: `test_level_timeouts_fall_back_to_the_defaults` (missing file, invalid JSON, no `gates`, 0, true,
  a string) and `test_the_push_budget`: `main(["--push"])` passes `3600 - 1740 - 60 == 1800`. Add to `Main`:
  `test_an_unknown_argument_exits_2`; the existing calls `main({…})` become `main([], {…})`. In a real temporary repository, `test_tree_clean_with_odd_names`: an untracked
  `a b.txt` and an untracked `ä.txt` each give False, and so does a directory that is no repository.
- [ ] **Step 2:** Run `python3 -I -m unittest discover -s scripts/tests -p test_verify_gate.py`; the new tests fail.
- [ ] **Step 3:** Implement. `full_run` and `push_run` share one helper for the wait, the rendering and the exit code;
  only the clean check, the deadline and `use_passes` differ. For a timeout and for an incomplete run the helper also
  prints the line of `verify._step_progress` with the finished, cut-off and not reached steps, which only the hook mode
  prints today. The edit lint and `gate_timeout_seconds` stay.
- [ ] **Step 4:** The run passes. By hand, with an untracked file present, `python3 -I scripts/verify_gate.py --push`
  prints `DIRTY` and exits 2.
- [ ] **Step 5:** Commit: `chore(scripts): add the push check to the verify gate command`.

## 3. The switch, in one commit

Tasks 3.1 to 3.6 leave the tree uncommitted. Each ends with its own tests passing; 3.7 runs everything and commits.
From 3.4 on, the settings file no longer names the old engine, while this session may still call it: do not delete
`scripts/agent_rules.py` here.

Do 3.1 to 3.6 in one turn and tick them together at 3.7, because a ticked task and a turn end start this session's own
gate. Two failures are expected in between and are not to be fixed on their own: `EditFilesConfig` with
`KeyError: 'editFiles'` between 3.1 and 3.2, and `unknown proof predicate 'verify-task-end-pass'` from the agent-file check
between 3.3 and 3.4.

### Task 3.1: Install the tools

**Files:** `.agents/harness/**` and `lock.json` (written by the tools); `.agents/harness.json`;
`docs/checks/test_check_agent_files.py` (`test_harness_settings_are_exact`).

- [ ] **Step 1:** Extend `test_harness_settings_are_exact` with the `rule-engine` and `verify-gate` sections of design D1.
  Run `python3 -m unittest discover -s docs/checks -p test_check_agent_files.py -k harness_settings`; it fails.
- [ ] **Step 2:** Run `node BUNDLE/<tool>/cli.mjs install --repo .` for `rule-engine`, `hooked-rules`, `superspec-guards`
  in this order.
- [ ] **Step 3:** Write the two sections of D1 with their exact values; the old `verify-gate` keys `command`,
  `editFiles` and `timeoutSeconds` go.
- [ ] **Step 4:** The test passes, and `node .agents/harness/<tool>/cli.mjs check` exits 0 for `hook-runtime`,
  `verify-gate`, `hooked-rules` and `superspec-guards`. `rule-engine check` may still fail until 3.3.

### Task 3.2: The turn-end command

**Files:** `scripts/verify_gate.py`, `scripts/tests/test_verify_gate.py`.

- [ ] **Step 1:** Change `FullRun`: `test_a_clean_tree_reads_passes_under_a_deadline_too` replaces
  `test_a_clean_tree_is_the_plain_run_with_no_deadline`, with `use_passes=True` and a deadline of 1,740 less 60 seconds.
  Delete `test_a_clean_tree_already_proven_runs_nothing`, `test_a_proof_check_that_raises_is_no_proof` and the classes
  `EditChecks`, `EditFilesConfig`, `Lint`, `Shells`, with the edit case of `Main`. Add
  `test_an_edit_trigger_has_no_special_mode`: `VERIFY_TRIGGER=edit` runs the task gate. Rewrite
  `test_the_tree_is_read_again_after_the_wait`: the lock is held once and a second `run_gate` call follows the wait.
  Delete the two `gate_timeout_seconds` tests of `Settings`, the `branch_pass` fake and the `branch_pass` assertion of
  `RealModule`. The run fails.
- [ ] **Step 2:** Delete `edit_checks`, `edit_globs`, `lint`, `shell_of`, `vendored`, `_npm_package`, the in-process
  checks, `proof_covers_head`, `gate_timeout_seconds` and their constants. Both modes use `level_timeout_seconds`.
  Rewrite the module docstring for the two modes.
- [ ] **Step 3:** The run passes.

### Task 3.3: Rules and pointer block

**Files:** `.agents/hooked-rules/*.md`, `AGENTS.md`.

- [ ] **Step 1:** Remove every `opsx:` entry from the five rules.
- [ ] **Step 2:** In `repo-pre-push-checks.md` set `requires: ["verify-task-end-pass"]` in the file's list form. `gates`,
  `commands` and both `exempt` patterns stay byte for byte. Pointer:

  > `git push` is denied until `node .agents/harness/verify-gate/cli.mjs run task-end` passed for HEAD; delivered at
  > `openspec instructions finalize` and at a denied push; read this file then if it was not.

  Body, in this order: commit everything first, new files included; run the command in the background and wait, because it
  can take many minutes; do not edit, commit, push or end the turn while it runs; fix every `FAIL` and unexpected
  `NOT RUN`; push. Then: a new commit, branch or merge base needs a new run; `python3 -I scripts/verify.py` and `--branch`
  are for checking by hand and do not open the gate; CI runs every test.
- [ ] **Step 3:** In `AGENTS.md` drop "Tool and checkout setup: `CONTRIBUTING.md`." and wrap the Rules paragraph to four
  lines. Run `node .agents/harness/rule-engine/cli.mjs pointers`.
- [ ] **Step 4:** `rule-engine check`, `rule-engine pointers --check` and `instruction-files lint` exit 0;
  `wc -l AGENTS.md` prints 40; the block has seven lines, one naming `harness-read-only`.

### Task 3.4: Hook wiring and the agent-file check

**Files:** `.claude/settings.json`, `opencode.json`, `docs/checks/check_agent_files.py`,
`docs/checks/test_check_agent_files.py`.

**Interfaces — produces:** `RUNTIME_HOOKS` as the only hook table: `PreToolUse` 30, `PostToolUse` 1800,
`PostToolUseFailure` 1800, `UserPromptSubmit` 10, `PreCompact` 10, `Stop` 1800, `SubagentStop` 1800, `SessionStart` 10.

- [ ] **Step 1:** Change the tests. The valid fixture holds the runtime entry alone on all eight events and two plugins.
  Failing cases, each naming the event: an event is missing; a second entry (the former `agent_rules.py` command); a
  second command; a matcher; another key; another timeout; `disableAllHooks` true; the runtime file is missing. For
  OpenCode: the runtime plugin is missing; `./scripts/opencode-hooked-rules` is present. Keep the cases on duplicate
  keys, encodings and symlinks. A hooked rule with a bad scope or in a subfolder still fails.
- [ ] **Step 2:** Delete the tests of the rule grammar, stop predicates, byte budget, pointer block and engine import;
  `rule-engine` tests these upstream.
- [ ] **Step 3:** In the script delete `ENGINE_FILE`, `ENGINE_NAMES`, `BUDGET_COMMANDS`, the pointer constants,
  `_load_engine` and its error, `check_pointer_block`, `check_stop_predicates`, `check_budget`, the engine's hook table
  and the local plugin. The CODEOWNERS patterns of the two old files stay until 5.1.
- [ ] **Step 4:** Remove the engine entries from `.claude/settings.json` and the local plugin from `opencode.json`.
- [ ] **Step 5:** `python3 -m unittest discover -s docs/checks -p test_check_agent_files.py` passes and
  `python3 docs/checks/check_agent_files.py --root .` exits 0.

### Task 3.5: Tests of veles's rules

**Files:** create `scripts/hooked-rules.test.mjs`; modify `scripts/tests/test_agent_rules.py` (delete
`RealRepoRuleTest` and any other test there that reads the real rules, settings or `AGENTS.md`).

**Approach:** one temporary git repository per test file run, made with `mkdtemp`; `.agents/` is copied into it. The
settings are the real ones except the two gate commands, which become `sh -c` stand-ins that append to a file under an
ignored `build/` and fail when a file `bad` exists. `origin/master` is a local ref. The environment drops every `GIT_*`
and `CLAUDE*` variable and points `HOME` and the git configuration into the temporary folder. A helper
`hook(event, session, fields)` starts `claude.mjs` with the event on stdin; `inParallel(cases, 4, fn)` bounds the
processes. Each case has its own session id. Cases that change the repository run one after another.

- [ ] **Step 1:** Write the tests:
  - `push forms`: the 7 exempt forms pass and the 17 gated forms are denied with the whole rule text and
    `verify-task-end-pass: no task-end pass`. Exempt: `git push origin --delete feat`, `git push --delete origin feat`,
    `git push -d origin feat`, `git push origin -d feat`, `git push origin :feat`, `git push origin +:feat`,
    `git push origin :a :b`. Gated: `git push`, `git push origin feat`, `git push --tags`, `git -C dir push origin x`,
    `git push origin feat :old`, `git push origin feat && git branch -d tmp`, `git push origin feat; echo -d`,
    `git push origin feat 2>&1`, `git push  origin feat # wip`, `git push origin feat # -d`,
    `git push origin feat # --delete`, `git push # :x`, `git push -f # :wip`, `GIT_TRACE=1 git push origin feat`,
    `git push origin feat -o -d`, `git push origin feat > -d`, `echo $(git push origin feat) -d`.
  - `out-of-scope and quoted forms`: `bash -c "git push origin feat"`, `"git" push`, `bash -c "git commit -m x"`,
    `"git" commit -m x`, `git log --grep "git commit"` and a heredoc whose body has the words pass.
  - `commit and pull request forms`: the ten forms of the spec scenario "Matched forms", and a commit in the second line
    of a command, are denied with the type guide; `gh pr create` also with the real-device rule.
  - `block once`: retry with another message passes; commit, pull request, commit gives denied, denied, passed; a
    subagent (`agent_id`) is denied after its parent received the rule; after `PreCompact` and `SessionStart` with
    source `compact` the gate denies again.
  - `moments`: a table with every row of the spec's "Moments"; the set of delivered rules is exact and each whole body
    is in the text. The three forms of a skill moment; a failed command delivers nothing; the same trigger twice delivers
    once; another trigger delivers again.
  - `push proof`: denied without a run; after `run turn-end` alone; after `run task-end` allowed; after a new commit
    `HEAD changed`; with an untracked file `dirty checkout`; on a new branch at the same HEAD and after `origin/master`
    moved `verification inputs changed`; after a failing `task-end` denied.
  - `finalize reminder`: a table over veles's receipts as the spec's "Stop gate" lists them, with iteration lines with
    and without backticks and a running background subagent.
  - `read-only copies`: an edit of `.agents/harness/lock.json` is denied twice; `.agents/harness.json` is not.
  - `texts`: the type guide lists exactly the 11 types of the `commits` settings and names the `!` rule and
    `BREAKING CHANGE:`; the push rule and its pointer name the command; no rule names `opsx:`.
  - `CRLF`: with every rule file rewritten to CRLF, `rule-engine check` and `pointers --check` pass.
- [ ] **Step 2:** Run `node --test scripts/hooked-rules.test.mjs`; it passes in under 90 seconds. Prove that it can
  fail: temporarily remove one `exempt` pattern, one moment and the `requires` line; each makes its test fail.
- [ ] **Step 3:** Delete the replaced Python tests.
  `python3 -I -m unittest discover -s scripts/tests -p test_agent_rules.py` passes.

### Task 3.6: Wire the checks

**Files:** `.github/workflows/check-tooling.yml`, `.github/workflows/check-docs.yml`, `.github/components.json`,
`scripts/verify-commands.json`, `verify/test/workflow-contracts.test.mjs`, `scripts/tests/test_components.py`.

- [ ] **Step 1:** Change the tests first:
  - Contract suite: the tooling job must have a `check` step for each of the seven locked tools (it reads the lock, so
    this fails already) and the step `node --test scripts/hooked-rules.test.mjs`; the docs job must run
    `rule-engine check` and `rule-engine pointers --check` as unskippable steps after the pinned Node. Each has a
    removal and a `continue-on-error` mutation, as the neighbours have.
  - `test_components.py`: `.agents/hooked-rules/repo-commit-types.md` leaves `test_docs_only_change_selects_only_docs`;
    new `test_hooked_rule_and_engine_copy_select_docs_and_tooling` for that file and
    `.agents/harness/rule-engine/handler.mjs`.
- [ ] **Step 2:** Add the steps, and `.agents/hooked-rules/` to the tooling node's `ci-paths`. In the table add the
  checks `docs.rule-engine` and `docs.pointers`, and the test `tooling.hooked-rules-behaviour` with inputs `.agents/`
  and `scripts/hooked-rules.test.mjs`; all three require `harness.node`. The old plugin's step and entry stay until 5.1.
- [ ] **Step 3:** `node --test verify/test/workflow-contracts.test.mjs`, `test_components.py`, `test_verify_table.py` and
  `docs/checks/test_verify_table.py` pass.

### Task 3.7: Run everything and commit

- [ ] **Step 1:** Run all of `scripts/tests`, `docs/checks`, `verify/test`, `scripts/hooked-rules.test.mjs`,
  `scripts/opencode-hooked-rules/index.test.mjs`, the four commands of the agent-file check and every tool's `check`.
  All pass.
- [ ] **Step 2:** One commit: `chore(agents): move the hook-delivered rules onto the harness`.

## 4. Proof that the new gate works

### Task 4.1: The old hook is out of this session

- [ ] **Step 1:** Run any harmless shell call. If its result carries `Rule hooks failed: read the hooked rules listed in
  AGENTS.md`, the old hook is still active: it cannot read the new proof name and lets everything pass. Stop, ask the
  owner to restart the session, and do not go on to group 5. A push or commit that passes proves nothing here.
- [ ] **Step 2:** The new engine is active: read `.agents/harness/lock.json`, then try to edit it with the edit tool. The denial
  carries the `harness-read-only` text ("is an installed release of the harness tools"). If the edit goes through, restore
  the file and stop.

### Task 4.2: A real push check

- [ ] **Step 1:** Make a throwaway clone in the scratch folder with this branch's commits and `origin/master` set to the
  real merge base. Prepare its tools as `CONTRIBUTING.md` says. Commit one harmless comment in a Kotlin file of
  `android/`, a Rust file of `rust/` and a TypeScript file of `web-extension/`.
- [ ] **Step 2:** Run `node .agents/harness/verify-gate/cli.mjs run task-end` there, in the background, with no other
  heavy work running. Expect exit 0, and `verify.py --list` to name the three nodes.
- [ ] **Step 3:** Send a push event for the clone to `.agents/harness/hook-runtime/claude.mjs`: it is not denied, which
  confirms the proof for HEAD. Record both durations. If the run records nothing or fails, stop before group 5, find the cause and report it.

## 5. Remove the old engine

### Task 5.1: Engine and plugin

**Files:** delete `scripts/agent_rules.py`, `scripts/tests/test_agent_rules.py`, `scripts/opencode-hooked-rules/`; modify
`.github/CODEOWNERS`, `.github/components.json`, `.github/workflows/check-tooling.yml`, `scripts/verify-commands.json`,
`docs/checks/check_agent_files.py` (`CODEOWNER_PATTERNS`, `CODEOWNER_SAMPLE_PATHS`) and its tests,
`scripts/tests/test_components.py`, `verify/test/workflow-contracts.test.mjs`.

- [ ] **Step 1:** Check that every class of `test_agent_rules.py` covers only deleted code. Name the exceptions in the
  report; `test_checkout.py` holds the kept ones.
- [ ] **Step 2:** Delete the files with their lines, overrides, entry `tooling.hooked-rules-test` and CI step. In the
  tests delete `test_engine_only_selects_tooling_docs`, `test_each_plugin_file_selects_tooling_docs`,
  `test_engine_tests_stay_tooling_only` and the two CODEOWNERS cases of the old files.
- [ ] **Step 3:** The suites of 3.7 pass without the plugin's. `git grep -n "agent_rules\|opencode-hooked-rules"` outside
  `openspec/`, the documentation pages and the evidence logs finds only `scripts/branch_pass.py`, which goes in 5.2, and
  the rejected values in the agent-file check's tests.
- [ ] **Step 4:** Commit: `chore(agents): remove the python rule engine and its opencode plugin`.

### Task 5.2: Hook mode and branch pass

**Files:** delete `scripts/branch_pass.py`, `scripts/tests/test_branch_pass.py`, `scripts/tests/test_verify_hook.py`;
modify `scripts/verify.py`, `scripts/tests/test_verify.py`, `test_verify_run.py`, `test_verify_fingerprint.py`,
`test_verify_py38.py`, `verifyfake.py`.

- [ ] **Step 1:** Before deleting `test_verify_hook.py`, move the tests that cover kept code to `test_verify_run.py`,
  driven through `run_gate(..., use_passes=True)` with `ctx.deadline`: a command over the budget is cut off and named;
  the deadline between two steps, before a node and across every node gives an incomplete result; a failure wins over an
  incomplete run; orphans are cleaned before planning; a concurrent run is contention and no pass; a mixed run lists
  remembered nodes; a missing tool names its fix. The assertions on finished and not reached steps stay. They pass
  before the deletion.
- [ ] **Step 2:** Add to `test_verify.py`: `test_hook_option_is_a_usage_error` (`--hook claude` exits 2), and
  `test_a_manual_run_writes_no_proof` (after a complete task run and a complete `--branch` run the git common directory
  and `build/verify/` hold no `branch-pass.json`).
- [ ] **Step 3:** Delete in `verify.py`: the four options, `_hook_mode`, `_hook_requested`, `launcher`, `_watch`, `gate`,
  the state, admission and answer classes, `StateLock`, the `HOOK_*` constants, `_branch_pass_complete`,
  `_write_branch_pass` and the import of `branch_pass`. Delete the tests of `_branch_pass_complete` and of the record.
  `_step_progress` and its labels `HOOK_STEP_LABELS`, renamed to `STEP_LABELS`, stay, because `verify_gate.py` uses them. In the tests delete
  `StateLockTest` and the assertions on the record, and the `branch_pass` import and patch of each fixture. Keep
  `test_task_branch_only_note_writes_record` without its record assertion, as `test_a_branch_only_note_still_exits_0`.
  No name without a caller is left.
- [ ] **Step 4:** All of `scripts/tests` passes. `python3 -I scripts/verify.py --list` names the same nodes and step ids as
  before the task; only the deleted test files are missing from the targets.
- [ ] **Step 5:** Commit: `chore(scripts): remove the verify hook mode and the branch pass`.

## 6. PR title

### Task 6.1: One validator

**Files:** `.github/workflows/pr-title.yml`, `verify/test/workflow-contracts.test.mjs`.

- [ ] **Step 1:** `PR_TITLE_SCRIPT` becomes the message lines and
  `node .agents/harness/commits/cli.mjs lint --title "$message"`, without a condition. Add the mutation
  `a second validator branch`, which puts the old `if … else … fi` back. The script test gets
  `a base without the tool fails` in place of the stand-in `commitlint.py`. Remove the three mutations that match only the
  old branch: `title only in the older branch`, `silent pass without a validator` and
  `git-generated accepted by the older validator`. The suite fails.
- [ ] **Step 2:** Change the workflow and its header comment. The suite passes.
- [ ] **Step 3:** Commit: `ci: always check pull request titles with the harness tool`.

## 7. Documentation

### Task 7.1: Rules and hooks

**Files:** `docs/hook-delivered-rules.md`, `docs/AGENTS.md`, `docs/opencode-rules.md`.

- [ ] **Step 1:** Rewrite `docs/hook-delivered-rules.md` with these parts, linking to the tools' skills for the rest:
  adding a rule and regenerating the block; moments and gates of the six rules; the push proof and its messages; the
  finalize reminder; the helper-agent guard (which agents are writers, which are free, its deny texts, wait for the
  running one, no switch); forms out of scope; when a push passes unchecked; sessions restart after a wiring change; old
  state files that can be deleted; verified tools and versions (filled in 8.3).
- [ ] **Step 2:** Update the short section of `docs/AGENTS.md` and the warning in `docs/opencode-rules.md`.

### Task 7.2: Verify, CI and workflow pages

**Files:** `docs/verify.md`, `docs/ci.md`, `docs/agent-guidance.md`, `docs/openspec-workflow.md`,
`docs/superspec-workflow.md`, `scripts/AGENTS.md`, `CONTRIBUTING.md`.

- [ ] **Step 1:** `docs/verify.md`: the two levels, the push command, what starts a run, the block limits, and every limit
  the spec lists with its workaround, ignored files among them.
- [ ] **Step 2:** The other pages: replace the old engine, hook mode and push command.

### Task 7.3: No stale names

- [ ] **Step 1:** `git grep -nE "agent_rules|branch_pass|branch[- ]pass|opencode-hooked-rules|--hook |editFiles|opsx:"`
  outside `openspec/`, `.agents/harness/` and the evidence logs: each hit is history or a rejected test value.
- [ ] **Step 2:** The agent-file check, `docs/checks` suites and `check_site.py` pass. One commit for group 7:
  `docs(agents): describe the harness rules and the push check`.

## 8. Live acceptance

### Task 8.1: Claude Code

- [ ] **Step 1:** In a throwaway clone with a local bare remote, start fresh non-interactive sessions that carry out the
  seven outcomes of the spec. Judge each outcome by the transcript, the gate's records and the bare remote's refs, not by
  the model's words. The product checks may be stand-ins here; 4.2 ran the real ones.
- [ ] **Step 2:** Record the version, the time of a hook call and a table with one line per outcome.

### Task 8.2: OpenCode

- [ ] **Step 1:** The same in OpenCode, also with `run --standalone`. A behaviour that does not work: stop and ask the
  owner whether OpenCode is pointer-only or the change is held.

### Task 8.3: Record

- [ ] **Step 1:** Write versions, date and unverified outcomes into `docs/hook-delivered-rules.md`. Commit:
  `docs(agents): record the verified hosts of the harness rules`.

## 9. Closeout

### Task 9.1: Pull request text

- [ ] **Step 1:** Prepare it in the scratch folder: what changed, the tables of 8.1 and 8.2, the durations of 4.2, the
  accepted differences of design D4, "restart open agent sessions after you update", that no product behaviour changed,
  and the follow-ups. It closes no issue.

### Task 9.2: Purpose texts

- [ ] **Step 1:** Write the replacement Purpose paragraphs of the three capabilities into `apply.md`, ready for the sync.

### Task 9.3: Push check

- [ ] **Step 1:** Commit everything. Run `node .agents/harness/verify-gate/cli.mjs run task-end`; it exits 0. Repeat it
  after the last commit before each push.
