## Context

`brainstorm.md` holds the approved design, the owner's decisions and the measurements. This file adds what two
implementers could otherwise decide differently: how scores are taken, how functions are named, how old and new scores
are matched, and what the base is.

Constraints: `.license-policy.json`; `docs/verify.md` (command table); the `ci-pipeline` spec (a new workflow moves with
its contract suites); `.agents/harness/` is read-only; `.agents/rules/repo-no-time-based-tests.md`; the 40-line cap of
the root `AGENTS.md`; an `AGENTS.md` must not repeat a command of the table.

## Goals / Non-Goals

**Goals:** the same verdict from the incremental and the full run; no way for a tool failure, an unreadable file or an
in-code exemption to look like a pass; a verdict that a reader can check by hand from the baseline.

**Non-Goals:** scores for code outside named functions; Windows as a local platform for the check; editor integration.

## Decisions

### D1 Layout

Python, standard library only, 3.8 compatible, started as `python3 -I verify/complexity/cli.py <command>`. Python is
chosen because complexipy is a Python extension module and `scripts/verify.py` already requires `python3`.

| File in `verify/complexity/` | Responsibility |
|---|---|
| `cli.py` | arguments, choice of mode, messages, exit codes, time limit |
| `config.json` | limit 15, `near` 11, extensions per language, excluded prefixes, `rulesVersion`, 120 s |
| `tools.json` | tool versions, URLs, SHA-256 digests per platform |
| `toolbox.py` | install and locate the tools |
| `sources.py` | tracked and changed files, merge base, file contents of a commit, the staging copy |
| `kotlin.py` + `KotlinScores.java` | Kotlin scores |
| `script.py` + `biome.json`, `names.grit` | TypeScript/JavaScript scores |
| `python_lang.py` | Python scores |
| `rust.py` | Rust scores |
| `measure.py` | runs the languages at the same time and joins their results |
| `ratchet.py` | the comparison; pure functions |
| `baseline.py` | reads and writes `baseline.tsv` |
| `baseline.tsv` | the pay-down list |
| `tests/` | `unittest` suites, one per module |

### D2 Tools

Installed to `$VELES_COMPLEXITY_CACHE`, else `${XDG_CACHE_HOME:-~/.cache}/veles-complexity`, in
`<tool>/<version>-<first 12 of the digest>/`. All worktrees of a machine share it. A download is checked against its
SHA-256 before anything is unpacked, then moved into place with one rename. `check`, `update` and `show` never download:
a missing tool exits 2 and names the `install` command.

| Tool | Source | Platforms |
|---|---|---|
| detekt 1.23.7 | `detekt-cli-1.23.7-all.jar` from Maven Central | any with Java 21 |
| Biome 2.6.12 | release binary | Linux and macOS, x86_64 and arm64 |
| complexipy 9.0.0 | wheel from PyPI | CPython 3.8 to 3.14 on Linux x86_64/arm64 (glibc) and macOS arm64 |
| rust-code-analysis 0.0.25 | release archive; elsewhere `cargo install --locked --version 0.0.25 rust-code-analysis-cli` | Linux x86_64; macOS and Linux arm64 through cargo |

The detekt version must equal `detekt` in `android/gradle/libs.versions.toml`; a difference exits 2 and says to change
the pin. Alternative rejected: npm for Biome. It would add the package to `verify/package-lock.json` and so to the
licence and install-script policies, for no gain over a checksum.

### D3 Every tool reads a staging copy

The files to measure are written to a temporary folder as `head/<path>` and, when the base is measured too,
`base/<path>`. So one start of a tool measures both trees, no configuration file or ignore file of the repository
changes a result, and Rust sources can be adjusted (D5) without touching the checkout. A base file with the same path
and content as the head file is not measured twice. Each adapter gets explicit file names and must account for every one
of them. A file that is missing from a tool's answer is an error.

### D4 Scores and names

A name is the chain of enclosing named scopes and the function's own name, joined with `.`; runs of white space become
one space.

