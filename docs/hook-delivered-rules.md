# Hook-delivered rules

A hook-delivered rule reaches the agent at the moment it matters (a skill, a workflow command, a gated
shell command, a turn end), not at session start. Four tools of the agent harness do this, copied into
`.agents/harness/` and never edited there:

- `rule-engine` reads `.agents/hooked-rules/` and delivers the rules (skill `agent-harness-rule-engine`);
- `hooked-rules` ships the rule `harness-read-only` (skill `agent-harness-hooked-rules`);
- `superspec-guards` ships the finalize reminder and the helper-agent guard (skill
  `agent-harness-superspec-guards`);
- `conductor-guards` ships the rule `conductor-run` for the runs of the project conductor (skill
  `agent-harness-conductor-guards`).

They run from the harness hook runtime, whose one entry per event is in `.claude/settings.json`, and which
OpenCode loads as the local plugin `./.agents/harness/hook-runtime/opencode`. The rule grammar, the
bookkeeping and every general limit are in the skills. This page holds what is specific to this repository.

## Adding a rule

1. Add one file to the flat `.agents/hooked-rules/` directory, named `<scope>-<topic>.md` with the scopes of
   `.agents/rules/` and the scope `superspec`. The frontmatter keys and the size limits are in the rule engine's skill. Regexes are
   JavaScript, and a regex doubles its backslashes.
