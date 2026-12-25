## Design Summary

Every function in the repository gets a cognitive complexity limit of 15. Functions already above it are listed, with
their scores, in one committed baseline file. One check measures all modules and compares them with that file: no new
function may exceed 15, no listed function may get worse, and every improvement is locked in. The list is then paid down
in separate tasks.

**Why.** The repository has a cyclomatic limit for Kotlin and nothing for the other languages. The owner wants to block
new complexity now and pay down the existing excess gradually.

**Goals**

- One rule and one limit for production code, tests and tooling, in Kotlin, TypeScript/JavaScript, Python and Rust.
- A change that adds complexity fails locally in the verify gate and in CI.
- An agent knows the limit before it writes code, and hears about a violation at the end of the same turn, not at the
  end of the task.
- The baseline file is the visible pay-down list, and it can only shrink.

**Non-goals**

- Refactoring any listed function in this change.
- Swift, shell and PowerShell: none of the chosen tools measures them.
- Replacing the existing detekt, ESLint or Clippy checks, or showing the score in editors.

**Anti-goals** (each would make this a failure even if the check runs)

- A listed function grows unnoticed.
- A file that a tool cannot read counts as clean.
- The baseline is regenerated to make a red check green.

### Current values

Measured on 2026-12-24 at `d79d4442`. Functions above 15:

| Language | Tool | Above 15 | Highest |
|---|---|---|---|
| Kotlin | detekt 1.23.7 | 20 | 77, `registerInstallerProducer` in the root `build.gradle.kts` |
| TypeScript/JavaScript | Biome 2.6.12 | 99 | 225, in `protocol/checks/` |
| Python | complexipy 9.0.0 | 134 | 247, `check_gradle` in the installer's `test_build_contract.py` |
| Rust | rust-code-analysis 0.0.25 | 55 | 41, `fragment_stream` in the host's test support |
| **Total** | | **308** | |

These numbers are for orientation. The implementation measures again and commits what it finds.

### Behaviour

**Scope.** All tracked Kotlin (`.kt`, `.kts`), TypeScript/JavaScript, Python and Rust files, except `.agents/harness/`
(an installed release), `native-bridge/feasibility/`, `native-bridge/host/vendor/`, `docs/` and `openspec/`. The
exclusions live in one list in the check's configuration.

**Rule.** A score of 15 passes and 16 fails. Tools that compare differently (detekt reports a score equal to its
threshold) are used only to report scores; the check itself does the comparison.

**Baseline.** One text file, one line per function above 15: path, function identity, score. It is sorted by path and
identity so that changes are easy to review and merge. It holds no line numbers, because they change with every edit.

**Function identity.** The path plus the function's qualified name, such as `SessionHost.handleStep`. Overloads,
platform variants of a Rust function and unnamed callbacks can still share an identity. Functions that share one are
compared as a group: their scores are sorted and matched highest to highest.

**Results of a check**

| Situation | Result |
|---|---|
| Unlisted function above 15 | Fail: name, score, limit and location |
| Listed function scores higher than its entry | Fail: both scores |
| Listed function scores lower, is now 15 or less, or is gone | Fail as "baseline out of date", with the update command |
| A tool is missing or fails, or a file cannot be parsed | Fail as an environment error, never a pass |
| Source comment or annotation that switches off the complexity rule | Fail: there are no in-code exemptions |

The exit codes follow the repository's 0/1/2 contract: 0 pass, 1 a finding, 2 a usage or environment failure.

**Update command.** It lowers and removes entries. It never raises the score of an existing entry. It adds an entry only
when existing complexity moved, never for new complexity:

- **Rename or split:** in the same file, listed functions were removed or lowered by at least the total score of the
  added entries, and each added entry scores lower than the highest function it came from (or equal, for a plain rename).
- **Move to another file:** a listed function with the same name and an equal or higher score was removed there.

