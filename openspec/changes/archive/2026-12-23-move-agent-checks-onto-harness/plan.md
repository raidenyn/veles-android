# Move Agent Checks onto the Harness: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan
> task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Update the two installed harness tools and replace veles's commit validator and the generic half of its
agent-file check with the harness tools `commits` and `instruction-files`, with no rule or limit changed.

**Architecture:** The tools are hash-locked Node copies under `.agents/harness/`, configured in `.agents/harness.json`.
Three callers (git hook, `pr-title`, `commit-guard`) switch to `commits`; `docs / agent-files` and the local gate run
`instruction-files lint` next to a trimmed `check_agent_files.py`. Each replacement is wired and tested before its old
check is deleted.

**Tech Stack:** Node 24+ (CI pins 26.8.1), Python 3.8+ standard library with `unittest`, `node --test`, GitHub Actions.

**Spec:** `design.md` and `specs/` in this directory. Task numbers below match `tasks.md`.

## Global Constraints

- Harness release v5.0.1, the tag `dist-v5.0.1` of the harness repository (commit `a06509308b49`). `BUNDLE` below is
  the path of `skills/harness-setup/assets` in a checkout of that tag kept outside this repository.
- Never edit a file under `.agents/harness/`. A defect there is reported upstream.
- Versions: `hook-runtime` 0.11.0, `verify-gate` 0.9.1, `commits` 0.2.0, `instruction-files` 0.1.1.
- Pinned Node in CI, always these three lines:
  ```yaml
      - uses: actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6
        with:
          node-version: '26.8.1'
  ```
- Python stays 3.8 compatible and standard library only. `docs/checks/` starts no process but `git` (offline guard).
- Tests never sleep or read the clock. A case that starts Node runs in a `ThreadPoolExecutor(4)`.
- Every `AGENTS.md` stays at or under 40 lines.
- Commit subjects are Conventional Commits; messages end with the session's `Co-Authored-By` line. Never skip a hook.
- The verify gate stays in its one-command form. `verify.py --hook`, `branch_pass.py` and `agent_rules.py` behave as
  before; only a docstring of `agent_rules.py` changes.

## Review Focus

Inputs the specs imply but do not spell out, each pinned by a test in the named task:

1. A real commit in a linked worktree, where git passes an absolute message path: accepted or rejected as in the main
   checkout (2.3).
2. A pull request title that looks like an option (`--help`, `--repo x`): judged as text and rejected (2.2).
3. Non-ASCII titles: 100 characters are counted as characters, not bytes or UTF-16 units (2.2).
4. Shell syntax in a title or body: nothing is executed (2.4).
5. An untracked `CLAUDE.md` is reported, one in an ignored folder is not (3.2).

---

## 1. Update the installed harness tools

### Task 1.1: Update `hook-runtime` and `verify-gate`

**Files:** `.agents/harness/**` and `.claude/settings.json` (written by the tools);
`docs/checks/check_agent_files.py` (`RUNTIME_HOOKS`); `docs/checks/test_check_agent_files.py` (`RUNTIME_TIMEOUTS`).

- [ ] **Step 1:** In `test_check_agent_files.py` change `RUNTIME_TIMEOUTS["PreToolUse"]` from 10 to 30. Run
  `python3 -m unittest discover -s docs/checks -p 'test_check_agent_files.py' -k constants -k hooks`; expect
  `test_constants_are_exact` and the hook-wiring tests to fail, because the fixture uses the same table.
- [ ] **Step 2:** Change `("PreToolUse", 10)` to `("PreToolUse", 30)` in `RUNTIME_HOOKS`. The same run passes.
- [ ] **Step 3:** Run `node BUNDLE/hook-runtime/cli.mjs update --repo .`, then
  `node BUNDLE/verify-gate/cli.mjs update --repo .`. Expect `git diff .claude/settings.json` to show only the
  `PreToolUse` timeout of the runtime entry, 10 to 30, and `opencode.json` unchanged.
- [ ] **Step 4:** `node .agents/harness/hook-runtime/cli.mjs check`, the same for `verify-gate`, and
  `python3 docs/checks/check_agent_files.py --root .` all exit 0.
- [ ] **Step 5:** Commit: `chore(agents): update the harness hook runtime and verify gate`.

### Task 1.2: See the gate work live

**Files:** `docs/verify.md` (section "The verify gate").

- [ ] **Step 1:** With the edit tool, create a scratch file `scripts/zz_gate_probe.py` holding `def broken(:`. Expect
  the tool result to carry `verify: … failed after the edit of scripts/zz_gate_probe.py`. Delete the file.
- [ ] **Step 2:** Tick this task's box in `tasks.md` with the edit tool. Expect a full run (its record appears under
  `.git`'s `agent-harness/verify-gate/`), and no output on a pass.
- [ ] **Step 3:** At the next turn end, expect the gate to have run: `node .agents/harness/verify-gate/cli.mjs run`
  then answers that nothing changed.