2. Run `node .agents/harness/rule-engine/cli.mjs pointers`. It rewrites the pointer block of the root
   `AGENTS.md`: one line per rule, with the rule's `pointer` and its path. The block is the fallback when no
   hook runs, so a pointer says when to read its file and states what must never be missed. The root is
   capped at 40 lines, so compress it first ([`docs/AGENTS.md`](AGENTS.md#hook-delivered-rules)).
3. Run `node .agents/harness/rule-engine/cli.mjs check` and the agent-file check
   (`docs/agent-guidance.md`).
4. Add the rule's moments and gates to `scripts/hooked-rules.test.mjs`, which sends real events to the real
   hook, and run `node --test scripts/hooked-rules.test.mjs`.

A shipped rule is switched on by name under `rule-engine.rules` in `.agents/harness.json`, a turn-end
reminder under `rule-engine.stops`.

## The rules and their moments

| Rule | Delivered at these skills | And after these commands | Gate |
|---|---|---|---|
| `repo-commit-types` | apply | `openspec instructions finalize` | `git commit`, `gh pr create`, `gh pr edit` |
| `repo-pre-push-checks` | — | `openspec instructions finalize` | `git push`, with a proof |
| `repo-real-device-testing` | the planning skills, apply, verify | `openspec instructions tasks`, `plan` or `finalize` | `gh pr create` |
| `repo-ship-flow` | continue, verify, archive | `openspec instructions verify` or `finalize`, `gh pr create`, `gh pr ready`, `gh pr merge` | — |
| `superspec-reminder` | new, continue, fast-forward, apply, verify, sync, archive | every `openspec instructions`, `git push` | `gh pr create`, `gh pr ready`, and a turn end, see below |
| `harness-read-only` | — | — | an edit under `.agents/harness/`, denied every time |
| `conductor-run` | — | — | a turn end of a conductor run, see below |

The frontmatter of each file is the exact list. A command counts only when it succeeded. A rule arrives
once per moment in each agent context, and again after it was edited or the context was compacted.

A gate without a proof denies the command once, with the rule's text. Read it and run the command again. A
rule that already arrived at a skill or a command does not deny.

## The push proof

`git push` is denied until the `task-end` level of the verify gate passed for HEAD. Commit first, then run

```bash
node .agents/harness/verify-gate/cli.mjs run task-end
```

It takes minutes, so run it in the background. Do not edit, commit, push or end the turn meanwhile: a change
discards the result, and a turn end waits for the run. What it runs is in `docs/verify.md`, "The verify gate".
`python3 -I scripts/verify.py`, with or without `--branch`, does not open the gate.

A push that only deletes refs (`git push origin --delete feat`, `git push origin :feat`) needs no proof. The
denial ends with the reason:

| Reason | What to do |
|---|---|
| `no task-end pass` | run the command above |
| `HEAD changed` | run it again; when only the commit is new, no check starts and it takes seconds |
| `verification inputs changed` | the content, the branch, the merge base or the gate settings changed: run it again |
| `dirty checkout` | commit or remove the changes, untracked files included, then run it again |
| `verification is running` | wait for that run to end |
| `inputs unavailable: …` | fix what it names, for example fetch `origin/master` |

The proof covers the local checkout alone. It says nothing about the remote branch.

## The finalize reminder

In a session that invoked `openspec-apply-change`, the end of a turn is blocked while a change named in that
session has an `apply.md` and no `finalize.md`: once after apply, and once more after a passing verify of the
same iteration. The block brings `superspec-reminder`. The second turn end in the same phase passes, and so
does one while a helper agent still runs, one after a failing verify, and one in a session that never applied.

## The conductor run

The project conductor runs a task in its own worktree and marks it with `<git dir>/agent-harness/conductor-run.json`
([the project board](project-board.md)). In the session that owns this run, and in no other:

- the end of a turn is blocked while the phase, `plan` or `implement`, has no hand-off in the mark: once per phase. The
  second turn end passes, and so does one while a helper agent or a background command still runs;
- on Claude Code the main agent must start a helper agent with `run_in_background: false`, so that its work shows in the
  task's thread. Another call is denied every time.

A worktree without the mark is never touched, and a damaged mark blocks nobody. The tool's second rule,
`head-review-ready`, stays switched off: it would also hold back the pull requests of ordinary sessions.

## One writing helper agent at a time

The guard denies a second helper agent that can write while another one runs in the session, so that two
agents never edit one checkout at once. It has no setting and cannot be switched off alone.

- **Writers:** every helper that is not in the next two lines, a fork and `claude -p` included. A writer is
  denied while a writer or a reviewer runs.
- **Reviewers:** `claude -p` with `--permission-mode plan`, `opencode run` with an agent whose edits are
  denied in the same command, and a call whose prompt starts with the marker line
  `<!-- superspec:child-role=reviewer-docs -->` or `<!-- superspec:child-role=reviewer-implementation -->`.
  A reviewer is denied only while a writer runs.
- **Free:** `Explore`, `Plan` and the other search agents, an agent definition without edit tools, OpenCode
  `explore`, and an `Agent` call with `isolation: "worktree"`.

The two denials:

```text
superspec-guards: <role> <tool> started <hh:mm:ss> (<age> ago) is still running in this session; wait until it finishes before starting another <writable child|review>.
superspec-guards: a child started with a trailing & cannot be tracked; run it in the foreground or with the host's background option (run_in_background on Claude Code).
```

Wait for the running helper, or stop it; do not rephrase the call. A helper that ended without a report counts
as running until the next turn end, at most 3 hours. The other cases are in the skill's
`references/writable-child-guard.md`.

## Commands a gate does not see

- a command inside a quoted string: `bash -c "git push"`, `eval`, `ssh`;
- a quoted program name: `"git" push`;
- a script fed to a shell: `bash <<EOF … git push … EOF`;
- a line continuation between `git` and its command: `git \` and `push` on the next line;
- a git alias, a shell function, a variable or a script that runs the command;
- a pull request created by another tool than `gh`.

The gate patterns are broad in the other direction: `git stash push` and an unquoted `echo git push` are gated
too. Words in a quoted string, a comment or a heredoc body are not.

## When a push passes unchecked

The hooks are a guardrail for cooperating agents, not a security boundary. A push goes through without a proof
in these cases; CI and the required checks on `master` are the backstop:

- the copy of the rule engine or of a tool it loads differs from `.agents/harness/lock.json`, or takes more
  than 2 seconds to load;
- the rule file is invalid: it is skipped, with a notice at the start of the session;
- `.agents/harness.json` or the rules folder cannot be read;
- the command has a form the gate does not see (above);
- the push comes from a plain terminal, or the hooks are disabled: there is no git `pre-push` hook;
- the hook runtime itself crashes, or the host ends it before it answers.

When the engine fails after it matched the push, the push is denied. The skill lists the rarer cases.
`node .agents/harness/rule-engine/cli.mjs check` finds the broken states, and CI runs it.

## After an update

Restart every open agent session after `.claude/settings.json`, `opencode.json` or `.agents/harness/` changed.
A session keeps the hooks it started with. One that still has the Python engine of earlier versions is refused
every shell call, because its script is gone; the file tools still work there.

The old engine and the old turn-end hook left state that nothing reads. These can be deleted:

- `<git common dir>/agent-rules/`;
- `<git common dir>/veles-verify/hook-state.json` (keep `tools.json` beside it: that is the machine config);
- `build/verify/branch-pass.json`.

## Supported configuration

Start the agent at the repository root, with no `CLAUDE.md` or `CLAUDE.local.md` in a parent folder. The
hooks need Node 24 or newer on `PATH`. Antigravity and other tools get the pointer block alone.

## Verified tools

Live sessions on 2026-12-23, in throwaway clones with a local remote and stand-ins for the two gate commands:

| Outcome | Claude Code 2.1.355 | OpenCode 2.6.6, running server | OpenCode 2.6.6, `run --standalone` |
|---|---|---|---|
| Every rule arrives at one of its moments | yes | yes | not checked |
| A commit is denied once, its retry passes | yes | yes | yes |
| A push needs the proof, also after a new commit | yes | yes | yes |
| A ticked task runs the verify gate | yes | yes | yes |
| A turn end runs the verify gate | yes | yes | **no** |
| The finalize reminder blocks once | yes | yes | **no** |
| An edit under `.agents/harness/` is denied | yes | yes | yes |
| An open conductor phase holds a turn end once | yes | yes | not checked |
| Without a run mark no turn end is held | yes | yes | not checked |
| A background helper of a conductor run is denied | yes | the check is for Claude Code only | the check is for Claude Code only |
| Without hooks, the pointer block is in the context | yes | not checked | yes |

- `opencode run --standalone` exits at the end of its turn, before the turn-end work can run. This limit is
  accepted: use a running server or the TUI, or run `node .agents/harness/verify-gate/cli.mjs run` afterwards.
- `opencode run` against a server ends its output at the first turn end. The held turn goes on in the server, so look at
  the session there.
- `claude -p` in a new clone under a temporary folder did not load `AGENTS.md`, with or without hooks, so the
  pointer block was missing there. The hooks ran. In this repository's own worktree it was loaded.
- Not run live: the OpenCode TUI, and the second delivery after a compaction (the tests in
  `scripts/hooked-rules.test.mjs` cover the compaction for Claude Code's events).
- One hook call took 0.7 to 1.0 seconds on a loaded machine.