So a function of 247 may become two of about 100 in one task and go lower in the next. One gap remains by choice:
within one file, paid-down complexity could be spent on an unrelated function. The new line in the baseline shows it in
review; proving that code is related would need body comparison and is not worth it.

**Protection against a hand-edited baseline.** The check also compares the committed baseline with the one on the merge
base under the same rule, so raising a number by hand fails too. The first commit of the file has no base version and is
accepted.

**Re-measuring.** The baseline's header records what the scores depend on: the tool versions, the scope and the version
of the naming rules. When a change alters any of them, old and new scores are not comparable. The check then measures the
merge base's sources with the new setup and uses that result as the base. Such a change may contain source edits, for
example the fixes that a detekt update needs, because they are judged by the same rule.

**Known in advance.** Agents learn the limit when they start, not from a failing check:

- An always-on rule in `.agents/rules/`, loaded in every session and named in the root `AGENTS.md`. In a few lines it
  states the limit of 15 for new functions, that listed functions must not get worse, that there are no exemptions, and
  what to do instead: split the function while writing it. The root file is at its cap of 40 lines, so the rule is named
  on the existing "Always on" line.
- A `show` command that prints, for given files, each listed function with its score and each unlisted function close to
  the limit. The rule tells agents to run it before they change a file, so that a plan can include the split.

**Two modes, one rule**

| Mode | Measures | Used by | Measured time |
|---|---|---|---|
| Incremental | only the files that differ from the merge base with `master`, uncommitted and untracked ones included | every turn end and ticked task, through the verify gate; the `task-end` level | about 6 s for 12 files, nearly all of it detekt's start |
| Full | every file in scope | CI, and by hand | about 25 s, nearly all of it detekt |

- Incremental mode is exact, not an estimate: a function's score depends only on its own file. It checks the changed
  files and the baseline entries of changed, renamed and deleted files.
- It switches to full mode by itself when the check, its configuration or a tool pin changes, or when the merge base
  cannot be found.
- Only the tools whose languages changed are started, and the tools run at the same time.
- Because even full mode takes about 25 seconds, the check cannot come near the turn-end limit of 1,740 seconds. Its own
  limit is 120 seconds; reaching it is a failure to report, not a reason to skip the check.

**Where it runs.** It has its own node in `.github/components.json`, selected when any measured source, the check, its
baseline or its pins change. That gives one entry in `scripts/verify-commands.json`, which puts it into the `turn-end`
and `task-end` levels, and one CI job behind the required `ci-ok`.

**Tools.** Each is pinned by exact version and verified by checksum or lockfile. They are development tools: nothing is
added to a shipped product or to a product's dependency manifest. detekt uses the version that the Android build pins.

**Home.** `verify/`, the home of the repository policy checks. Documentation is one page in `docs/`: the limit, how to
read a failure, how to update the baseline and how to pay it down. `docs/ci.md` and the node's `AGENTS.md` point to it.

### Pay-down

- Separate follow-up tasks, one or more per module, worst functions first. They are filed as issues when this change is
  merged; the owner decides when each one starts.
- Suggested order: shipped code first (Android sharing, extension connector, native host, installer), then tooling.
- Changing a listed function does not oblige anyone to refactor it, but it must not get worse.
- There is no deadline. Progress is the number of lines in the baseline.

## Outcome

Outcome: ready
Authority: owner decisions of 2026-12-24, quoted in Key Decisions
Assumptions:
- The tools can score every file in scope. Measured on 2026-12-24: Biome reported no parse error, and
  rust-code-analysis read all 113 Rust files, with function counts that match a text search in every file but one, where
  the tool found three more.
- Biome is at least as strict as the replaced plugin. Measured: it flags all 75 functions that the plugin flags, and 24
  more, because it scores some nested callbacks higher.
- Qualified names are available. detekt's text report includes a signature with the class; rust-code-analysis nests
  functions in their `impl`; complexipy prints `Class::method`. Biome reports only a location, so the check must derive
  the name from the source.