- [ ] **Step 4:** Record the three observations for `verify.md`. If a hook did not fire, stop and report it; do not
  work around it.
- [ ] **Step 5:** In `docs/verify.md` say that an agent that edited no file gets a notice instead of a block. Commit:
  `docs(verify): describe the updated verify gate`.

## 2. Commit message checks

### Task 2.1: The Node 24 requirement

**Files:** `scripts/verify-commands.json`; `scripts/tests/test_verify.py`.

**Interfaces — produces:** the requirement name `harness.node`, used by 3.4.

- [ ] **Step 1:** In `test_verify.py` change the `machine()` answer for `("node", "--version")` to `v26.8.1`. Add
  `test_node_22_only_stops_the_harness_entries` to the same class as `test_branch_gate_runs_every_linux_test`: with
  the answer `v22.1.0`, `main(["--branch"], …)` on `TOOLING` returns 2, does not run `["./gradlew", "scriptsTest"]`,
  still runs `["node", "--test", "scripts/check-mac-comparisons.test.mjs"]`, and logs `Install Node 24 or newer`;
  `main([], …)` on `EXT_CONFIG` returns 0. Run `python3 -I -m unittest discover -s scripts/tests -p test_verify.py`;
  the new test fails.
- [ ] **Step 2:** Add after `node` in `requirements`:
  ```json
    "harness.node": {
      "kind": "tool",
      "resolver": "path-tool",
      "args": {"program": "node", "version_cmd": ["node", "--version"], "min": "24"},
      "fix": "Install Node 24 or newer (the agent harness tools need it) and put it on PATH, or run `python3 -I scripts/verify.py config set path_prepend <node bin>`."
    },
  ```
  `tooling.scripts-test` requires `["java-home", "python", "harness.node"]`; `tooling.verify-tests` requires
  `["harness.node", "verify.node-modules"]`. `node` itself does not change.
- [ ] **Step 3:** The same run passes, and so do `test_verify_table.py` and
  `python3 docs/checks/check_agent_files.py --root .`.
- [ ] **Step 4:** Commit: `chore(scripts): require node 24 for the harness tool suites`.

### Task 2.2: Install `commits` and pin its behaviour

**Files:** `.agents/harness/commits/**`, `.agents/harness/lock.json`, `.agents/harness.json`; create
`scripts/tests/test_commit_settings.py`.

**Interfaces — produces:** `node .agents/harness/commits/cli.mjs lint (--file PATH | --title TEXT)`: exit 0 valid,
1 invalid with reasons, 2 usage. `commits.types` in `.agents/harness.json` is the list of the 11 types.

- [ ] **Step 1:** `node BUNDLE/commits/cli.mjs install --repo .`, then replace the empty section with the exact JSON of
  design D2, in that key order. `node .agents/harness/commits/cli.mjs check` exits 0.
- [ ] **Step 2:** Write `test_commit_settings.py`: a helper `lint(mode, message) -> (code, output)` that runs the CLI in
  the repository, writing the message as bytes to a temporary file for `file`. It sets `GIT_CONFIG_GLOBAL=os.devnull` and
  `GIT_CONFIG_NOSYSTEM=1`, because the file mode reads git's `core.commentChar`. Cases:

  | Test | Mode | Messages |
  |---|---|---|
  | `test_both_modes_agree_on_ordinary_messages`, accepted | both | `feat(android): add auto-copy toggle`; `fix(native-bridge/host): a`; `fix: a\n\nbody`; `fix: a\r\n\r\nbody\r\n`, also with the last line `# Please enter the commit message\r\n`; `feat(protocol)!: v2\n\nBREAKING CHANGE: x`; `fix: ` + 95 `x`, alone and with ` (#123)`; `feat: a (#12)`; `feat: ` + 94 `é`; `feat: ` + 94 `😀` |
  | the same test, rejected, with this text in the output | both | `OTP-26: add auto-copy toggle` (`type`); `Update installer (#12)` (`type`); `--repo x` (`type`); `--help` (`type`); `fix: a\nbody` (`blank`); `feat(protocol): v2\n\nBREAKING CHANGE: x`, the same with `BREAKING-CHANGE:`, and `feat: a\r\n\r\nBREAKING CHANGE: x\r\n` (`!`); `fix: ` + 96 `x`, alone and with ` (#123)` (`101`); `feat: ` + 95 `é` (`101`); `fix: ` + 95 `x` + ` (#1) (#123)` (`105`); `fix(Android): a`, `fix: `, `feat: (#12)`, `Reapply "feat: a"` (no text asserted) |
  | `test_the_hook_is_more_lenient_than_ci` | file 0, title 1 | `Merge branch 'x'`; `Revert "feat: a"`; `fixup! feat: a`; `squash! feat: a`; `amend! feat: a`; empty; `# only a comment\n`; `\nfix: a`; `# note\nfix: a`; `feat: a`, blank line, the line `# ------------------------ >8 ------------------------`, `BREAKING CHANGE: x` |
  | `test_the_hook_still_judges_what_is_left` | file 1 | `\n\nwip`; `# note\nwip` |
  | `test_every_rejection_gives_a_reason` | title 1, output not blank | `nope` |
  | `test_no_input_is_a_usage_error` | exit 2 | `lint` with no option |