| Language | Score | Functions | Name |
|---|---|---|---|
| Kotlin | `CognitiveComplexity.calculate(function)` from the pinned jar | named functions, not those inside another function (their score is in the outer one, as in detekt's rule) | classes, objects, `Companion`, function |
| TypeScript/JavaScript | Biome `noExcessiveCognitiveComplexity` with maximum 1, so scores from 2 are reported | everything Biome scores | D6 |
| Python | `file_complexity(no_ignore=True, with_plans=False)` | everything complexipy lists, without module code | its `A::b` written `A.b` |
| Rust | `metrics.cognitive.sum` | function spaces that are not `<anonymous>` | `impl` or `trait` name, function; `mod` is not part of it |

A TypeScript/JavaScript function that Biome does not report counts as 0. A score of 255 or more from Biome is a finding
("too high to compare"), because Biome stops counting there; `update` refuses it.

### D5 Files that do not parse

| Language | Detected by |
|---|---|
| Kotlin | any `PsiErrorElement` |
| TypeScript/JavaScript | any diagnostic outside the complexity rule, the name plugin and `suppressions/*` (a comment about a rule that is off here); also a `summary` count that differs from the number of files |
| Python | the `ValueError` of complexipy |
| Rust | in the tool's syntax-tree dump (`-d`), a node named `ERROR` or a node whose start equals its end |

Before Rust files are staged, two newer forms that the tool's 2023 parser does not know are blanked with spaces, so
positions stay the same and no branch is added or removed: `unsafe` in `unsafe extern "…" {`, and `..` of an open range
pattern directly before `=>`, `if` or `|`. The dump is about 1 MB per file, so files are dumped in up to four processes
and read as a stream. The dump does not name its file; when it shows a problem, the files of that process are dumped one
by one to name it.

Biome scores no `get`/`set` accessor and no static initialization block. A first Biome run with `accessors.grit`, over
the files that hold one of those words, reports their spans. In the staged copy the `get` or `set` keyword is blanked
and `static` becomes a method name `_sb_()` of the same length, so all of them are scored as methods; a static block
keeps the name `static`. Biome reads more forms of its suppression comment than a pattern would catch, so every
`biome-ignore` in the staged copy is renamed first and the exemption is reported from the original text.

### D6 Names in TypeScript/JavaScript

`names.grit` makes Biome report the span and text of classes, namespaces, functions, methods, accessors, constructors,
static blocks, function expressions, arrows, property and variable bindings, assignments and calls. It runs only for
files that hold a score above 15 or a baseline entry, and for `show`. When the base is measured too, a file that needs
names in one tree gets them in both. For a score's position take the innermost function
span that contains it, then walk outwards:

- a named class, namespace or function gives its name; a constructor `constructor`, a static block `static`, an unnamed
  default export `default`;
- an unnamed function or class directly inside a binding gives the binding's name, without quotes;
- directly inside a call it gives `callee("title")` with the first argument when that is a string literal, else
  `callee(callback)`, where `callee` is the last identifier of the called expression, or `call` when there is none;
- otherwise it gives `<anonymous>`;
- other bindings and calls on the way add nothing.

Biome's columns count code points. A function without any containing span is an error.

### D7 Baseline file

```
# Cognitive complexity baseline: the functions above the limit. See docs/cognitive-complexity.md.
# Change it only with: python3 -I verify/complexity/cli.py update
# setup: limit=15 rules=1 scope=<12 hex> detekt=1.23.7 biome=2.6.12 complexipy=9.0.0 rust-code-analysis=0.0.25
<path>TAB<name>TAB<score>
```

Sorted by path, then name (both by code point), then score from high to low. `scope` is a digest of the extensions and
exclusions. Repeated path and name are allowed: they are a group. A line that does not match, a duplicate header or a
wrong order is an input error (exit 2). The file has its own entry in `global-overrides`, so that a change of the list
selects only the `complexity` node.

### D8 Matching

For one path and name, first pair equal old and new scores, then sort the remaining old and new scores from high to low
and compare them pairwise. Pairing equal scores first keeps an unchanged overload apart from one that was renamed or
moved. In rare mixes of a group, a move and a split it refuses more than the plain order would, never less.
`transition(old entries, measured scores)` decides whether complexity only shrank or moved. The new side holds **all**
measured scores of the group, also those of 15 or less:

- new above old: **raised**, never allowed;
- no old partner and new above 15: **added**;
- new below old, or no new partner (0): **freed** by the difference. It is **gone** when the new score is 0.

Then for each file with added entries:

1. **Rename or split.** Allowed when the sum of the added scores is at most the sum freed in that file, and each added
   score is lower than the highest old score that was freed there, or equals the old score of a gone entry (each gone
   entry serves one added entry).
2. **Move.** When 1 fails, added entries are matched from high to low with gone entries of **other** files that have the
   same last name and an equal or higher old score; the smallest sufficient one is taken, then the first by path. Each
   serves once. What is left must pass 1. A gone entry used here no longer counts as freed in its own file, and that
   file is judged again.

Judge the files in path order. A file that is judged again goes through steps 1 and 2 again, with the moves it already
has, and this repeats until no file changes. It ends, because each move uses up one gone entry. So two moves in a chain
(`f` from `a` to `b`, `m` from `c` to `a`) both pass.

The last name is the part after the last `.`; a name that ends with `)` or `>` is an unnamed callback and must match as a
whole.

### D9 What the check compares

`T = transition(base entries, measured)` and `D = difference(own baseline, measured above 15)`.

| Finding | Message |
|---|---|
| raised or not allowed added in `T`, or measured above the own entry in `D` | "new function above the limit" or "got worse", with path, line, name, score, and limit or entry |
| any other difference in `D` | "baseline out of date", with the update command |
| in-code exemption in a measured file | "exemption is not allowed", with the line |
| baseline file missing although the base has one | "baseline is missing" |

A number raised by hand is thus always found: either the function does not score that high (`D`), or it does and `T`
rejects it.

**Base entries** come from the merge base of `origin/master` and `HEAD`:

- its `baseline.tsv`, when its `setup` line equals the current one;
- its sources measured with the current tools, when the `setup` line differs;
- none, when the merge base has no such file: this is the first commit, and only `D` is judged. The output says so.

An own baseline with another `setup` line than the current one is one "out of date" finding in place of `D`, because its
numbers come from other tools; `T` is judged as usual.

**Exemptions:** Kotlin `@Suppress`/`@SuppressWarnings` (also `@file:`) with `CognitiveComplexMethod`, `complexity` or
`all`, each also with the prefix `detekt:` or `detekt.`; a `biome-ignore`, `biome-ignore-all` or `biome-ignore-start`
comment for `lint`, `lint/complexity` or `lint/complexity/noExcessiveCognitiveComplexity`; for Python what complexipy's
`collect_all_ignored_locations` returns. rust-code-analysis has none.

### D10 Modes

`check` is incremental. It measures the files in scope that differ from the merge base (working tree, index and
untracked files included, ignored files not) and the files whose entries differ between the own baseline and the base's.
It becomes full by itself, and says why, when the `setup` lines differ, when a file in `verify/complexity/` other than
`baseline.tsv` and `tests/` changed, when the base has no baseline, or when there is no merge base. `check --full`
measures everything. With no merge base only `D` is judged; `--require-base`, which CI uses, makes that exit 2.

The verdicts agree because a score depends only on the function's own file, and because a file that neither changed nor
has a changed entry cannot differ from the base, which passed.

### D11 Update

`update` always measures everything. It refuses, prints the findings and writes nothing (exit 1) when `T` has a finding,
when a score is above the own entry under the same `setup` line, or when there is an exemption. Without a base it uses
the own baseline as the base; without either it writes the first file.

### D12 Time limit and exit codes

One deadline of 120 s, on an injected monotonic clock, covers the whole run. Every process gets the time that is left;
reaching it stops the processes and exits 2. Exit codes: 0 pass, 1 finding, 2 usage, missing or failed tool, unreadable
file, time limit. An unexpected exception also exits 2.

### D13 Component map, verify table and CI

- Node `complexity`, `release: false`, job `check`. `paths`: `android/`, `web-extension/`, `rust/`, `protocol/`,
  `scripts/`, `.githooks/`, `verify/complexity/`, `verify/test/`, `verify/lib/`, each measured top-level `verify/*.mjs`
  file by its exact name (a new top-level file must stay unaccounted until someone lists it, as today), the parts of
  `native-bridge/` that the nodes `bridge-scaffold`, `native-host` and
  `installer` own, and the three root build files. `native-bridge/feasibility/` stays unowned.
- `supply-chain` gains `verify/complexity/`, because the remote-code scan reads it. `global-overrides` maps
  `verify/complexity/baseline.tsv` to `complexity` only.
- Table: `complexity.check` (`check`, `"reuse": false`, because it reads the merge base) and `complexity.tests` (`test`,
  related by name). Exit 2 maps to a fix that names `install`.
- `check-complexity.yml` has one job `check`: checkout with full history, Java, `install`, the tests, then
  `check --full --require-base`. It is a scope of the remote-code scan.

## Risks / Trade-offs

- [rust-code-analysis is from January 2023 and may meet more new syntax] → the check exits 2 and names the file; a form
  is added to the two of D5, or the tool is replaced.
- [Biome calls its JSON report experimental] → the version is pinned, and an unknown shape is an error.
- [The Java helper uses classes inside detekt that are not a public API] → the version is pinned, and a test compares
  its scores with detekt's own command line on a sample.
- [A paid-down score may be spent on an unrelated function of the same file] → accepted by the owner; the new line in
  the baseline shows it.
- [Two pull requests change neighbouring baseline lines] → an ordinary merge conflict; take `master`'s version of the
  file, finish the merge, then run `update`. The docs page says so, also for a clean
  merge of a `master` with another `setup` line.
- [Every edit of a Kotlin file costs a JVM start at the turn end, about 4 to 6 s] → accepted in the approved design.

## Migration Plan

Merge, then each machine runs `install` once; until then the gate reports `NOT RUN` with that command. Open pull
requests that add complexity fail after they take in `master`. To go back, revert the commit.

## Open Questions

None.
