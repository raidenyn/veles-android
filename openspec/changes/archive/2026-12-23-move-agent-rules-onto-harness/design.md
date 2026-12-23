## Context

Two hooks answer every tool call today: `scripts/agent_rules.py` and the harness hook runtime. The runtime loads each
tool in `.agents/harness/` that has a handler. `rule-engine` is such a tool. It reads `.agents/hooked-rules/` and loads
plug-in tools (`hooked-rules`, `superspec-guards`) that ship rules, stop reminders and guards.

Constraints that shape the design:

- The copies under `.agents/harness/` are never edited.
- The engine takes a proof only from an installed tool. The verify gate offers `verify-task-end-pass`, and only when
  `verify-gate.gates` is configured. `command`, `editFiles` and a top-level `timeoutSeconds` cannot stand beside it.
- `scripts/verify.py` imports the old engine for its checkout discovery and its file lock, besides the `--hook` mode.
- An edit of `AGENTS.md` or of a rule file selects only the `docs` node in CI.
- `python3 -I <missing file>` exits 2, and Claude Code reads exit 2 of a `PreToolUse` or `Stop` hook as a refusal.

## Goals / Non-Goals

**Goals:**
- One engine, one hook entry per event, one push gate.
- The push gate stays as strong as today: a complete run without remembered passes, on a clean tree, for this commit.
- Every rule, moment, push form and reminder of veles has a test against the real files.
- Nothing of the old engine is left.

**Non-Goals:**
- New rules, except the shipped `harness-read-only`.
- The content of the closeout, review-gate and review-models rules, the Superspec schema and the board.
- The tools' own behaviour, which their upstream suites test.

## Decisions

### D1. Tools and settings

The three tools are installed from the v5.0.1 bundle with their own `install`, in the order `rule-engine`,
`hooked-rules`, `superspec-guards`. The settings:

```json
"rule-engine": {
  "rules": ["harness-read-only"],
  "stops": ["superspec-finalize-pending"]
},
"verify-gate": {
  "base": "origin/master",
  "taskFiles": ["openspec/changes/*/tasks.md"],
  "gates": {
    "turn-end": {
      "timeoutSeconds": 1740,
      "commands": [{"id": "task-gate", "command": ["python3", "-I", "scripts/verify_gate.py"]}]
    },
    "task-end": {
      "timeoutSeconds": 3600,
      "commands": [{
        "id": "push-gate",
        "command": ["python3", "-I", "scripts/verify_gate.py", "--push"],
        "dependsOn": ["task-gate"]
      }]
    }
  }
}
```

`dependsOn` keeps the two from racing for `build/verify/lock` and skips the long run when the short one fails. A test
pins both sections exactly, as one does for `commits` and `instruction-files`.

The 1,740 seconds stay under the runtime's 1,800-second hook limit. Only a person or an agent starts `task-end`, so no
hook limit applies to it. 3,600 seconds covers both runs: the plain run took 3 to 8 minutes on the last pull request.

### D2. `verify_gate.py` has two modes

Without an argument it is the turn-end command: the task gate with remembered passes, under a deadline of the level's
limit less 60 seconds, on a clean tree and on a dirty one. The shortcut through the branch pass goes away.

With `--push` it is the push check:

1. A dirty checkout (`git status --porcelain`, untracked files included) fails at once with exit code 2 and the line
   `verify: the push check needs a clean checkout; commit or remove the changes, then run it again`.
2. Otherwise it runs the task gate without remembered passes, under a deadline of its own.

The level's limit covers both commands, so the push check's deadline is the `task-end` limit less the `turn-end` limit
less 60 seconds: 1,800 seconds with the settings of D1. It then stops cleanly before the gate kills it, even
after the longest turn-end run, unless the whole level first waited minutes for the gate's own lock.

Both modes wait for a held run lock for at most half of their budget and read the tree again after the wait. Both treat
a run its deadline cut short as a failure. The limits are read from `gates.<level>.timeoutSeconds`. An unknown argument
is an error with exit code 2.