- [ ] **Step 3:** `python3 -I -m unittest discover -s scripts/tests -p test_commit_settings.py` passes. Prove it guards:
  set `headerMax` to 120 locally, see a failure, set it back.
- [ ] **Step 4:** Compare old and new once on the final settings, with a throwaway script outside the repository: at
  least the 34 messages of the earlier run (types, scopes, limits, suffixes, CRLF, git-generated headers, empty,
  non-ASCII, shell syntax) through `commitlint.validate(message)` and `lint --title`. Expect 0 differing verdicts. Keep
  the output for `verify.md`.
- [ ] **Step 5:** Commit: `chore(agents): install the harness commits checker`.

### Task 2.3: The git hook

**Files:** `.githooks/commit-msg` (stays executable); `scripts/tests/test_commit_msg_hook.py`.

- [ ] **Step 1:** Rewrite the test. `run_hook(node, message)` puts only `git` and `node` on `PATH`: `"real"` links the
  real Node, `"old"` is a shell stand-in that exits 1, `None` has none. It asserts that no `python3`, `python` or `py`
  is found on that `PATH`. Tests:
  - `test_accepts_a_valid_message_without_python`: `fix: a thing` exits 0;
  - `test_rejects_a_bad_message_without_python`: `wip`, `not conventional` and a `BREAKING CHANGE:` body without `!`
    exit 1, and the output does not mention Node 24;
  - `test_accepts_git_generated_messages`: Merge, Revert, fixup, squash, amend exit 0;
  - `test_missing_or_old_node_gives_a_clear_message`: `None` and `"old"` exit 1 with `Node 24 or newer` and
    `--no-verify` on stderr;
  - `test_version_probe_needs_major_24`: takes the `ok='…'` line out of the hook and runs it with the real Node after
    `Object.defineProperty(process, 'versions', {value: {node: '<version>'}});` — 22.1.0 and 23.11.0 exit 1, 24.0.0 and
    26.8.1 exit 0;
  - `test_real_commits_in_a_linked_worktree`: a temporary repository with the hook, the `commits` copy and
    `harness.json`, `core.hooksPath` set to `.githooks`, and one linked worktree; in both, a commit `wip` fails and
    `fix: b` succeeds. Isolate git with `GIT_CONFIG_GLOBAL=os.devnull` and `GIT_CONFIG_NOSYSTEM=1`, and drop `GIT_DIR`,
    `GIT_INDEX_FILE` and `GIT_WORK_TREE` from the environment.

  Run it; the tests fail on the Python hook.
- [ ] **Step 2:** Replace the hook with:
  ```sh
  #!/bin/sh
  # Conventional Commits check with the agent harness `commits` tool. Needs Node 24 or newer on PATH.
  root=$(git rev-parse --show-toplevel) || exit 1
  ok='process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'
  if node -e "$ok" >/dev/null 2>&1; then
      exec node "$root/.agents/harness/commits/cli.mjs" lint --file "$1"
  fi
  echo "commit-msg hook needs Node 24 or newer (node) on PATH; install it or run 'git commit --no-verify' to skip the check." >&2
  exit 1
  ```
- [ ] **Step 3:** The tests pass. Commit: `build(scripts): run the commit-msg hook on the harness commits checker`.

### Task 2.4: `pr-title` and `commit-guard`

**Files:** `.github/workflows/pr-title.yml`; `.github/workflows/ci.yml` (job `commit-guard`);
`verify/test/workflow-contracts.test.mjs` (`assertComponentCi`, `assertPrTitleWorkflow` and its test).

**Interfaces — produces, in the contract file, used by 3.4:** `PINNED_NODE_STEP` (the three pinned lines as text) and
`assertPinnedNode(block, name)`, which requires that text and exactly one `setup-node`, with a message containing
`must set up the pinned Node`.

