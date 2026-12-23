## Design Summary

This is the second of the four agreed pull requests that move veles onto the shared agent harness. The first one
updated the harness tools and moved the commit and instruction-file checks. This one replaces veles's own rule engine.

Today veles delivers its six hooked rules with `scripts/agent_rules.py` (2,194 lines), an OpenCode plugin
(`scripts/opencode-hooked-rules/`) and five hook entries that run beside the harness hook runtime. The push gate reads
a record written by `scripts/branch_pass.py`. `verify.py --hook`, the turn-end hook before the verify gate, is still in
the tree although nothing runs it.

After this change:

- The harness tools `rule-engine` 0.1.0, `hooked-rules` 0.19.0 and `superspec-guards` 0.1.0 deliver the rules. The
  hook runtime is the only hook entry on both hosts.
- The six rule files stay in `.agents/hooked-rules/`. Their texts, moments, gates and exempt patterns change only as
  described under Rules.
- The verify gate has two levels. `turn-end` runs `scripts/verify_gate.py` at a ticked task and a turn end. `task-end`
  adds a push check that refuses a dirty checkout and then does what the plain `verify.py` does. Only an agent or a
  person starts it.
- `git push` needs the gate's proof `verify-task-end-pass`: `task-end` passed, its record names this exact commit, and
  the checkout is clean.
- `scripts/agent_rules.py`, `scripts/branch_pass.py`, the OpenCode plugin, `verify.py --hook`, the edit lint and the
  checks and tests that guard only them are deleted.

### What was measured before deciding

A throwaway clone had the three tools installed and the rules converted. The events went through the real Claude Code
hook entry, `.agents/harness/hook-runtime/claude.mjs`. The gate's commands were stand-ins.

- All 24 push commands of today's test suite get today's verdict: 7 exempt forms pass, 17 forms are denied.
- The shipped rule `push-verified` gives another verdict on 8 of the 24, so veles keeps its own push rule.
- The proof is refused on a dirty checkout, after a commit, with an untracked file and after an empty commit. It holds
  after `run task-end` on the clean commit. A rerun after a commit that changed no content binds the new HEAD and
  starts no command.
- The gate compares content, not commits: a pass earned on a dirty checkout would count for the commit made from it.
  Some checks read only tracked files, so a new file could reach a push unchecked. Today's record needs a clean tree
  before and after the run. The push check therefore refuses a dirty checkout itself, which keeps today's strength.
- The planning, apply, verify, archive and finalize moments deliver the expected rules. The largest delivery is 8,286
  bytes; the engine's limit is 9,000. The push rule still had its old text, so this is measured again at the end.
- The finalize reminder reads veles's receipts: it blocks once after apply, passes on the second stop, blocks once more
  after a passing verify, and is silent after finalize.
- One hook call took up to 2 seconds on this machine under load. Today's Python call has a 5-second limit.
- Not measured: OpenCode, and the real commands under the gate. The plain `verify.py` took 3 to 8 minutes on the
  previous pull request. Both are acceptance points.

## Alternatives Considered

### Alternative A: Replace the engine and the push proof together
- **Approach**: install the three tools, convert the rules, switch the gate to two levels and delete the old engine,
  the old proof and `--hook` in one pull request.
- **Pros**: one push gate at any time; one hook entry; one revert undoes it.
- **Cons**: a large pull request, mostly deletions.
- **Why chosen**: see Agreed Approach.

### Alternative B: Replace the engine, keep `branch_pass.py` as a local proof
- **Approach**: keep the record `verify.py` writes and teach the new engine to read it.
- **Pros**: a plain `verify.py` run keeps satisfying the push gate.
- **Cons**: the engine takes proofs only from installed tools. veles would have to patch a copied tool, which is
  forbidden, or publish a plug-in of its own.
- **Why not chosen**: it cannot be done with the shipped tools, and the owner chose the gate's proof.

### Alternative C: Keep the one-command gate and use its proof `verify-pass`
- **Approach**: leave `verify-gate.command` as it is and require `verify-pass` for a push.
- **Pros**: the edit lint stays; no new command to learn.
- **Cons**: the pass comes from the turn-end run, which reads remembered passes. It is bound to content, not to a
  commit or a clean tree, so a push could go out on a weaker check than today.