The refusal in step 1 is what keeps the push gate as strong as today. The gate records what content a command passed on
and later accepts the commit with the same content. Without the refusal a pass on an untracked file would count, though
some checks see only tracked files.

`edit_checks`, `lint`, `edit_globs` and their tests are deleted: an edit no longer starts the gate.

*Alternative:* run `python3 -I scripts/verify.py` directly as the push command. Rejected: it accepts a dirty tree, has
no deadline and fails at once on a held lock.

### D3. `verify.py` without `--hook` and without the branch pass

Deleted from `scripts/verify.py`:

- the options `--hook`, `--dispatched`, `--report-fd` and `--deadline`;
- the launcher, watchdog, session state and output code of the hook, and constants and classes nothing else uses;
- the branch-pass writer and `scripts/branch_pass.py`.

`run_gate(..., use_passes)` and `ctx.deadline` stay; `verify_gate.py` uses them. So do the run lock, the orphan
cleanup, the process groups and the remembered passes. Whatever is removed must have no other caller; a test that covers
kept code through the hook is rewritten to go through `run_gate`, not deleted.

A new module `scripts/checkout.py` (standard library, Python 3.8) takes over `discover_checkout`, `CheckoutError`,
`FileLock` and `LockTimeout` unchanged, with their tests. Only the machine config and the start of `verify.py` use them.
Until the old engine is deleted it keeps its own copy: the fixtures of its tests copy single files, and an import would
break them.

The deletion also touches these places:

- `.github/components.json`: the `global-overrides` of the engine and the two plugin files;
- `scripts/tests/test_components.py`: the two tests of those overrides go, and the test that pins a hooked rule to
  `docs` alone changes with D6;
- `scripts/verify-commands.json` and `check-tooling.yml`: the plugin's test entry and step, replaced by those of D7;
- `scripts/tests/test_verify_py38.py`: its file list names `checkout.py` instead of `branch_pass.py`.

`verify.py` and `verify.py --branch` keep their selection, output and exit codes. They write no push proof.

### D4. Rules

| Rule | Change |
|---|---|
| all but `repo-pre-push-checks` | `opsx:` skill names removed |
| `repo-pre-push-checks` | `requires: ["verify-task-end-pass"]`; new pointer and body; gate and both `exempt` patterns unchanged |

The new body of the push rule says, in this order: commit first; run
`node .agents/harness/verify-gate/cli.mjs run task-end` in the background; while it runs, do not edit, commit, push or
end the turn, because a change discards the result and a turn end waits for the lock; fix every `FAIL` and unexpected
`NOT RUN`; push that commit. It says that `python3 -I scripts/verify.py` and `--branch` are for checking by hand and do
not open the gate, and that CI runs every test. The pointer names the new command.

Known differences of the new engine, all accepted by this design:

| Case | Today | New |
|---|---|---|
| a gated command inside a quoted string, `bash -c "git push"` | gated | not gated; the owner confirms |
| only the program name quoted, `"git" push` | gated | not gated; the owner confirms |
| `git log --grep "git push"`, a heredoc or a comment with the words | gated | passes |
| `git -C "work;tree" commit` | not gated | gated |
| `git stash push`, `echo git push` without quotes | gated | gated |
| the engine fails after a push matched the gate | the push passes | the push is denied |
| the engine is not loaded, or the rule file is skipped (below) | the push passes | the push passes |
| OpenCode `run --standalone` | the reminder can be lost | not verified; recorded in the live run |
| the finalize reminder while a subagent runs | blocks | passes; the next turn end can block |
| only an ignored file changed since the pass (`node_modules`, a generated package) | the turn end does not see it; `verify.py` by hand checks it and renews the push proof | neither level sees it; `verify.py` by hand checks it but writes no proof |
| a new branch at the same HEAD after the pass | the push passes | the push is denied until `run task-end` passes again |