- [ ] **Step 1:** Rewrite the contract. `assertPrTitleWorkflow` keeps the trigger, permission, single job, name, no-`if`,
  base checkout, `env` and no-interpolation assertions, and now also requires:
  - exactly one checkout, and no `pull_request.head`, `github.sha`, `head_ref`, `HEAD_SHA` or `git` command in the job;
  - the pinned Node, and exactly one `run` step;
  - the script of step 3, matched piece by piece (message starts with the title; the body follows after a blank line;
    the tool's branch first, the older validator second);
  - none of `--allow-git-generated`, `--file`, `--range`.

  Add `blockScript(source)`, which returns the dedented text of the one block-scalar `run`. Mutations, each of which
  must be rejected: title interpolated into run; body not validated; body env dropped; title only in the tool branch;
  title only in the older branch; head checkout; validator fetched from the head; second checkout; missing `edited`;
  silent pass without a validator (`else true`); write permission; `lint --file`; `--allow-git-generated` in the older
  branch; Node not set up. (These cover every present mutation; "silent bootstrap" has no counterpart, because the head
  fallback is gone, and "validator fetched from the head" takes its place.)

  In `assertComponentCi` the `commit-guard` block must contain
  `if ! node .agents/harness/commits/cli.mjs lint --title "$message"; then`, pass `assertPinnedNode`, and contain
  neither `commitlint` nor `lint --file`/`lint --range`.
- [ ] **Step 2:** Add the test `the pr-title script judges title and body with whichever validator the base commit has`.
  It runs the workflow's own script with `bash -e -c` and `PR_TITLE`/`PR_BODY` in the environment, in three temporary
  folders:
  - **with the tool** (copies of `.agents/harness/commits` and `.agents/harness.json`): exit 0 for
    `fix(installer): handle missing registry key`; `feat(protocol)!: v2 frames` with a `BREAKING CHANGE:` body;
    `feat: a` with a CRLF body; and ``feat: `touch pwned` $(touch pwned)`` with body `$(touch pwned)`, after which no
    file `pwned` exists. Exit 1 for `Update installer` with and without a body; `feat(protocol): v2 frames` with
    `BREAKING CHANGE: v1 removed`, also with CRLF; `Revert "feat: a"`; `fixup! feat: a`;
  - **older base**: a stand-in `scripts/commitlint.py` that prints its arguments as JSON and exits 1 when the last one
    contains `bad`. It must get `["--message", "feat: a\n\nbody"]`, and its verdict is the script's;
  - **neither**: non-zero.

  Run `node --test verify/test/workflow-contracts.test.mjs`; the new assertions fail.
- [ ] **Step 3:** In `pr-title.yml` put the pinned Node after the checkout, delete the step "Select the validator", and
  make the validation step's script:
  ```sh
  message="$PR_TITLE"
  if [ -n "$PR_BODY" ]; then
    message="$(printf '%s\n\n%s' "$PR_TITLE" "$PR_BODY")"
  fi
  if [ -f .agents/harness/commits/cli.mjs ]; then
    node .agents/harness/commits/cli.mjs lint --title "$message"
  else
    python3 -I scripts/commitlint.py --message "$message"
  fi
  ```
  Rewrite the header comment: base commit's tool and settings; an older base is judged by its own validator; nothing
  from the head runs; `--title` because `--file` accepts git-generated titles; `commit-guard` is the backstop.
- [ ] **Step 4:** In `ci.yml` add the pinned Node after the `commit-guard` checkout and replace the validator call.
- [ ] **Step 5:** The contract suite passes. Commit: `ci(commits): judge titles and pushed commits with the harness checker`.

### Task 2.5: Delete the old validator

**Files:** delete `scripts/commitlint.py`, `scripts/tests/test_commitlint.py`; modify
`scripts/tests/test_agent_rules.py`, `.agents/hooked-rules/repo-commit-types.md`, `build.gradle.kts` (comment above
`scriptsTest`), `scripts/AGENTS.md`, `docs/ci.md`, `docs/releasing.md`, `docs/verify.md`.

- [ ] **Step 1:** Rename `test_commit_types_covers_commitlint` to `test_commit_types_covers_the_commit_settings` and
  read the expected list from `commits.types` in `.agents/harness.json`; keep its other assertions. It passes.
- [ ] **Step 2:** Confirm that each case of `test_commitlint.py` is in the table of 2.2 (its `--allow-git-generated`
  cases are the hook/CI row), then delete both files.
- [ ] **Step 3:** Update the texts:
  - `repo-commit-types.md`: the agent harness `commits` tool (`.agents/harness/commits/`) is the only validator. The
    pointer block does not change; `python3 -I scripts/agent_rules.py pointers --check` exits 0.
  - `scripts/AGENTS.md`: the example is
    `node .agents/harness/commits/cli.mjs lint --title "feat(app): add thing"   # CI's mode; the hook uses --file PATH`.
  - `docs/ci.md`, "PR title check", "Commit guard", "Git hooks": the `--title` and `--file` modes and why CI uses only
    `--title`; the older-base branch instead of the head bootstrap; the size limit (about 128 KiB, the job fails); Node
    24 for the hook and what the hook skips. "PR title check" keeps the squash-suffix paragraph and the limitation.
  - `docs/releasing.md`: name the `commits` section of `.agents/harness.json`. `docs/verify.md`, "Examples and
    callers": name `commits/cli.mjs lint --title`.
- [ ] **Step 4:** `git grep -n commitlint -- ':!openspec' ':!.agents/harness'` lists only `pr-title.yml`, the contract
  suite and the older-base sentence in `docs/ci.md`. `test_agent_rules.py` and the contract suite pass.
- [ ] **Step 5:** Commit: `build(scripts): remove the python commit validator`.

## 3. Instruction-file check

### Task 3.1: Install `instruction-files`

**Files:** `.agents/harness/instruction-files/**`, `.agents/harness/lock.json`, `.agents/harness.json`.

- [ ] **Step 1:** `node BUNDLE/instruction-files/cli.mjs install --repo .`, then write the section. Values, all taken
  from the constants of `check_agent_files.py`:
  - `root`: `cap` 40, `lines` `[NOTICE_ROOT]`;
  - `nodes`: `paths` = the folders of `NODE_FILES` in order, `cap` 40, `lines` `[NOTICE_NESTED, "## Rules"]`;
  - `claudeMd`: `"none"`;
  - `legacy`: `CLAUDE.local.md` → `agent guidance lives in AGENTS.md`; `CONTRIBUTION.md` →
    `the file is CONTRIBUTING.md`; `.opencode/` and `.claude/commands/` → `remove the legacy agent tooling path`;
  - `rules`: `dir` `.agents/rules`, `cap` 24000, `repoCap` 4096, `alwaysOn` = `ALWAYS_ON_REPO_RULES`, `moved` =
    `MOVED_RULES`;
  - `links`: `rules` true, `skills` true.
- [ ] **Step 2:** The tool's `check` and `lint` exit 0.
- [ ] **Step 3:** Compare old and new once on the final settings with a throwaway script outside the repository: each
  violation of 3.2's table in its own copy of the guidance files, through `check_agent_files.py` and through `lint`.
  Expect both to fail on every one, except "nested notice in the middle of a line", which only the lint rejects. Keep
  the output for `verify.md`.
- [ ] **Step 4:** Commit: `chore(agents): install the harness instruction-file check`.

### Task 3.2: Seeded violations as permanent tests

**Files:** create `scripts/tests/test_instruction_files.py`.

- [ ] **Step 1:** Write the fixture `clean_files()` from the real settings, never from veles's own `AGENTS.md` files:
  root with the node map (`` - `<path>/` — node ``), the always-on rules and the required lines; each node file with the
  required lines; one node rule `rust-demo.md` listed by `rust/AGENTS.md`; the always-on rules; the moved targets; one
  skill `demo`; `.agents/skills/.openspec-target`; the two kinds of links. Each case edits a copy of it, writes it to a
  temporary git repository together with `{"instruction-files": …}`, adds everything, and runs the CLI of this
  repository with `lint --repo <copy>`.
- [ ] **Step 2:** `test_violations`: exit 1 and an `error <path>:` line for the named path.

  | Group | Violations |
  |---|---|
  | legacy | `CLAUDE.md` in the root, in `android/` and in `.claude/`; `CLAUDE.local.md`; `CONTRIBUTION.md`; a file in `.opencode/`; a file in `.claude/commands/` |
  | caps and notices | root and nested at 41 lines; root missing; root notice missing; nested notice missing, and only in the middle of a line; `## Rules` missing |
  | node files and map | required node file missing; nested file not in the map; map line dropped; map names a missing file |
  | rule files | in a subdirectory; not `.md`; unknown scope; empty topic; node rule at 24,001 bytes; repo rule at 4,097 and at 24,001 bytes |
  | frontmatter | unknown key; duplicate key; empty lists; none; a tab; `globs` and `paths` differ; pattern outside the scope, alone and as one of two; brace expansion; `..` segment; scalar `globs`; scalar `paths`; node rule `always_on`; repo rule with `globs`; repo rule not `always_on` |
  | listing | rule not listed; listed only under a longer name; listed rule missing; always-on rule missing; always-on rule not listed by the root; a fourth `repo-*` rule; moved rule left behind; moved rule still listed; moved target missing |
  | links | `.claude/rules` missing, wrong, a regular file; skill link missing, wrong, a regular file; orphan link; a folder in `.claude/skills/` holding only the marker |

  The five size and 41-line cases report exactly one error.
- [ ] **Step 3:** `test_accepted`: clean; root and nested at 40 lines; 24,000 and 4,096 bytes; block lists; an escaped
  quote; two patterns inside the scope; a byte order mark; CRLF; a `host-*` rule; a `native-bridge-*` rule for two
  sibling nodes; `CLAUDE.md` in an ignored folder. `test_untracked_files_are_seen`: an untracked `android/CLAUDE.md` is
  named.
- [ ] **Step 4:** The suite passes (about 4 seconds). Commit: `test(agents): seed the instruction-file violations`.

### Task 3.3: Pin the settings

**Files:** `docs/checks/test_check_agent_files.py`.

- [ ] **Step 1:** Add `test_harness_settings_are_exact`: `.agents/harness.json`'s `instruction-files` and `commits`
  sections equal literal dictionaries with the values of 3.1 and design D2, built from the file's `EXPECTED_*`
  constants, never from the module under test. `nodes.paths` comes from `EXPECTED_NODE_FILES`, which
  `test_constants_are_exact` compares with `NODE_FILES`.
- [ ] **Step 2:** It passes; with a cap changed to 60 locally, and with a section emptied, it fails. Restore. Commit:
  `test(docs): pin the harness settings`.

### Task 3.4: Run the lint in CI and in the local gate

**Files:** `.github/workflows/check-docs.yml`; `verify/test/workflow-contracts.test.mjs` (`DOCS_RUN_ALLOWLIST`,
`assertDocsCheckWorkflow` and its test); `scripts/verify-commands.json`.

**Interfaces — consumes:** `PINNED_NODE_STEP`, `assertPinnedNode` (2.4); `harness.node` (2.1).

- [ ] **Step 1:** Change the contract. Add
  `const INSTRUCTION_LINT = 'node .agents/harness/instruction-files/cli.mjs lint'`. A `run` is allowed when it equals
  that text or starts with an allow-listed prefix (the message keeps `must start with python3`). The run count becomes
  5. `agent-files` sets up exactly one tool, the pinned Node; `unit-tests` none (message: `only agent-files sets up
  Node`). The lint runs exactly once, in `agent-files`, after the offline guard. `setup-node` leaves the forbidden
  list; the other entries stay. Correct the "plain Python" comment.
- [ ] **Step 2:** Keep every existing mutation. Add: dropped lint; lint with `--repo docs`; another Node script; lint
  before the offline guard; `setup-node@v6` unpinned; another Node version; Node in the `unit-tests` job; a
  `setup-java` step. The suite fails on the present workflow.
- [ ] **Step 3:** In `check-docs.yml` add the pinned Node to `agent-files` after the checkout and
  `- run: node .agents/harness/instruction-files/cli.mjs lint` directly after `check_agent_files.py`. Correct the header
  comment: plain Python plus one lint on the pinned Node; no package is installed.
- [ ] **Step 4:** Add to the `docs` commands after `docs.agent-files-check`: id `docs.instruction-files`, kind `check`,
  cwd `.`, the lint's argv, requires `["harness.node"]`, inputs `[]`, ci `docs / agent-files`.
- [ ] **Step 5:** The contract suite, `test_verify_table.py` and `check_agent_files.py` pass, and
  `python3 -I scripts/verify.py` lists the new entry for `docs`. Commit:
  `ci(docs): run the instruction-file lint`.

### Task 3.5: Trim the old check

**Files:** `docs/checks/check_agent_files.py`; `docs/checks/test_check_agent_files.py`; `scripts/agent_rules.py`
(docstring).

**Interfaces — produces:** `check_repo(root)` (no `platform`), `check_settings_file(root)`,
`check_documented_skills(root, files)`; `SCOPES` becomes a tuple of the 13 scope names. `main` loses `--platform`.

- [ ] **Step 1:** In the module delete the functions `_check_legacy`, `_check_line_cap`, `_check_root`,
  `_has_rules_section`, `_check_nested_files`, `_node_map`, `_check_node_map`, `_rule_references`,
  `_check_rule_frontmatter`, `check_rules`, `check_moved_rules`, `_repo_rule_files`, `check_always_on_rules`,
  `parse_frontmatter`, `_frontmatter_scalar`, `_frontmatter_quoted`, `_frontmatter_flow`, `_link_standin`,
  `_check_required_link`, `_claude_skill_entries`, `list_links`, and the constants `NOTICE_ROOT`, `NOTICE_NESTED`,
  `CLAUDE_RULES`, `CLAUDE_RULES_TARGET`, `CLAUDE_SKILLS`, `SKILL_TARGET`, `AGENTS_LINE_MAX`, `NODE_MAP_RE`,
  `LEGACY_BASENAMES`, `LEGACY_PATHS`, `RULE_SIZE_MAX`, `REPO_RULE_SIZE_MAX`, `RULE_KEYS`, `ALWAYS_ON_REPO_RULES`,
  `MOVED_RULES`, `SCOPE_AGENTS`, `RULE_REFERENCE_RE`, `FRONTMATTER_*`. Keep `RULES_DIR` (the `opencode.json` check uses
  it), `NODE_FILES` and `_scope_for`.
- [ ] **Step 2:** Replace `check_links` by `check_settings_file` (one error `must not be a symlink; keep it a regular
  file`, from the index mode or the worktree) and `check_documented_skills` (the documented-list half of `check_links`,
  same messages). `check_repo` calls, in order: overrides, verify table, stop predicates, hooked rules and pointer
  block, budget, settings file, documented skills, `opencode.json`, CODEOWNERS, hooks, plugin mentions. Rewrite the
  module docstring to name the two halves.
- [ ] **Step 3:** Trim the tests. Delete the tests in this table; each group maps to rows of 3.2.

  | Deleted tests | New home in `test_instruction_files.py` |
  |---|---|
  | `test_nested_claude_md_fails`, `test_claude_local_and_dot_claude_md_fail`, `test_contribution_md_fails`, `test_opencode_dir_and_claude_commands_fail` | legacy |
  | `test_agents_line_boundaries`, `test_missing_notice_fails`, `test_nested_missing_rules_section_fails`, `test_crlf_agents_md_notice_still_matches`, `test_extra_nested_agents_md_without_notice_or_rules_fails` | caps and notices; CRLF in `test_accepted` |
  | `test_missing_node_file_fails`, `test_unlisted_nested_agents_md_fails`, `test_listed_missing_file_fails` | node files and map |
  | `test_rule_in_subdirectory_fails`, `test_unknown_scope_name_fails`, `test_empty_topic_fails`, `test_rule_size_caps`, `test_oversized_rule_skips_content_parsing` | rule files; one error at 24,001 bytes |
  | `test_scope_resolved_by_longest_known_prefix`, `test_scripts_rule_scope`, `test_node_rule_accepts_multiple_patterns_inside_scope` | `host-*` and `native-bridge-*` rules in `test_accepted` |
  | `test_frontmatter_*` (4), `test_crlf_rule_parses`, `test_unknown_frontmatter_key_fails`, `test_repo_rule_with_globs_fails`, `test_repo_rule_must_be_always_on`, `test_node_rule_globs_must_be_list`, `test_node_rule_scalar_paths_fails`, `test_node_rule_globs_paths_must_match`, `test_node_rule_pattern_must_be_inside_scope`, `test_node_rule_rejects_parent_directory_traversal`, `test_node_rule_rejects_pattern_outside_scope`, `test_brace_expansion_fails`, `test_node_rule_requires_trigger_glob` | frontmatter; BOM, CRLF, escapes and block lists in `test_accepted` |
  | `test_rule_not_listed_by_scope_agents_md_fails`, `test_repo_rules_listed_by_root`, `test_extra_repo_rule_rejected`, `test_missing_always_on_listing_rejected`, `test_listed_rule_file_missing_fails`, `test_reference_must_match_whole_rule_path`, `test_reference_prefix_does_not_fail_as_missing`, `test_old_rule_*` (4), `test_moved_rule_left_behind`, `test_moved_rule_target_missing`, `test_root_lists_the_three_always_on_repo_rules` | listing |
  | `test_missing_rules_symlink_fails`, `test_wrong_symlink_target_fails`, `test_skill_without_link_fails`, `test_untracked_skill_with_link_is_not_a_false_positive`, `test_orphan_claude_skill_link_fails`, `test_tracked_ghost_skill_directory_fails`, `test_untracked_ghost_skill_directory_fails`, `test_regular_file_replacing_skill_link_fails`, `test_wrong_skill_link_target_fails`, `test_dot_claude_skill_marker_directory_fails` | links |
  | `test_rules_regular_file_fails_on_linux_warns_on_windows` | links, for Linux; the Windows warning is covered upstream (design D11) |
  | `test_untracked_symlink_is_reported_as_link` | none: it tests `list_links`, which goes away |

- [ ] **Step 4:** Update the tests that stay:
  - `test_constants_are_exact` drops the removed constants;
  - `EXPECTED_SCOPES` becomes the tuple of the 13 names, so `test_scopes_map_is_exact` compares tuples;
  - `test_hooked_body_4096_ok` compares with the literal 4096, because `REPO_RULE_SIZE_MAX` goes away;
  - `test_main_reports_findings` seeds a missing `docs/openspec-skills.md` instead of a `CLAUDE.md`;
  - `test_clean_fixture_passes` drops its `win32` line, `test_list_files_ignores_ignored_and_keeps_untracked` its two
    `list_links` lines;
  - `test_check_functions_accept_the_real_tree_shape` calls the two new functions;
  - `test_retained_block_with_missing_engine_reports_it_once`, `test_lone_marker_with_missing_engine_reports_it_once`,
    `test_on_disk_hooked_file_with_missing_engine_reports_it_once`, `test_retained_block_with_a_vanished_rule_is_stale`
    and `test_marker_found_in_a_damaged_root_agents_md` expect one finding, because "the moved rule must exist" is now
    the lint's;
  - remove the helpers and constants nothing uses any more, for example `with_rule`, `sized_rule`, `node_rule_text`,
    `MOVED_RULE`, `SIZE_CAP_CASES` and `EXPECTED_SCOPE_AGENTS`.

  Every other test stays as it is. If another one fails, the trim removed too much: restore the code, not the test.
- [ ] **Step 5:** In the docstring of `scripts/agent_rules.py` say that the grammar is that of the harness
  instruction-file lint and that the lint parses `.agents/rules/` with its own parser.
- [ ] **Step 6:** `python3 -m unittest discover -s docs/checks -p 'test_*.py'`, the offline guard, the check itself, the
  lint and `test_agent_rules.py` pass. Commit: `chore(docs): keep only the veles checks in the agent-file script`.

## 4. Checks of the tool copies

### Task 4.1: `check` for every locked tool

**Files:** `.github/workflows/check-tooling.yml`; `verify/test/workflow-contracts.test.mjs`;
`scripts/tests/test_components.py`.

- [ ] **Step 1:** Add the contract test `tooling checks every installed agent harness tool`: for every key of `tools` in
  `.agents/harness/lock.json` (at least 4), the workflow runs `node .agents/harness/<tool>/cli.mjs check` exactly once.
  It rejects an extra tool name `later-tool` and the removal of each step. It fails for `commits`.
- [ ] **Step 2:** Add the two steps after the verify gate's, named `Check the agent harness commits copy and settings`
  and `Check the agent harness instruction-files copy and settings`. In the header comment "commit validator" becomes
  "commit rules". The suite passes.
- [ ] **Step 3:** Add `test_harness_files_select_tooling_and_docs` to `test_components.py`: `owner_nodes` gives
  `{"docs", "tooling"}` for `.agents/harness.json`, `.agents/harness/lock.json` and
  `.agents/harness/commits/cli.mjs`. It passes with the present map.
- [ ] **Step 4:** Commit: `ci(tooling): check every harness tool copy`.

## 5. Documentation

### Task 5.1: Name the pair of checks

- [ ] **Step 1:** Edit:
  - `docs/agent-guidance.md`: "The agent-file check" lists the two commands and what each owns (design D7), Node 24 for
    the lint, the lint command in the code block, and that a test pins the settings. The quoted message for 41 lines becomes the
    lint's `has 41 lines; the cap is 40 lines`. "Adding a node" names
    `instruction-files.nodes.paths` and `NODE_FILES`, which a test keeps equal.
  - `docs/ci.md`: the `docs / agent-files` row gains the lint; the `tooling / unit-tests` row gains the tools' `check`.
  - `docs/verify.md`: CI runs `check` of every locked tool, which is not in the table; `harness.node` against `node`.
  - `docs/documentation-site.md`: the site guard is the last step, not the second.
  - `docs/openspec-skills.md`: the `.claude/skills/` links are checked by the lint.
  - `docs/hook-delivered-rules.md`: the script half owns the hooked rules.
  - `docs/AGENTS.md`: the check is two commands, linked to `docs/agent-guidance.md`; at most 40 lines.
  - `CONTRIBUTING.md`: `commit-msg` needs Node 24 or newer on `PATH`; the check is the lint and the script.
  - `.agents/rules/scripts-verify-commands.md` needs no edit: it names the script for the duplicate check, which the
    script still owns. Confirm it.
- [ ] **Step 2:** `check_agent_files.py`, the lint, `check_site.py` and `pointers --check` pass.
  `git grep -n check_agent_files -- '*.md' ':!openspec'` shows no text that credits the script with a moved check.
- [ ] **Step 3:** Commit: `docs(agents): describe the harness checks`.

## 6. Acceptance

### Task 6.1: Tampering and the guard loop

- [ ] **Step 1:** In a throwaway clone of the branch, append one byte to `tool.json` of each of the four tools in turn;
  each tool's `check` exits 1 and names the file.
- [ ] **Step 2:** In the same clone, commit `wip` past the hook (`-c core.hooksPath=/dev/null`), then run the script text
  of the `commit-guard` step with `BEFORE` and `AFTER` set to the range. It prints `::error::commit <sha> …` for that
  commit only and exits 1. A range of valid commits exits 0.
- [ ] **Step 3:** Keep both outputs for `verify.md`.

### Task 6.2: The full local run

- [ ] **Step 1:** On the clean, committed branch run `python3 -I scripts/verify.py --branch` in the background and wait
  for it. Exit 0, or fix the cause and repeat. Report expected skips as skips.

### Task 6.3: The pull request text

- [ ] **Step 1:** Prepare for finalize: title `chore(agents): move the commit and instruction-file checks onto the harness`;
  a body that names the Node 24 requirement of the commit hook, the restart of Claude Code and OpenCode sessions, the
  accepted differences of design D3, the removed Windows link test, and "no device run: no product code changes".
- [ ] **Step 2:** After CI has run, add that `pr-title` judged this pull request with the base commit's older validator,
  with the link to the job. The body must hold no line starting with `BREAKING CHANGE:`.

## Self-review

- Every design decision maps to a task: D1 1.1; D2 and D3 2.2 and 2.4; D4 2.3; D5 2.4; D6 3.1 and 3.3; D7 3.5; D8 3.4;
  D9 4.1; D10 2.1 and 3.4; D11 2.2, 2.3, 3.2, 3.3, 3.5; D12 1.2, 2.2, 3.1, 6.1, 6.3.
- Each commit is green: a requirement comes before the test that needs it, and each old check goes only after its
  replacement runs in CI and in the local gate.
