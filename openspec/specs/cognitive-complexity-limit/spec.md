# cognitive-complexity-limit Specification

## Purpose

Keeps the cognitive complexity of every Kotlin, TypeScript/JavaScript, Python and Rust function at or below 15, with a committed baseline of the existing excess that can only shrink.

## Requirements

### Requirement: One limit for all measured code
The repository SHALL have one check, `python3 -I verify/complexity/cli.py check`, that scores the cognitive complexity of every function in its tracked and its untracked, not ignored, Kotlin, TypeScript/JavaScript, Python and Rust files, production code, tests and tooling alike. The limit MUST be 15: a score of 15 passes and 16 fails.

#### Scenario: At the limit
- **WHEN** a new function scores 15
- **THEN** the check passes

#### Scenario: Above the limit
- **WHEN** a new function that is not in the baseline scores 16, in any of the four languages
- **THEN** the check exits 1 and prints its path, line, name, score and the limit

#### Scenario: Excluded folder
- **WHEN** a file under `native-bridge/host/vendor/` holds a function that scores 40
- **THEN** the check does not measure it

### Requirement: The exclusions are one closed list
The check's configuration SHALL hold the only list of excluded folders, and it MUST be exactly `.agents/harness/`, `native-bridge/feasibility/`, `native-bridge/host/vendor/`, `docs/` and `openspec/`.

#### Scenario: Similar name
- **WHEN** a Python file lies in a folder `docsx/`
- **THEN** the check measures it

### Requirement: The baseline lists existing excess
One text file, `verify/complexity/baseline.tsv`, SHALL list every measured function above the limit with its path, its qualified name and its score, sorted by path and name, without line numbers. Functions that share a path and a name MUST be compared as a group: equal scores first, then highest score with highest score. The file MUST record the limit, the tool versions, the scope and the version of the naming rules.

#### Scenario: Listed function gets worse
- **WHEN** a listed function with the entry 25 scores 26
- **THEN** the check exits 1 and prints both scores

#### Scenario: Improvement is locked in
- **WHEN** a listed function scores lower than its entry, scores 15 or less, or is gone
- **THEN** the check exits 1, says that the baseline is out of date and prints the update command

#### Scenario: Shared name
- **WHEN** two overloads with the entries 40 and 20 score 40 and 21
- **THEN** the check exits 1 for the second and accepts the first

#### Scenario: Unchanged code
- **WHEN** lines are added above a listed function and its score stays the same
- **THEN** the check passes without a change of the baseline

### Requirement: A hand-edited baseline fails
The check SHALL also compare the measured scores with the baseline of the merge base with `origin/master`, under the same rule as the update command. When the merge base has no baseline, the baseline is accepted as the first one, and the output MUST say so. When the recorded tool versions, scope, limit or naming rules differ from the merge base's, the check MUST measure the merge base's sources with the current setup and use that result.

#### Scenario: Number raised together with the code
- **WHEN** a pull request raises a function from 25 to 30 and its baseline entry to 30
- **THEN** the check exits 1

#### Scenario: Number raised alone
- **WHEN** a pull request raises only a baseline entry and leaves the code
- **THEN** the check exits 1

#### Scenario: Entry deleted by hand
- **WHEN** a pull request deletes the entry of a function that still scores above 15 and changes no source file
- **THEN** the incremental and the full check exit 1

#### Scenario: Tool update
- **WHEN** a pull request changes a tool version, and every function scores the same or lower than the merge base's sources do with the new version
- **THEN** the check passes with a baseline written by the update command, also when its numbers are higher than the old file's

### Requirement: The update command never accepts new complexity
`python3 -I verify/complexity/cli.py update` SHALL lower and remove entries, and MUST NOT raise the score of an existing entry. It MUST add an entry only for existing complexity that moved since the merge base. When it refuses, it MUST write nothing, print the reasons and exit 1.

#### Scenario: Split
- **WHEN** a listed function of 247 becomes two functions of 120 and 100 in the same file
- **THEN** the update command removes the old entry, adds both, and the check then passes

#### Scenario: Rename
- **WHEN** a listed function of 40 is renamed in its file and still scores 40
- **THEN** the update command replaces the entry

#### Scenario: Move
- **WHEN** a listed function `SessionHost.handleStep` of 40 moves to another file as `StepHandler.handleStep` and scores 40
- **THEN** the update command replaces the entry

#### Scenario: New complexity
- **WHEN** a new function scores 30 and no listed function was lowered or removed
- **THEN** the update command exits 1 and the baseline file is unchanged

#### Scenario: Split that adds complexity
- **WHEN** a listed function of 40 drops to 14 and a new function of 30 appears in the file
- **THEN** the update command exits 1, because only 26 was freed

### Requirement: Moved complexity is defined narrowly
Added entries SHALL count as moved within a file only when its listed functions were removed or lowered by at least the total score of the added entries, and each added entry is lower than the highest of them or equal to a removed one. An added entry SHALL count as moved from another file only when a listed function with the same last name part and an equal or higher score was removed there.