The runtime does not load an engine copy that differs from its lock or takes more than 2 seconds to load, and it skips
an invalid rule file with a notice. A push then goes through unchecked, as it does today when the Python engine fails or
exceeds its 5 seconds. A whole hook call took up to 2 seconds on this machine under load, so the load time is measured
in the live run. CI and the required checks remain the backstop.

`AGENTS.md` gets a seventh pointer line for `harness-read-only`. The Rules paragraph drops "Tool and checkout setup:
`CONTRIBUTING.md`", which the introduction already says, and is wrapped again to four lines, so the file stays at 40.

### D5. Hook wiring

`.claude/settings.json` holds the runtime entry alone on all eight events, with today's timeouts. `opencode.json` lists
`opencode-rules` and the runtime's plugin. `check_agent_files.py` checks exactly that: one entry per event, no matcher,
one command, no other key, no `disableAllHooks`. An old engine entry is an error like any other second entry.

### D6. Who checks what

| Check | Where in CI | Local verify table |
|---|---|---|
| copy and settings of every tool (`<tool>/cli.mjs check`) | `tooling / unit-tests` | none, as today |
| rule files, regexes, proof and stop names: `rule-engine/cli.mjs check` | `docs / agent-files` as well | `docs` node |
| pointer block: `rule-engine/cli.mjs pointers --check` | `docs / agent-files` | `docs` node |
| rule file names, scopes and the flat folder | `docs / agent-files`, in `check_agent_files.py` | `docs` node |
| the behaviour of veles's rules | `tooling / unit-tests` | `tooling` node |

`rule-engine check` runs in both jobs, because an edit of a rule file or `AGENTS.md` alone selects `docs`. An edit of
`.agents/hooked-rules/` also selects `tooling`, through the same `ci-paths` list that holds `.agents/harness/`, so the
behaviour tests run for it.

`check_agent_files.py` loses the engine import, the pointer check, the stop predicates and the byte budget. It keeps the
scope names of hooked rules, because the engine accepts any file name. CODEOWNERS loses the two lines of the deleted
files; `.agents/` is covered already.

### D7. Tests of the rules

`scripts/hooked-rules.test.mjs` (Node's test runner, no dependency) replaces `RealRepoRuleTest`. It copies `.agents/`
into a temporary repository, replaces the two gate commands with stand-ins that write a marker file, and sends events to
the real `claude.mjs` as Claude Code does. Everything else is the real thing: rules, settings, proof. It covers:

- the 24 push forms, and the quoted and heredoc forms of D4;
- the matched forms of the commit and PR gates, the retry after a denial, a subagent and a compaction;
- each skill and command moment with the exact set of rules it delivers, and that each delivery is complete;
- the proof: denied without a run, after a new commit, with an untracked file and after a `turn-end` run alone; allowed
  after `task-end` on the clean commit;
- the finalize reminder on veles's receipts: after apply, second stop, passing verify, failing verify, finalize,
  archive, and a session that never applied;
- the denial of an edit under `.agents/harness/`.

One hook call takes about 0.4 seconds, so cases that do not depend on each other run in parallel, each in its own
session, with at most four at a time. No test sleeps or reads the clock.

The texts are checked in the same file: the type guide lists exactly the types of the `commits` settings, the breaking
marker rule, and the push rule's command.

`scripts/tests/test_verify_gate.py` covers D2 with fakes, including: a dirty tree fails `--push` without a run; a tree
that becomes dirty during the wait fails; `--push` never reads remembered passes.

*Alternative:* import the engine's modules and call them in process. Rejected: they are not an interface, and the wiring
would go untested.

### D8. `pr-title`

The step runs `node .agents/harness/commits/cli.mjs lint --title "$message"` of the base commit, always. The branch for
a base without the tool goes away. Every open pull request must be up to date before it merges, so its base has the
tool. The contract suite keeps every other property, and a second validator branch becomes a failing mutation.

### D9. Specs

- `hooked-rule-delivery`: the requirements about the engine's inside (events, combining, state, fail open, stop gate,
  proof registry) are removed, with the tool as the reason. What remains or is rewritten: the rule files and their
  proofs, the pointer block, veles's moments and gates with the push forms, the finalize reminder, the wiring, the live
  acceptance, the documentation.
