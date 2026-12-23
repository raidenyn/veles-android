## Design Summary

veles grew its own agent tooling before the shared agent harness (`.agents/harness/`) had equivalents. The owner
agreed to move veles onto the harness in four pull requests, merged in order and never stacked:

1. **This change**: update the two installed tools, and replace the Conventional Commits validator and the generic
   half of the agent-file check with the harness tools `commits` and `instruction-files`.
2. The rule engine: replaces `scripts/agent_rules.py`, the OpenCode hooked-rules plugin, `scripts/branch_pass.py`,
   `verify.py --hook` and the check groups that guard them; adds the two-level verify gate and its push proof.
3. The Superspec schema: moves from the locally edited v5 to the maintained fork.
4. The board: the conductor takes over from `scripts/project_flow.py`.

The harness release used is v5.0.1: `hook-runtime` 0.1.3 → 0.11.0, `verify-gate` 0.2.2 → 0.9.1, new `commits` 0.2.0
and `instruction-files` 0.1.1. Each tool is a dependency-free Node copy under `.agents/harness/<tool>/`, pinned by
hash in `.agents/harness/lock.json` and configured in `.agents/harness.json`. The copies are never edited.

After this change:

- `scripts/commitlint.py` is gone. The git hook, `pr-title` and `commit-guard` run
  `.agents/harness/commits/cli.mjs lint`.
- `docs/checks/check_agent_files.py` keeps only what is specific to veles or belongs to the old rule engine. The
  caps, notices, node files, node map, legacy files, rule files and `.claude/` links are checked by
  `.agents/harness/instruction-files/cli.mjs lint`, configured with veles's present limits and texts.
- CI runs `check` of all four tools, so a hand-edited copy or a bad settings section fails.

### What was measured before deciding

A throwaway clone was updated to v5.0.1 with the settings this change will commit.

- All four tools' `check` and `instruction-files lint` pass on the veles tree.
- 46 seeded violations, one or more per generic group of the old check (caps, notices, node files and map, legacy
  files, rule names, size, frontmatter, scope, listing, always-on set, moved rules, links): the old check and the
  new lint both fail on all 46.
- 15 edge cases: CRLF, BOM, block lists, escapes and a rule scoped to a nested node pass in both. The new lint does
  not see a symlinked `.claude/settings.json`, a missing documented OpenSpec skill, an extra `opencode.json` key or a
  dropped CODEOWNERS line. Those four stay in the veles check.
- 34 PR titles and bodies through `commits lint --title`: 0 verdicts differ from today's CI.
- `commits lint --file` (the hook mode) differs in one direction only: it accepts an empty or comment-only message, a
  leading blank line, and anything after a scissors line. git refuses an empty message and strips leading blank
  lines itself. Text below a scissors line normally stays in the message, so there the hook is weaker than today;
  `pr-title` and `commit-guard` read the whole message and still judge it.
- `commits lint --range` applies the pass patterns, so it accepts `Revert "…"` and `fixup! …`. CI must reject those
  today, so CI must not use `--range`.
- The updated `hook-runtime` writes a 30-second timeout for `PreToolUse` where 0.1.3 wrote 10. The old check fails on
  it until its expected value changes. `opencode.json` does not change.
- Not measured: the updated runtime and gate inside a live session. The change is accepted only after a live run of
  the gate on an edit, a ticked task and a turn end. Open sessions need a restart to pick up the new tools.

## Alternatives Considered

### Alternative A: Replace each checker in place, keep a trimmed veles check
- **Approach**: install the tools, point the three commit callers at `commits`, delete the generic groups from
  `check_agent_files.py` and run `instruction-files lint` beside it in the same CI job.
- **Pros**: one owner per rule; the check's file name, CI job and command stay, so `docs/` and the later pull
  requests change little; one revert undoes the change.
- **Cons**: `docs / agent-files` needs Node, which its workflow contract forbids today.
- **Why chosen**: see Agreed Approach.

### Alternative B: Run old and new checks side by side for a while
- **Approach**: add the new tools and keep the Python versions until a later cleanup.
- **Pros**: nothing can be lost.
- **Cons**: two sources for each limit that can drift; two findings per mistake; the cleanup is a further pull
  request. The seeded comparison already gives the evidence a trial period would.
- **Why not chosen**: it keeps the duplication this migration removes.

### Alternative C: Run the new lint in the `tooling` node, which already has Node
- **Approach**: leave the docs workflow Python-only.
- **Pros**: no change to the docs workflow contract.
- **Cons**: an edit of an `AGENTS.md` selects only `docs`, so the lint would not run on exactly the files it checks.
  Selecting `tooling` for every `AGENTS.md` edit would run Gradle and the workflow suite for a one-line text change.
- **Why not chosen**: the check would miss its own subject or cost far more.

### Alternative D: Do everything in one pull request
- **Approach**: tools, rule engine, Superspec and board together.
- **Pros**: one review.
- **Cons**: unreviewable; the rule engine changes the push gate that every later step relies on.
- **Why not chosen**: the owner chose four pull requests.

## Agreed Approach

Alternative A.

**Commit checks.** `.githooks/commit-msg` runs `lint --file`, which honours the `pass` patterns (Merge, Revert,
fixup, squash, amend). `pr-title` and `commit-guard` run `lint --title`, which ignores them. `--title` takes the
title and body as one argument, so the message file `pr-title` writes today goes away. That file was there to avoid
the argument size limit; the body already arrives in an environment variable with nearly the same limit, and an
oversized one fails the check instead of passing it.

`pr-title` keeps using the base commit's validator. While the base commit has no `.agents/harness/commits/cli.mjs`
(this pull request, or one whose base is older) it uses the `scripts/commitlint.py` of that same base commit. Today's
fallback to the pull request head's validator, with its warning, is removed: no code from a pull request ever judges
that pull request.

**Instruction-file check.** `docs / agent-files` gains the pinned `setup-node` step and the `lint` command. The
verify table gets the same command in the `docs` node, so the local gate and CI agree. The tool is not a
`docs/checks/` file, so the offline guard's scope does not change.

**What stays in `check_agent_files.py`.** Component-map overrides, the verify-table check, `opencode.json`,
CODEOWNERS, the plugin mentions, the documented skill list, `.claude/settings.json` being a regular file, and, until
the rule-engine pull request, the hook wiring, hooked-rule files, pointer block, stop predicates and delivery budget.

**Tests.** The tools have their own suites upstream. veles tests its settings: the old validator's cases and the
seeded instruction-file violations run against the real `.agents/harness.json` in `scripts/tests/`.

## Key Decisions

- Limits, texts, type list, scope pattern and the 100-character header do not change. The settings name the types and
  the header limit explicitly, so a tool update cannot change them, and the test that every type has a line in the
  commit-type guide reads them from there.
- The local hook needs Node 24 or newer instead of Python 3.8. Without it the hook fails with a message that names
  the requirement, as it does today without Python. A hook that needs no Python is an acceptance point of the
  migration.
- `Reapply "…"` is not added to the pass patterns, so the hook keeps rejecting it as today.
- The verify gate stays in its one-command form. The two-level form and the push proof come with the rule engine, as
  does the removal of `verify.py --hook`.
- Telemetry in the copied tools is off unless a developer sets an endpoint in their own
  `~/.config/agent-harness/telemetry.json`. The repository holds no endpoint and no address.

## Open Questions

None. The decisions about later pull requests (the push proof, auto-merge, reviewer rule, Status writer) are agreed
and recorded in the proposal's table.