#### Scenario: Same score under another name in another file
- **WHEN** a listed function `f` of 40 is removed from one file and a function `g` of 40 appears in another
- **THEN** the update command and the check both exit 1

### Requirement: No exemptions in the code
A source comment or annotation that switches off the complexity rule of the tool for its language SHALL be a finding, and a function with one MUST still be scored where the tool allows it.

#### Scenario: Exemption
- **WHEN** a measured file holds `@Suppress("CognitiveComplexMethod")`, a `biome-ignore` comment for the complexity rule or a `# complexipy: ignore` comment
- **THEN** the check exits 1 and prints the file and line

### Requirement: A failure to measure is never a pass
The check SHALL exit 0 for a pass, 1 for a finding and 2 for a usage or environment failure. A missing or failed tool, a tool result that does not account for every file, a file that cannot be read or parsed, and the check's own time limit of 120 seconds MUST exit 2 with the cause. A score that a tool cannot count further MUST be a finding.

#### Scenario: Missing tool
- **WHEN** a tool that the changed files need is not installed
- **THEN** the check exits 2 and names the install command, and it downloads nothing

#### Scenario: File that does not parse
- **WHEN** a Kotlin, TypeScript, Python or Rust file in the measured set has a syntax error
- **THEN** the check exits 2 and names the file

#### Scenario: Time limit
- **WHEN** a tool is still running when the limit is reached
- **THEN** the check stops it and exits 2

### Requirement: Incremental and full mode give the same verdict
Without `--full` the check SHALL measure only the files that differ from the merge base with `origin/master`, uncommitted and untracked files included, and the files whose baseline entries differ from the merge base's. Its verdict for those files MUST equal the full run's. `--full --require-base` MUST exit 2 without a merge base.

#### Scenario: Nothing measured changed
- **WHEN** only Markdown files changed
- **THEN** the check starts no tool and passes

#### Scenario: One language
- **WHEN** only a Python file changed
- **THEN** neither Java nor Biome is started

#### Scenario: Untracked file
- **WHEN** a new, untracked file holds a function that scores 16
- **THEN** the incremental check exits 1

#### Scenario: File renamed
- **WHEN** a file with listed functions is renamed and the baseline is not updated
- **THEN** the incremental and the full check exit 1 for the same functions

### Requirement: The mode and the tools follow the change
The check SHALL switch to full mode and say why when the check, its configuration or a tool version changed, or when the merge base or its baseline cannot be found. It MUST start only the tools whose languages it measures, and start them at the same time.

#### Scenario: Configuration changed
- **WHEN** a branch changes `verify/complexity/config.json`
- **THEN** the check runs in full mode and prints the reason

### Requirement: Tools are pinned and verified
Each tool SHALL be pinned by exact version in the check's own pin file and verified by a SHA-256 digest, or by the lockfile of its published crate where no binary exists, before it is used. The detekt version MUST equal the one the Android build pins, and a difference MUST exit 2. No tool MUST appear in a product's dependency manifest.

#### Scenario: Changed download
- **WHEN** a downloaded tool does not match its digest
- **THEN** the install command exits 2 and leaves no usable tool behind

#### Scenario: Different detekt version
- **WHEN** `android/gradle/libs.versions.toml` names another detekt version than the pin file
- **THEN** the check exits 2 and names both versions

### Requirement: The check runs at every verification turn
`scripts/verify-commands.json` SHALL run the incremental check as a `check` of the node `complexity`, so that the `turn-end` and `task-end` levels of the verify gate run it whenever a measured source, the check, its baseline or its pins changed.

#### Scenario: Turn end
- **WHEN** an agent adds a function that scores 16 in any module and ends its turn
- **THEN** the turn-end level fails and names the function

### Requirement: Agents know the limit in advance
An always-on rule SHALL tell every agent session, before it edits code, the limit of 15 for new functions, that a listed function must not get worse, that there are no exemptions, and to split a function while writing it. It MUST name `python3 -I verify/complexity/cli.py show <files>`, which prints for the given files each listed function with its score and each other function that scores 11 or more.

#### Scenario: New session
- **WHEN** an agent session starts in the repository and has read no file
- **THEN** the limit and the `show` command are in its context

#### Scenario: Show
- **WHEN** `show` is given a file with a listed function of 40, one of 12 and one of 3
- **THEN** it prints the first two and exits 0

### Requirement: The limit is documented
`docs/cognitive-complexity.md` SHALL explain the limit, how to read each failure, how to install the tools, how to update the baseline, how to update a tool and how to pay the baseline down. `docs/ci.md` and `verify/AGENTS.md` MUST link it.

#### Scenario: Reader follows a failure
- **WHEN** a contributor looks up a message of the check in the page
- **THEN** the page says what it means and what to do