Planning tested these assumptions again on 2026-12-24 at `f2d08a6c`, with the pinned tools in a scratch directory:

- **rust-code-analysis does not read every file cleanly.** In 8 of the 113 files its parser reports `ERROR` nodes and
  still exits 0. Two newer syntax forms cause all of them: `unsafe extern "C" {` and an open range pattern
  (`65_537.. =>`). With `unsafe` and `..` blanked in those two places, in a temporary copy, no `ERROR` node is left in
  any file. Some broken code gives no `ERROR` node but a zero-width missing token; its syntax-tree dump shows both,
  and no file in scope has a zero-width token after the blanking.
- **detekt's command line cannot be used as it is.** It scores a Kotlin file that does not parse without an error, and
  it leaves out a function with `@Suppress("CognitiveComplexMethod")`. A small Java program that calls the metric class
  inside the same pinned jar (`io.github.detekt.metrics.CognitiveComplexity`) sees both. It finds the same 20 functions
  above 15 and no parse error in the 305 files. It needs 9.5 s for all of them with the JVM's C1 compiler only.
- **Biome can give the names.** A GritQL plugin makes Biome report the spans of classes, functions, bindings and calls.
  From them all 99 functions above 15 get a name, and no two share one. The parser of rust-code-analysis is no
  alternative for this: it misreads private class methods.
- **Biome's score stops at 255.** Today's highest is 225.
- **complexipy** has no dependencies, and one wheel for each Python version from 3.8. Its API ignores in-code exemptions
  when asked, and lists them. It raises an error for a file it cannot parse.
- The counts above 15 are the ones in "Current values": 20, 99, 134 and 55.
Constraints: `openspec/decision-policy.md` (new dependencies need the owner), `.license-policy.json`,
`docs/verify.md` (the command table), `ci-pipeline` spec (a workflow change updates the contract suites in the same
commit), `.agents/harness/` is read-only.

## Approach and alternatives

- **Chosen: one shared check with one baseline.** It is the only option that stops a listed function from growing and
  also shows the remaining debt. Cost: the repository maintains the check, and a rename touches the baseline.
- **Rejected: each linter with its own baseline.** detekt's baseline records that a function is exempt but not its
  score, and ESLint counts violations per file, so listed functions could grow. The debt would sit in four formats.
- **Rejected: compare each change with `master` and keep no baseline.** Every run measures two versions, renames look
  like new code, and nothing shows the remaining debt.

Tools that were tried and not chosen:

- **Clippy's `cognitive_complexity`:** scores the same code very differently (7 against 40 for `parse_request`) and sees
  only code for the platform it builds on.
- **rust-code-analysis for TypeScript/JavaScript:** it flags 143 functions where the ESLint plugin flags 75, so it is
  much further from the usual definition than Biome.

## Key Decisions

- **2026-12-24, owner, on the goal:** "block new complexity now, pay down the existing 284 gradually". The 284 came from
  the ESLint plugin; with Biome the same code gives 308.
- **2026-12-24, owner, on the approach:** "yes, the shared check with one baseline, including those dependencies". The
  dependencies named were `eslint-plugin-sonarjs`, `complexipy` and `rust-code-analysis`. The same proposal set the
  limit of 15 for all code, the local gate plus required CI, and pay-down in separate tasks.

- **2026-12-24, owner, on agents and timing:** "the limits should be obvious for agents in advance, not on the last
  step", and the check belongs in "each verification turn, if it doesnt exceed time limits", using "incremental
  verification".

- **2026-12-24, owner, on this design with Biome in place of the plugin:** "Yes, I approve." The question named the swap
  and its reason: `eslint-plugin-sonarjs` is LGPL-3.0-only and `.license-policy.json` denies `LGPL-*`.

Known risk: rust-code-analysis was last released in January 2023. If it stops reading newer Rust syntax, the check fails
visibly and the tool must be replaced; it does not silently pass.