- **Why not chosen**: it weakens the push gate.

### Alternative D: Run both engines for a while
- **Approach**: add the new engine and delete the old one later.
- **Pros**: an easy way back.
- **Cons**: every rule arrives twice, and two gates judge each push with different proofs.
- **Why not chosen**: it cannot work without changing both rule sets.

## Agreed Approach

Alternative A.

**Rules.** The rule format is the same, so the files keep their names and bodies. Two things change. The `opsx:` skill
names go, because the new parser rejects them and OpenSpec 2 has no such skills. The push rule requires
`verify-task-end-pass` and names the new command in its pointer and body.

**Shipped rules.** `harness-read-only` is switched on: it denies an edit of `.agents/harness/`, which today only a
sentence in the docs forbids. It adds one pointer line, and `AGENTS.md` is at its 40-line cap. The line is won by
dropping "Tool and checkout setup: `CONTRIBUTING.md`" from the Rules paragraph, which the introduction already says,
and wrapping the paragraph again.
`push-verified`, `search-first` and `superspec-finalize` stay off.

**Verify gate.** `turn-end` keeps today's limit of 1,740 seconds. `verify_gate.py` loses the edit lint and the
branch-pass shortcut, always reads remembered passes under its deadline, and takes its limit from the new settings key,
because the old one cannot stand beside `gates`. `task-end` runs the same script in a push mode: refuse a dirty
checkout, then run the task gate without remembered passes. It waits for the `turn-end` command, because both use the
lock `build/verify/lock`.

When the turn-end command has no current pass, `task-end` runs the affected checks twice. Usually it has one, because a
turn end or a ticked task on the same content came before. The `task-end` limit covers both runs: 3,600 seconds. The
tool's default of 180 would never fit, and a run over the limit records nothing. The command runs in the background.

**Replacement checks.** CI runs `check` of the three new tools and `rule-engine pointers --check`; the local verify
table runs the pointer check too. `check_agent_files.py` keeps the check of `.claude/settings.json`, now for the
runtime entries alone.

**Closeout reminder.** The predicate `superspec-finalize-pending` comes from `superspec-guards`, so that tool is
installed here and not with the Superspec pull request. Otherwise the reminder would be missing in between.

**Tests.** The tools have their own suites upstream. veles tests its own part: the settings, the 24 push forms, the
moments of each rule, the reminder on veles's receipts and the shape of the gate. These run against the real rule files
and the real settings. A test of the old engine is deleted only when its subject is gone or its case is carried over.

## Key Decisions

- **The push command changes.** A bare `verify.py` or `verify.py --branch` no longer opens the push gate. The command is
  `node .agents/harness/verify-gate/cli.mjs run task-end`, after the commit. `--branch` stays as the optional full run.
- **The edit lint goes away.** The two-level form has none; the owner accepted this. Errors show at a ticked task or a
  turn end.
- **A second helper agent is denied while one runs.** `superspec-guards` counts every subagent it does not know as
  read-only as a writer, a `general-purpose` reviewer included. While a writer runs, no second writer and no review can
  start in that session; two marked reviews may run together. Only known search types such as `Explore`, and agents in
  their own worktree, are free. A `claude -p` started with a trailing `&` is always denied. The guard has no switch.
  veles's procedure runs reviews and implementers one after another, so it needs no marker. The owner confirms this
  before coding starts.
- **A failed run by hand no longer cancels an earlier proof.** Today any manual `verify.py` run deletes the record
  first. The gate's record changes only through the gate. The proof still names the exact commit and content.
- **Arming changes.** Only the `openspec-apply-change` skill arms the finalize reminder; `/opsx:apply` does not exist
  any more.
- **The delivery budget is enforced at run time only.** The static check of the 9,000-byte budget goes with the old
  engine. The owner accepted this. A test keeps the known moments under the limit.
- **`pr-title` loses its fallback.** The branch that ran `scripts/commitlint.py` for older base commits is deleted. A
  pull request with an older base must update first, which the ruleset requires anyway.
- **Sessions need a restart** on both hosts to pick up the new hooks.
- Closeout, review-gate and review-models rules keep their content. The Superspec pull request replaces them.

## Open Questions

None that block the design. The owner confirms the writable-agent guard and the new push command with the plan.
