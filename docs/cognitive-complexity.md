# Cognitive complexity limit

No new function may score above **15** on cognitive complexity, in Kotlin, TypeScript/JavaScript, Python and
Rust, production code, tests and tooling alike. Each branch, loop and catch adds one, and one more for every
level it is nested in. 15 passes, 16 fails.

The functions that were above the limit when the check arrived are listed in
`verify/complexity/baseline.tsv`. A listed function may stay above 15, but it may not get worse. The list only
shrinks.

## What is measured

| Language | Scored by | Functions |
|---|---|---|
| Kotlin | detekt's `CognitiveComplexMethod` metric | named functions; a function inside a function counts in the outer one |
| TypeScript/JavaScript | Biome `noExcessiveCognitiveComplexity` | functions, methods, arrows, constructors, accessors and static blocks |
| Python | complexipy | functions and methods |
| Rust | rust-code-analysis | named functions; a closure counts in its function |

Every tracked and untracked, not ignored, file of these languages is measured. Excluded: `.agents/harness/`,
`native-bridge/feasibility/`, `native-bridge/host/vendor/`, `docs/` and `openspec/`. The list is in
`verify/complexity/config.json`. Code outside a function has no score.

## Install the tools

```bash
python3 -I verify/complexity/cli.py install
```

The tools go to `$VELES_COMPLEXITY_CACHE`, else `~/.cache/veles-complexity`, shared by all worktrees. Each
download is checked against its SHA-256. The check needs Java 21 and Python 3.8 or later. It runs on Linux
and macOS on Apple silicon (complexipy has no build for Intel Macs): rust-code-analysis has a ready binary for Linux x86_64 only, other systems build it with `cargo`.
complexipy has no build for Python 3.8 on Linux x86_64.

## Commands

| Command | What it does |
|---|---|
| `python3 -I verify/complexity/cli.py check` | scores the changed files; the verify gate runs it at every turn end |
| `... check --full` | scores every file, as CI does |
| `... show <files>` | each listed function and each function that scores 11 or more |
| `... update` | rewrites the baseline after an improvement, rename, move or split |

## Read a failure

| Message | Meaning | What to do |
|---|---|---|
| `scores N, the limit is 15: new function above the limit` | a new function is too complex, or the complexity of a listed one grew | split the function |
| `scores N, its baseline entry is M: a listed function got worse` | a listed function scores more than its entry | keep the change out of it, or split it |
| `scores N, its baseline entry is M: baseline out of date` or `it has no baseline entry` | the list does not say what the code says | run `update` and commit the file |
| `baseline out of date: its setup line differs` | the limit, a tool version or the scope changed | run `update` |
| `too high to compare` | Biome stops counting at 255 | split the function |
| `exemption is not allowed` | a comment or annotation switches the rule off | remove it and split the function |
| `baseline.tsv is missing` | the list was deleted | restore it from `master` |

Exit codes: `0` pass, `1` a finding, `2` the check could not measure: a missing or failed tool, a file that
does not parse, the time limit of 120 seconds or a usage error. A `2` is never a pass. A missing tool names the
`install` command.

## Update the baseline

`update` lowers and removes entries and never raises one. It adds an entry only when existing complexity moved:

- **Split:** a listed function of 247 becomes two functions of 120 and 100 in the same file.
- **Rename:** a listed function of 40 gets another name in its file and still scores 40.
- **Move:** a listed function moves to another file, keeps its last name part and scores no more than before.

A move and a rename of one function in one pull request are not accepted together; use two pull requests.
If you lowered a function, ran `update` and then took the code back, `check` says that it got worse and
`update` refuses. Restore `verify/complexity/baseline.tsv` from `master`, then run `update`.

`update` refuses new complexity, a split that adds complexity and a score of 255. After a merge conflict in the
file, or a merge of a `master` with another setup line, take `master`'s version, finish the merge and run
`update`.

## Pay the list down

Take the worst scores first. There is no deadline; the number of lines is the progress. A pay-down change
splits, renames or moves only and changes no behaviour, then runs `update`.

## Change a tool

1. Change the version, URL and digest in `verify/complexity/tools.json`. detekt changes together with `detekt`
   in `android/gradle/libs.versions.toml`.
2. If Rust syntax is not understood, add the form to `rust.adjust`. If Biome misses a kind of function, add it
   to `accessors.grit` and `script.adjust`. Raise `rulesVersion` in `config.json` when naming or scoring rules change.
3. Run `update`. The check then measures the merge base with the new tools, so higher numbers from the tool
   itself pass while new complexity still fails.