## Work decisions

Design: detailed — the naming rules, the matching of old and new scores and the choice of the base can each be read in ways that give different verdicts.
Planning: detailed — the policy has no row that allows tasks-only planning, and the parts depend on each other in order.
Execution: direct — every part works against the same small score and baseline types in one folder, so a split would add hand-offs and no real gain.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the owner settled the approach, and the assumptions that could overturn it were measured.
- Reversible: holds — a check, its data file, a workflow and a rule are added; one revert removes them, and no requirement is removed or renamed.
- No staged review required: holds — the owner approved the new tools, no planned work meets an Ask or Stop row, and no staged review was asked for.

Re-check: holds
Batched review: 2 rounds, clean
Re-check: holds (apply)

## Decided without you

- An improvement must be recorded at once. Otherwise a function could improve and later grow back to its old score.
- No in-code exemptions.
- Entries may be added for a rename, a move or a split, as "Update command" says. The proposal the owner approved said
  only that a renamed or moved function needs its entry updated; the split case is new.
- Scores are re-measured only when the tools, the scope or the naming rules change.
- One check for all modules, incremental locally and full in CI.
- The advance notice is an always-on rule, not a hook-delivered one: it must also reach sessions that use no workflow
  skill.
- Pay-down issues #214 to #228 are filed before the pull request, not after the merge, each blocked by #210: one per
  module, and two or three where a module has more than about 40 entries (native host, installer), so that every
  baseline entry belongs to exactly one issue.

Added while planning:

- Review mode: `batch`, by the criteria.
- Re-check: holds
- Batched review: 2 rounds, clean
- Re-check: holds (apply)
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply review: no critical or high finding left. Low findings not fixed: the Kotlin helper failing (exit 2) on U+2028
  in a name or on a non-ASCII path under `LC_ALL=C`; a computed accessor after a field without a semicolon failing with
  exit 2; bare CR line endings ending in a traceback.
- **An assumption was wrong, with a fix inside the scope:** rust-code-analysis does not parse 8 files. The check blanks
  two known syntax forms in its temporary copy, and any other parse error fails the check. Adding a form is a change of
  the naming rules' version, so it re-measures the base.
- detekt's metric is called through its pinned jar, not through its command line, for the two reasons in "Outcome".
- A score of 255 from Biome always fails and is never written to the baseline, because higher values look the same.
- A split is judged by measured scores: a listed function that drops from 40 to 14 frees 26, not 40.
- `update` also refuses to raise an entry that this branch already lowered, although the merge base would allow it.
- A move and a rename of the same function in one pull request are not accepted together. Each alone is.
- Only named functions count for Kotlin and Rust, as their tools define them; code outside any function has no score.
  This matches the numbers in "Current values".
- rust-code-analysis has a ready binary for Linux x86_64 only. Other systems build it with `cargo install --locked`.
  Windows is not supported by the local check, like the rest of the verifier.
- The pay-down issues are created just before the pull request is opened, and are blocked by this issue. The way of
  working for conductor runs allows no GitHub write after the merge.
- **An assumption was wrong, with a fix inside the scope:** Biome scores no getter, setter or static block, so the
  check rewrites them to methods in its temporary copy.
- One CI job, `complexity / check`, runs the check's own tests and the full check, so the tools are downloaded once.

Left to the implementer: file names and format details, the check's language, how each tool is installed and cached, how
unnamed callbacks are named, and the wording of messages.

Added at the head review:

- Six low findings. Fixed: raising the limit ended in exit 2; a duplicated baseline row passed the incremental run; two
  first installs at once could fail; `--full` did not say that the baseline is the first; two gaps in the docs page. Not
  fixed: a change to `cli.py`, a `.grit`, a JSON or the Java file runs none of the check's tests in the local gate,
  because the name map finds no `test_<stem>.py`; CI runs them all.

## Open Questions

None.