- `verification-stop-hook`: "Remembered passes" is kept without the hook, "Timeouts, process groups and contention" is
  rewritten for `verify_gate.py`, "Documented known limits" keeps the limits that still exist. The launcher, output
  contract, per-problem bound, session backstop and acceptance requirements are removed; the gate tool owns the bounds.
  One requirement is added: the two levels. The folder name stays, so links and the documentation page keep working.
- `affected-node-verification`: "One verify command with two gates" loses `--hook`. "A complete branch run writes a
  branch pass" is removed and replaced by the push check's requirement.
- The remaining four follow D4 to D8.

Two wordings left over from the previous change are corrected on the way: `agent-guidance-layout` about a wired
`SubagentStop`, and `commit-conventions`, whose list of git-generated messages lacks `amend!`.

## Risks / Trade-offs

- [A session that still holds the old hooks is refused every shell call once the script is gone] → the switch of the
  wiring and the deletion of the script are separate commits. Before the deletion the work session is checked: a shell
  call must no longer start `agent_rules.py`. Owners of other open sessions restart them after they update; the pull
  request says so. The file tools still work in such a session, and a restart ends the problem.
- [A gap in the push gate while the work is under way] → the new wiring, the new rule text and the two-level gate land in
  one commit. Before it the old gate acts, after it the new one.
- [The two-level form costs time: both commands may run] → usually a turn end has already passed on the same content.
  Measured in the live run and reported.
- [A tool update changes the behaviour of a rule] → the tests of D7 run on every edit of `.agents/harness/`.
- [The engine lets a push pass when its copy differs from the lock, it loads too slowly, a rule file is invalid, or the
  rules folder or settings file cannot be read] → CI's `check` finds the broken states, and the required checks on
  `master` remain the backstop.
- [The gate records nothing when a tracked file changes during a run, even if only its time stamp does; a check that
  touches one would block every push] → a real `task-end` run over the Android, Rust and extension nodes happens right
  after the switch, before the old engine is deleted.
- [The guard counts a helper that ended without a report as running] → it closes at the next turn end, or after 3 hours
  at the latest; the tool's reference lists the cases.
- [Two engines' state] → the old files under `<git common dir>/agent-rules/` and `veles-verify/hook-state.json` stay as
  dead files. The documentation says they can be deleted.

## Migration Plan

1. Copy the shared helpers from the old engine to `checkout.py` and let `verify.py` use it (D3).
2. Add the `--push` mode to `verify_gate.py`, with its limits falling back to the values of D1. The edit lint and the
   limit of the one-command settings stay until the next step.
3. Switch in one commit: install the tools, settings, rules, wiring, pointer block, agent-file check, CI and the tests
   of D7; remove the edit lint and the branch-pass shortcut and read the limits from `gates`.
4. Check that this session no longer runs the old hook. If it still does, stop and ask the owner to restart it. Then run
   the real `task-end` once with all nodes selected, in a throwaway clone with a change in each of the Android, Rust and
   extension nodes. It must pass and leave a proof; its time is recorded.
5. Delete the old engine, the plugin, the branch pass and the `--hook` mode with their tests.
6. Drop the `pr-title` branch (D8).
7. Update the documentation.
8. Accept live on Claude Code and OpenCode, each in a fresh session: every rule arrives at a moment, a push is denied
   without and allowed with the proof, a ticked task and a turn end run the gate, the reminder blocks once, and an edit
   under `.agents/harness/` is denied. The pull request lists the versions, the times and anything not verified.

Rollback is one revert, plus a restart of open sessions.

## Open Questions

None for the design. The owner confirms three consequences with the plan: the guard against a second helper agent, the
new push command, and that commands inside a quoted string, or with a quoted program name, are no longer gated.
