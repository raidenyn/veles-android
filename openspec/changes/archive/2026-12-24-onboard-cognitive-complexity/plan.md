Planning: detailed

# Cognitive Complexity Limit Implementation Plan

> **For agentic workers:** Execution is `direct` (see `brainstorm.md`): use superpowers:executing-plans, and superpowers:test-driven-development for every task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Block new cognitive complexity above 15 in Kotlin, TypeScript/JavaScript, Python and Rust, with one shared check and one baseline that can only shrink.

**Architecture:** A Python command in `verify/complexity/` stages the files to measure, runs four pinned tools on them, and turns the results into `Score` values. Pure functions compare the scores with the own baseline and the merge base's. The verify gate runs it incrementally, CI runs it in full.

**Tech Stack:** Python 3.8+ standard library, `unittest`, detekt 1.23.7 (Java 21), Biome 2.6.12, complexipy 9.0.0, rust-code-analysis 0.0.25.

**Spec:** `openspec/changes/onboard-cognitive-complexity/specs/`, with `design.md` (decisions D1 to D13) beside it. Read both first; a "D" number below points to the design.

## Global Constraints

- Limit 15: 15 passes, 16 fails. `near` is 11. Time limit 120 s for the whole run.
- Exit codes: 0 pass, 1 finding, 2 usage or environment. An unexpected exception exits 2.
- Excluded prefixes, exactly: `.agents/harness/`, `native-bridge/feasibility/`, `native-bridge/host/vendor/`, `docs/`, `openspec/`.
- Extensions: Kotlin `.kt .kts`; script `.js .mjs .cjs .jsx .ts .mts .cts .tsx`; Python `.py`; Rust `.rs`.
- Python 3.8 compatible: no `removeprefix`, `match`, `X | Y` types or subscripted builtin types at run time.
- No test sleeps or reads the wall clock. Clocks and process runners are injected.
- New code keeps to the limit itself: no function of this change scores above 15.
- Refactor no listed function. Change no file under `.agents/harness/`. Add nothing to a product manifest.
- An `AGENTS.md` must not repeat a command line that `scripts/verify-commands.json` holds.
- Commit subjects are Conventional Commits. The check is CI tooling and no shipped product, so its commits and the pull request title are `ci(verify)`, never `feat`. End commit messages with the attribution lines of the session.

## Review Focus

- A path or test title with spaces, quotes or non-ASCII letters: it is measured, named and written to the baseline, and read back the same (Tasks 1, 4 and 6).
- A tracked file that is deleted in the working tree but not staged: it counts as gone, with no crash (Task 4).
- An empty source file: it is accounted for and gives no score, and no "missing file" error (Tasks 5 and 6).
- A checkout behind `origin/master`: files that only `master` changed are not measured, because the base is the merge base (Task 4).
- An interrupted `install`: a later run repairs it, and no half-written tool is used (Task 3).

## Order and intermediate states

Tasks 1 and 2 are pure and need no tool. Task 3 must run once on the machine before the suites of Tasks 5 to 7 can pass. Until Task 9 nothing calls the check, so the repository's own gates stay as they are. After Task 10 the check runs at every turn end, so from then on the new code must pass its own check. All suites run with:

`python3 -m unittest discover -s verify/complexity/tests -v`

Each test file starts with `sys.path.insert(0, <its parent folder's parent>)`, as `scripts/tests` does. Tests that need a real tool call `toolbox.locate(...)`; when it is missing they **fail** with the install command and never skip.

---

### Task 1: Configuration and baseline file (tasks.md 1.1)

**Files:**
- Create: `verify/complexity/config.json`, `verify/complexity/tools.json`, `verify/complexity/baseline.py`
- Test: `verify/complexity/tests/test_baseline.py`

**Interfaces — produces:**

```python
class InputError(Exception): ...            # every "exit 2" cause; str(error) is the message
Entry = NamedTuple("Entry", [("path", str), ("name", str), ("score", int)])
class Config:                               # .limit .near .time_limit .languages .excludes .rules_version
    def language(self, path) -> Optional[str]   # "kotlin" | "script" | "python" | "rust" | None when out of scope
def load_config(folder) -> Config
def setup_line(config, tools) -> str        # "limit=15 rules=1 scope=<12 hex> detekt=1.23.7 biome=... ..."
Baseline = NamedTuple("Baseline", [("setup", str), ("entries", List[Entry])])
def parse(text) -> Baseline                 # raises InputError with the line number
def render(setup, entries) -> str           # sorts, writes the three header lines of D7
```

`tools.json` holds, per tool, `version` and `platforms`, a map from platform key to `{"url", "sha256"}`. Platform keys are `linux-x86_64`, `linux-arm64`, `macos-x86_64`, `macos-arm64`, or `any`; complexipy's keys start with the Python tag (`cp314-linux-x86_64`). A platform of rust-code-analysis without a binary holds `{"cargo": true}`. `scope` is the first 12 hex digits of the SHA-256 of the JSON of extensions and exclusions with sorted keys.

- [ ] **Step 1: Write the failing tests** in `test_baseline.py`:
  - `test_round_trip`: entries with the names `Gen<'a, T>.next`, `test("é \"x\"")` and a path with a space render and parse back equal, and `render(parse(x)) == x`.
  - `test_order`: rows come out sorted by path, name, and score from high to low; a group `("a.kt","f",20)`, `("a.kt","f",40)` is written 40 first.
  - `test_malformed`: a row with two columns, a score `x`, a score of 15, a wrong order, a missing `# setup:` line and a Git conflict marker each raise `InputError` that names the line.
  - `test_language`: `a/b.kts` → `kotlin`; `x.d.ts` → `script`; `docs/checks/check_site.py`, `native-bridge/host/vendor/a.rs` and `README.md` → `None`; `docsx/a.py` → `python`.
  - `test_setup_changes_with_scope`: the setup line differs when one exclusion, the limit, `rulesVersion` or one tool version changes.
- [ ] **Step 2: Run them.** Expected: `ModuleNotFoundError: baseline`.
- [ ] **Step 3: Write the two JSON files and `baseline.py`.** These digests were taken on 2026-12-24:

  | Artifact | SHA-256 |
  |---|---|
  | `detekt-cli-1.23.7-all.jar` | `84beded283012cb2b38bcaef4996452fcd6069d2e9ca74b50eaa79e0ad21897e` (equal at Maven Central's `.sha256` and on GitHub) |
  | `biome-linux-x64` | `d28f1c467655b1e1dd0a90e3459d6f954c50a9e9f463838042fd82ddb2dee400` |
  | `biome-linux-arm64` | `2fa8e850408874cdc01302f49d5951273be076521e4d5e0872ac8d455bf9c703` |
  | `biome-darwin-arm64` | `5cbf5433d99a00f836d6082067acd1d39a973a12fb726617e4e28756ad0d93ff` |
  | `biome-darwin-x64` | `1212a6891e8437f231862df52036447e2e91315cfa2adc8e6f8905205bdd7c5d` |
  | `rust-code-analysis-linux-cli-x86_64.tar.gz` | `9ec2a217b8ff191e02dab5d5f2eee6158b63fd975c532b2c5d67c2e6c7249894` (GitHub publishes no digest for it) |

  The complexipy wheels come from `https://pypi.org/pypi/complexipy/9.0.0/json` (`urls[].url` and `.digests.sha256`): CPython 3.8 to 3.14 without the free-threaded `t` builds, for `manylinux_2_17_x86_64`, `manylinux_2_17_aarch64` and `macosx_11_0_arm64`. Biome's release tag is `@biomejs/biome@2.6.12`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `ci(verify): add the complexity baseline format and tool pins`.

### Task 2: Comparison (tasks.md 1.2)

**Files:**
- Create: `verify/complexity/ratchet.py`
- Test: `verify/complexity/tests/test_ratchet.py`

**Interfaces — consumes** `Entry`; **produces:**

```python
Score = NamedTuple("Score", [("path", str), ("name", str), ("score", int), ("line", int)])
Finding = NamedTuple("Finding", [("kind", str), ("path", str), ("name", str), ("score", int),
                                 ("reference", Optional[int]), ("line", Optional[int])])
# kinds: "new" (reference = limit), "worse" (reference = the entry), "stale" (score 0 when gone), "ceiling"
def last_name(name) -> str
def transition(old, scores, limit) -> List[Finding]     # T of D9: kinds "new" and "worse" only
def difference(own, scores, limit) -> List[Finding]     # D of D9: kinds "worse" and "stale"; "stale" also for an unlisted score above the limit
def judge(base, own, scores, limit) -> List[Finding]    # T and D joined; base None skips T; own None skips D
def entries_above(scores, limit) -> List[Entry]
```

`judge` reports one finding per function: a "new" or "worse" of `T` replaces a "stale" for the same path, name and score. With `base` None an unlisted score above the limit is "new". All results are sorted by path, name and score.

- [ ] **Step 1: Write the failing tests.** Use a helper `T(old, new)` with `{("a.kt", "f"): [40]}` maps. One test per line, each with the spec's numbers:

  | Test | Old | Measured | `transition` |
  |---|---|---|---|
  | `test_equal` | f 40 | f 40 | none |
  | `test_worse` | f 25 | f 26 | worse 26, reference 25 |
  | `test_new_16` / `test_new_15` | none | g 16 / g 15 | new / none |
  | `test_split` | f 247 | g 120, h 100 | none |
  | `test_split_keeps_original` | f 40 | f 20, g 20 | none |
  | `test_split_adds_complexity` | f 40 | f 14, g 30 | new g |
  | `test_split_piece_too_high` | f 20, h 20 | g 30 | new g (30 is not below 20) |
  | `test_rename` | f 40 | g 40 | none |
  | `test_rename_two` | f 40, h 30 | x 40, y 30 | none |
  | `test_equal_needs_a_gone_entry` | f 40, h 60 | f 40, h 16, g 40 | none (40 is below 60) |
  | `test_equal_to_lowered_only` | f 40 | f 16, g 40 | new g |
  | `test_move` | a: `SessionHost.handleStep` 40 | b: `StepHandler.handleStep` 40 | none |
  | `test_move_other_name` | a: `f` 40 | b: `g` 40 | new g |
  | `test_move_higher` | a: `f` 40 | b: `f` 41 | new f |
  | `test_move_needs_gone` | a: `f` 40 | a: `f` 16, b: `f` 24 | new f in b |
  | `test_move_source_serves_once` | a: `f` 40 | b: `f` 40, c: `f` 40 | one new |
  | `test_moved_score_is_not_freed_again` | a: `f` 40 | b: `f` 40, a: `g` 30 | new g |
  | `test_callback_moves_by_whole_name` | a: `x.forEach(callback)` 20 | b: `y.forEach(callback)` 20 | new |
  | `test_group_pairs_high_to_high` | f [40, 20] | f [40, 21] | worse 21, reference 20 |
  | `test_group_small_overload_counts` | f [40] | f [12], g 30 | new g (28 freed) |
  | `test_move_chain` | a: `f` 40, c: `m` 30 | b: `f` 40, a: `m` 30 | none |
  | `test_rename_in_group` | f [40, 20] | f [20], g 40 | none |
  | `test_file_rename` | all of a | the same names in b | none |

  And for `judge`: an entry raised by hand with unchanged code → "stale"; code and entry raised together → "worse"; an entry deleted by hand → "stale"; 40 lowered to 30 in the own baseline and now 35 → "worse", reference 30; an improvement → "stale"; `base=None` with an own baseline that matches → none; a score of 255 for a `script` file → "ceiling" (pass the ceiling per path through a `ceiling=` argument, a function from path to `Optional[int]`).
- [ ] **Step 2: Run them.** Expected: `ModuleNotFoundError: ratchet`.
- [ ] **Step 3: Implement.** D8 gives the algorithm. Split it into small functions, for example `_pair`, `_split_allowed(added, freed)`, `_assign_moves`, `_refused_in_file`. For step 2 of D8, take the moves only for files that fail step 1, then judge each file that gave a gone entry again, through both steps, until no file changes.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `ci(verify): add the complexity comparison`.

### Task 3: Tools (tasks.md 2.1)

**Files:**
- Create: `verify/complexity/toolbox.py`, `verify/complexity/cli.py` (only `install` for now)
- Test: `verify/complexity/tests/test_toolbox.py`

**Interfaces — produces:**

```python
class Toolbox:
    def __init__(self, tools, cache, platform_key, python_tag, fetch, run): ...
    def locate(self, tool) -> str           # path of the binary, jar or wheel folder; InputError names the install command
    def install(self, tool) -> str          # returns the same path; does nothing when it is there
def real_toolbox(folder, env) -> Toolbox
def check_detekt_pin(tools, versions_toml_text)  # InputError with both versions when they differ
def java(env) -> str                        # $JAVA_HOME/bin/java, else "java"
```

- [ ] **Step 1: Write the failing tests** with a fake `fetch(url) -> bytes` and a temporary cache:
  - `test_install_and_locate` for a plain binary (mode 0755), a `.tar.gz` with one member and a wheel (zip).
  - `test_wrong_digest`: `InputError` with both digests, and nothing under `<cache>/<tool>/`.
  - `test_interrupted_install`: a left-over temporary folder and a tool folder without its `.ok` marker are replaced by the next `install`; `locate` refuses the folder without the marker.
  - `test_missing_tool_names_the_command`: the message holds `python3 -I verify/complexity/cli.py install`, and `fetch` was not called.
  - `test_unsupported_platform`: `InputError` names the platform key and the tool.
  - `test_cargo_source`: on `macos-arm64`, rust-code-analysis runs exactly `cargo install --locked --version 0.0.25 --root <temporary folder> rust-code-analysis-cli`.
  - `test_unsafe_member`: an archive member `../x` raises `InputError`.
  - `test_detekt_pin`: the real `android/gradle/libs.versions.toml` agrees with `tools.json`; a text with `detekt = "1.23.8"` raises and names both versions.
  - `test_every_pin_is_complete`: each URL is `https`, each digest has 64 hex digits, and complexipy has all 21 keys.
- [ ] **Step 2: Run them.** Expected: `ModuleNotFoundError: toolbox`.
- [ ] **Step 3: Implement.** Download into a temporary folder inside the cache, check the digest, unpack, write `.ok`, then rename the folder into place (D2). `cli.py install` installs all four and prints one line per tool.
- [ ] **Step 4: Run the tests, then `python3 -I verify/complexity/cli.py install` twice.** Expected: PASS; the second run downloads nothing.
- [ ] **Step 5: Try the cargo source once on Linux:** `cargo install --locked --version 0.0.25 --root <scratch folder> rust-code-analysis-cli`, then compare its `-m -O json` output for `native-bridge/host/src` with the pinned binary's. Expected: equal. Record the result in the commit message.
- [ ] **Step 6: Commit** `ci(verify): install the pinned complexity tools`.

### Task 4: Sources (tasks.md 2.2)

**Files:**
- Create: `verify/complexity/sources.py`
- Test: `verify/complexity/tests/test_sources.py`

**Interfaces — consumes** `Config`; **produces:**

```python
class Repo:
    def __init__(self, root, config): ...
    def merge_base(self, ref="origin/master") -> Optional[str]
    def files(self) -> List[str]                    # in scope: tracked or untracked, not ignored, regular, present on disk
    def changed(self, base) -> List[str]            # every path that differs from base, deleted and out-of-scope ones included
    def files_at(self, commit) -> List[str]         # in scope, regular blobs
    def read(self, path) -> bytes
    def read_at(self, commit, paths) -> Dict[str, bytes]   # one `git cat-file --batch`; absent paths are left out
def stage(folder, tree, contents)                   # writes folder/<tree>/<path>; Rust text through rust.adjust (Task 6) is done by the adapter
```

- [ ] **Step 1: Write the failing tests** on temporary repositories (a local `origin/master` ref made with `git update-ref refs/remotes/origin/master`):
  - tracked, staged, unstaged and untracked changes are all in `changed`; an ignored file and an unchanged file are not.
  - a file deleted on disk but not staged is in `changed` and not in `files`.
  - a rename shows the old and the new path.
  - with `master` ahead of the branch point, a file changed only on `master` is not in `changed`.
  - `merge_base` is `None` without the ref and with unrelated histories.
  - names with a space, `é` and a quote come back unescaped; a tracked symbolic link to a `.py` file is left out of `files` and `files_at`.
  - `read_at` returns exact bytes, CRLF included.
- [ ] **Step 2: Run them.** Expected: `ModuleNotFoundError: sources`.
- [ ] **Step 3: Implement** with `git ls-files -z --cached --others --exclude-standard`, `git diff --name-only --no-renames -z <base>`, `git ls-tree -r -z`, `git cat-file --batch`. A failing git command raises `InputError` with its error text.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `ci(verify): read complexity sources from git`.

### Task 5: Kotlin and Python (tasks.md 2.3)

**Files:**
- Create: `verify/complexity/KotlinScores.java`, `verify/complexity/kotlin.py`, `verify/complexity/python_lang.py`
- Test: `verify/complexity/tests/test_kotlin.py`, `verify/complexity/tests/test_python_lang.py`

**Interfaces — consumes** `Toolbox`, `Score`, `InputError`; **produces**, the same for every language:

```python
Exemption = NamedTuple("Exemption", [("path", str), ("line", int), ("text", str)])
Result = NamedTuple("Result", [("scores", List[Score]), ("exemptions", List[Exemption]), ("files", List[str])])
def measure(folder, files, toolbox, run, named) -> Result
# folder: the staging folder. files: paths below it ("head/a.kt"); scores and exemptions use the same paths.
# run(argv, stdin=None) -> (code, stdout, stderr), already under the deadline.
# named: the files that need names; only the script adapter uses it.
```

`Score` stays in `ratchet.py`; put `Exemption` and `Result` in `measure.py`'s module only if no import cycle results, else in `baseline.py`.

- [ ] **Step 1: Write the failing tests** with the real tools and small sources. Kotlin:
  - names: a method `A.a`, one in a companion `A.Companion.c`, one in a named object, an extension function `ext`, two overloads `over`, a test name in backticks with spaces; a function inside a function is not listed and adds to the outer one.
  - `test_same_as_detekt`: the scores of a sample with nesting, `when`, `&&`/`||`, recursion and labels equal those of `java -jar <jar>` with `CognitiveComplexMethod` at threshold 1.
  - `@Suppress("CognitiveComplexMethod")` on a function, `@file:Suppress("detekt:complexity")` and `@SuppressWarnings("all")` are exemptions with their lines, and the function still has its score; `@Suppress("CyclomaticComplexMethod")` is not.
  - `fun a( {` raises `InputError` that names the file; an empty file gives no score and no error.

  Python: `A.m` twice for a property and its setter, `A.B.z` for a nested class, a function under `if` at module level; `# complexipy: ignore` and `# noqa: complexipy` are exemptions and the score is still there (build these comments from two strings in the test, so that the suite itself holds none); a syntax error raises and names the file; an empty file.
- [ ] **Step 2: Run them.** Expected: module errors.
- [ ] **Step 3: Implement.** `KotlinScores.java` is started as a single source file: `java -XX:TieredStopAtLevel=1 -XX:+UseSerialGC -cp <jar> KotlinScores.java <list file>`. It uses `io.github.detekt.parser.KtCompiler`, `KtTreeVisitorVoid` (`visitErrorElement`, `visitNamedFunction` without a call of `super` for functions, `visitAnnotationEntry`) and `CognitiveComplexity.Companion.calculate`. Annotations inside a function must still be found, so read exemptions in a separate pass. It prints tab-separated lines `FILE`, `FN`, `SUPPRESS` and `ERROR`; an unknown line, a non-zero exit or a missing `FILE` is an `InputError`. A JVM needs to be started once for all files. `python_lang.py` puts the wheel folder on `sys.path` and calls `file_complexity(path, no_ignore=True, with_plans=False)` and `collect_all_ignored_locations`; read the signature of the latter in the wheel's `_complexipy.pyi`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `ci(verify): score Kotlin and Python`.

### Task 6: TypeScript/JavaScript and Rust (tasks.md 2.4)

**Files:**
- Create: `verify/complexity/biome.json`, `verify/complexity/names.grit`, `verify/complexity/script.py`, `verify/complexity/rust.py`
- Test: `verify/complexity/tests/test_script.py`, `verify/complexity/tests/test_rust.py`

**Interfaces — consumes** Task 5's `measure` contract; **produces** two more adapters with it, and `rust.adjust(text) -> str`, `script.CEILING = 255`.

`biome.json` switches everything off but `complexity/noExcessiveCognitiveComplexity` (`"preset": "none"`, level `error`, `maxAllowedComplexity` 1), sets `files.maxSize` to 10000000 and `vcs.enabled` to false. The name pass uses a second configuration that adds `"plugins": ["./names.grit"]`; write it to the staging folder with the plugin's absolute path. Command: `biome lint --config-path=<folder> --reporter=json --max-diagnostics=none <files>`; exit code 1 is normal when there are diagnostics.

`names.grit` in the form that worked in planning (Biome replaces a metavariable only inside backquotes):

```grit
engine biome(1.0)
language js(typescript,jsx)

or {
  JsClassDeclaration(id=$i) as $n where { register_diagnostic(span=$n, message=`class $i`, severity="info") },
  JsFunctionDeclaration(id=$i) as $n where { register_diagnostic(span=$n, message=`function $i`, severity="info") },
  JsArrowFunctionExpression() as $n where { register_diagnostic(span=$n, message="anonymous", severity="info") }
}
```

The other nodes follow the same three forms: `JsClassExpression`, `TsModuleDeclaration(name=)`, `JsFunctionExportDefaultDeclaration`, `JsFunctionExpression`, `JsMethodClassMember(name=)`, `JsGetterClassMember(name=)`, `JsSetterClassMember(name=)`, `JsConstructorClassMember`, `JsStaticInitializationBlockClassMember`, `JsMethodObjectMember(name=)`, `JsGetterObjectMember(name=)`, `JsSetterObjectMember(name=)`, and as `binding` or `call`: `JsPropertyClassMember(name=)`, `JsPropertyObjectMember(name=)`, `JsVariableDeclarator(id=)`, `JsAssignmentExpression(left=)`, `JsCallExpression(callee=)`, `JsNewExpression(callee=)`.

- [ ] **Step 1: Write the failing tests** with the real tools. Script:
  - names, one function each: `A.run`, `A.#priv`, `A.v` (getter), `A.constructor`, `A.static`, `A.field` (arrow in a property), `m` in an object literal, `q-r` (quoted property), `N.g` (namespace), `default` (unnamed default export), `zz` (assignment), `outer.inner`, `<anonymous>` (an arrow called directly), `describe("a b").it("c")`, `rows.forEach(...)` → `forEach(callback)`, `it.each(rows)("n", …)` → `each("n")`.
  - a title with `😀 é` before the function on the same line is read correctly.
  - a source with a string that holds `=>` in a default parameter gets the right name.
  - an exemption for the complexity rule that suppresses nothing is still a finding, not an error.
  - `biome-ignore`, `biome-ignore-all` and `biome-ignore-start` for `lint`, `lint/complexity` and the full rule name are exemptions; `biome-ignore lint/style/useConst: x` is not (build the comments from two strings).
  - `function a( {` raises and names the file; an empty file; a `.tsx` file with an element.
  - 400 `if` statements in one function score 255.
  - an answer with one file fewer in `summary` (fake `run`) raises.

  Rust:
  - names: `Foo.m` in an `impl` and in an `impl Tr for Foo` (a group of two), `Gen<T>.g`, `T2.d` for a trait's default method, a function in `mod tests` without the module's name, two `cfg` variants as a group; a closure is not listed and adds to its function.
  - `adjust` blanks `unsafe` in `unsafe extern "C" {` (also across a line break) and `..` in `65_537.. =>`, keeps the length and every line break, and leaves `unsafe fn`, `unsafe {`, `0..n`, `[a, ..]` and `..=` alone.
  - `fn a( { if (` and `fn a(){ foo(1 }` (no `ERROR` node, only a zero-width token) each raise and name the file, also when a good file is in the same run; an empty file.
- [ ] **Step 2: Run them.** Expected: module errors.
- [ ] **Step 3: Implement** by D4, D5 and D6. `rust.measure` overwrites the staged files with `adjust(text)` first. Metrics: `rust-code-analysis-cli -m -O json -p <file> …` prints one JSON object per file, one after another; read them with `json.JSONDecoder().raw_decode`. Dump: `-d -j 1`, up to four processes; strip the colour codes and match `{ERROR:` or `from (r, c) to (r, c)` with equal positions. Ask for the dump only of files whose content is not blank.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `ci(verify): score TypeScript, JavaScript and Rust`.

### Task 7: Measuring together (tasks.md 2.5)

**Files:**
- Create: `verify/complexity/measure.py`
- Test: `verify/complexity/tests/test_measure.py`

**Interfaces — consumes** the four adapters, `stage`, `Toolbox`; **produces:**

```python
class Deadline:
    def __init__(self, seconds, clock): ...     # clock() -> monotonic seconds
    def left(self) -> float                     # raises InputError "time limit of 120 s reached" at 0
def runner(deadline) -> run                     # subprocess with timeout=deadline.left(); kills the process group on expiry
Measured = NamedTuple("Measured", [("head", List[Score]), ("base", List[Score]), ("exemptions", List[Exemption])])
def measure_all(head, base, config, toolbox, run, named, adapters=ADAPTERS) -> Measured
# head, base: Dict[path, bytes]. Exemptions come from head only. A base file equal to the head file is not staged twice.
```

- [ ] **Step 1: Write the failing tests** with fake adapters:
  - only languages with files are called; with no file no adapter is called and no staging folder is made.
  - scores come back with the plain path, split into `head` and `base`; an equal file is staged once and appears in both.
  - an adapter that leaves out a file raises and names it; two adapters that both raise give one error with both messages.
  - `Deadline` with a fake clock: at 119 s `left()` is 1, at 120 s it raises.
  - `runner` turns `subprocess.TimeoutExpired` (raised by an injected process starter) into `InputError` and kills the group.
  - `test_adapters_run_at_the_same_time`: two adapters wait on one `threading.Barrier(2)` with a timeout; the test passes only when both are running.
- [ ] **Step 2: Run them.** Expected: module error.
- [ ] **Step 3: Implement** with `concurrent.futures.ThreadPoolExecutor`, one worker per language, and `tempfile.TemporaryDirectory`.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `ci(verify): run the complexity tools together`.

### Task 8: `check` (tasks.md 3.1)

**Files:**
- Modify: `verify/complexity/cli.py`
- Test: `verify/complexity/tests/test_check.py`

**Interfaces — produces:** `main(argv=None, env=None, out=print, root=None, services=None) -> int`, and `plan_check(repo, config, tools, full, require_base) -> Plan` with `Plan(mode, reason, head_paths, base_entries, base_sources, notes)`. `services` carries the toolbox, clock and `measure_all`, so that tests can replace them. Options: `check [--full] [--require-base] [--base REF]`.

- [ ] **Step 1: Write the failing tests.** Most use a temporary repository, a fake `measure_all` that reads scores from comments like `# f 16` in the sources, and check exit code and output:
  - `test_16_fails_15_passes`, `test_listed_gets_worse`, `test_improvement_is_stale`, `test_entry_raised_by_hand`, `test_entry_and_code_raised`, `test_entry_deleted_by_hand` (no source changed; incremental), `test_exemption`, `test_ceiling`, `test_baseline_missing`.
  - `test_first_baseline`: the base has no file; mode full; the output holds `no baseline at the merge base`.
  - `test_same_verdict`: a table of ten edits (add, raise, lower, delete a function; delete, rename, move a file; two of them together), each run with and without `--full`; equal exit code and findings for the changed files.
  - `test_modes`: a Markdown change measures nothing; a change of `baseline.tsv` or of `verify/complexity/tests/` stays incremental; a change of `verify/complexity/names.grit`, another setup line at the base, and no merge base give full with the reason.
  - `test_setup_change_measures_the_base`: the base's file says 20 for `f` with the old setup, the fake gives 24 for the base's source and for the head; an own baseline with 24 passes, and with 24 while the head scores 25 fails.
  - `test_own_setup_is_old`: an own baseline with another setup line gives one "baseline out of date" finding and the update hint, also when a function scores higher than its old entry; new complexity against the measured base still fails.
  - `test_base_names`: with another setup at the base, a script function that scores 20 there and 14 in the head is asked by name in both trees.
  - `test_require_base`: no `origin/master` exits 2; without the option it passes with a note.
  - `test_environment_errors`: a missing tool, an unreadable baseline, the time limit and an unexpected exception exit 2, and the last line starts with `complexity: ERROR`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** by D9, D10 and D12. Output, one line per finding, then one result line:

```
complexity: FAIL a/b.py:12 Foo.bar scores 16, the limit is 15: new function above the limit; split it
complexity: FAIL a/b.py:12 Foo.bar scores 26, its baseline entry is 25: a listed function got worse
complexity: FAIL a/b.py Foo.bar scores 17, its baseline entry is 25: baseline out of date
complexity: FAIL a/b.kt:7 exemption is not allowed: @Suppress("CognitiveComplexMethod")
complexity: to update the baseline: python3 -I verify/complexity/cli.py update
complexity: PASS (incremental, 12 files, 4.1 s)
```

  The update hint appears only when every finding is "baseline out of date". Names of script functions are asked for files with an entry in the own or the base's baseline; the adapter adds files with a score above the limit itself, in both trees when either one has it. With another setup line in the own baseline, pass `own=None` to `judge` and add the one finding.
- [ ] **Step 4: Run all suites.** Expected: PASS.
- [ ] **Step 5: Commit** `ci(verify): add the complexity check command`.

### Task 9: `update`, `show` and the first baseline (tasks.md 3.2, 3.3)

**Files:**
- Modify: `verify/complexity/cli.py`
- Create: `verify/complexity/baseline.tsv` (written by the command)
- Test: `verify/complexity/tests/test_update.py`, `verify/complexity/tests/test_show.py`

- [ ] **Step 1: Write the failing tests** with the same fakes:
  - `update` accepts the spec's split (247 → 120 + 100), rename and move, and a following `check` passes in both modes.
  - it refuses new complexity, a split that adds complexity, an exemption, a score of 255, and a rise from 30 to 35 of an entry that the branch had lowered from 40; each exits 1 and leaves the file byte for byte.
  - with another setup line at the base it writes the new numbers, also when they are higher than the old file's.
  - without a base and without a file it writes the first baseline; a second run changes nothing.
  - `show a.py` prints `40 listed (entry 40)` for the listed function and `12` for the one near the limit, not the one that scores 3; a file out of scope prints `not measured`; a missing file exits 2; no argument exits 2.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** by D11. Write the file through a temporary file and one rename.
- [ ] **Step 4: Run all suites.** Expected: PASS.
- [ ] **Step 5: Write the real baseline:** `python3 -I verify/complexity/cli.py update`, then `check --full`. Expected: exit 0 in less than 60 s. Count the entries per language and compare with 20, 99, 134 and 55. A difference must be explained by commits after `d79d4442` or by this change; otherwise find the cause before going on. No entry may lie under `verify/complexity/`.
- [ ] **Step 6: Commit** `ci(verify): add the complexity baseline and its update command`.

### Task 10: Component node, CI and verify gate (tasks.md 4.1)

**Files:**
- Create: `.github/workflows/check-complexity.yml`
- Modify: `.github/components.json`, `.github/workflows/ci.yml`, `scripts/verify-commands.json`, `verify/check-remote-code.mjs`, `docs/ci.md`, `docs/verify.md`
- Test: `verify/test/workflow-contracts.test.mjs`, `scripts/tests/test_components.py`, `scripts/tests/test_verify_plan.py`, `scripts/tests/test_verify_select.py` (four exact sets gain `complexity`)

All in one commit, as the `ci-pipeline` spec asks.

- [ ] **Step 1: Change the tests first.**
  - `workflow-contracts.test.mjs`: add `complexity` to `CHECK_WORKFLOWS` and `.github/workflows/check-complexity.yml` to the scopes the scan must cover. Add a test "complexity runs its tests and the full check on the full history": the job `check` has `fetch-depth: 0`, the pinned Java setup, and exactly these commands in this order: `python3 -I verify/complexity/cli.py install`, `python3 -m unittest discover -s verify/complexity/tests -v`, `python3 -I verify/complexity/cli.py check --full --require-base`; no `if:`; `assertStepsCanFail`. Mutations that must be rejected: each command removed, `--full` removed, `--require-base` removed, `fetch-depth: 0` removed, `continue-on-error: true` added.
  - `test_components.py`: update the exact sets that gain `complexity` (the spec delta names the cases; run the suite to find the rest), and keep `test_new_verify_file_is_unaccounted` unchanged, and add: `baseline.tsv` selects only `complexity`; `verify/complexity/cli.py` selects `complexity` and `supply-chain`; every tracked file for which `Config.language` is not `None` has `complexity` among its owners or is global; `native-bridge/feasibility/` sources still select nothing.
  - `test_verify_plan.py`: with the real table, a change of `android/app/src/main/java/x/Foo.kt` plans `complexity.check` in the task gate, and a change of `verify/complexity/ratchet.py` also plans `test_ratchet.py`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Make the changes** of D13. The table entries:

```json
"complexity": {
  "commands": [
    {
      "id": "complexity.check",
      "kind": "check",
      "cwd": ".",
      "run": ["python3", "-I", "verify/complexity/cli.py", "check"],
      "requires": ["python", "java-home"],
      "reuse": false,
      "env_exit": [
        {
          "code": 2,
          "fix": "The complexity check could not measure (see its output). For a missing tool run `python3 -I verify/complexity/cli.py install`; see docs/cognitive-complexity.md."
        }
      ],
      "ci": "complexity / check"
    },
    {
      "id": "complexity.tests",
      "kind": "test",
      "cwd": ".",
      "run": ["python3", "-m", "unittest", "discover", "-s", "verify/complexity/tests", "-v"],
      "requires": ["python", "java-home"],
      "reuse": false,
      "ci": "complexity / check",
      "related": {
        "strategy": "name-map",
        "sources": "verify/complexity/*.py",
        "tests": "verify/complexity/tests/test_<stem>.py",
        "run": ["python3", "-m", "unittest", "{targets}"]
      }
    }
  ]
}
```

  `docs/ci.md` gets the tree line and the table row, `docs/verify.md` one sentence on why the check is never remembered.
- [ ] **Step 4: Run** `node --test verify/test/workflow-contracts.test.mjs`, `./gradlew scriptsTest`, `python3 -m unittest discover -s native-bridge/host/scripts -p test_build_contract.py`, `python3 -m unittest discover -s native-bridge/installer/scripts -p test_build_contract.py`, `python3 -I scripts/components.py check` and `python3 docs/checks/check_agent_files.py --root .`. They are independent; run them at the same time. Expected: PASS.
- [ ] **Step 5: Run the gate** `node .agents/harness/verify-gate/cli.mjs run`. Expected: a `complexity` line with `PASS`.
- [ ] **Step 6: Commit** `ci(verify): run the complexity check in CI and in the verify gate`.

### Task 11: The rule for agents (tasks.md 4.2)

**Files:**
- Create: `.agents/rules/repo-cognitive-complexity.md`
- Modify: `.agents/harness.json` (`instruction-files.rules.alwaysOn`), root `AGENTS.md` ("Always on" line only; the file stays at 40 lines), `docs/agent-guidance.md` where it names or counts the always-on rules
- Test: `scripts/tests/test_instruction_files.py` (the name "fourth always-on rule" becomes "extra always-on rule"), `docs/checks/test_check_agent_files.py` (`EXPECTED_REPO_RULES` gains the name in the order of `harness.json`; its comment says "four")

- [ ] **Step 1: Add the name to `alwaysOn` and run** `node .agents/harness/instruction-files/cli.mjs lint`. Expected: FAIL, the rule is missing and not listed.
- [ ] **Step 2: Write the rule:**

```markdown
---
trigger: always_on
---

Every new function in Kotlin, TypeScript/JavaScript, Python and Rust, tests and scripts included, scores at
most 15 on cognitive complexity. Each branch, loop and catch adds one, and one more for every level it is
nested in. Split a function while you write it, not after the check failed.

- Before you change a file, run `python3 -I verify/complexity/cli.py show <files>`. It lists the functions
  that are above the limit or close to it, so that your plan can include the split.
- A function listed in `verify/complexity/baseline.tsv` may stay above 15, but it must not get worse. You need
  not refactor it.
- There are no exemptions: no suppression comment or annotation, and no number raised by hand.
- After an improvement, a rename or a split run `python3 -I verify/complexity/cli.py update` and commit the
  file. When it refuses, the code got more complex: change the code.

The verify gate checks this at every turn end, and CI on every pull request: `docs/cognitive-complexity.md`.
```

- [ ] **Step 3: List it** on the "Always on" line of the root `AGENTS.md`, first by name.
- [ ] **Step 4: Run** the lint, `node .agents/harness/rule-engine/cli.mjs pointers --check`, `python3 docs/checks/check_agent_files.py --root .` `python3 -m unittest scripts/tests/test_instruction_files.py` and `python3 -m unittest discover -s docs/checks -p 'test_*.py'`. Expected: PASS.
- [ ] **Step 5: Commit** `docs(agents): state the complexity limit in an always-on rule`.

### Task 12: Documentation (tasks.md 4.3)

**Files:**
- Create: `docs/cognitive-complexity.md`
- Modify: `verify/AGENTS.md`, `docs/ci.md` (a link beside the row), `docs/reproducible-builds.md` only if it lists the files of `verify/`

- [ ] **Step 1: Write the page** with these sections: the limit and what is measured; install the tools (cache folder, platforms, Java 21); read a failure (one entry per message of Task 8, and the exit codes); update the baseline (what `update` accepts, with the split, rename and move examples of the spec; move and rename need two pull requests; after a merge conflict in the file, or a merge of a `master` with another setup line, take `master`'s version, finish the merge and run `update`); pay the list down (worst first, no deadline, the count of lines is the progress); change a tool (pin and digest, detekt together with the Android build, add a Rust syntax form, raise `rulesVersion`, run `update`); limits (code outside functions, Swift and shell, grouped names, 255).
- [ ] **Step 2: Change `verify/AGENTS.md`:** the folder also holds the CI node `complexity`; name `install`, `show <files>`, `update` and `check --full` with a link to the page. Do not write the bare `check` line, because the table holds it.
- [ ] **Step 3: Run** the docs checks: `python3 docs/checks/check_agent_files.py --root .`, `python3 docs/checks/check_site.py --root .`, `node .agents/harness/instruction-files/cli.mjs lint`. Expected: PASS.
- [ ] **Step 4: Commit** `docs: explain the complexity limit and its baseline`.

### Task 13: Proof on the real repository (tasks.md 5.1)

No app, extension or shared runtime code changes, so the real-device rule needs no device. The real environment of this change is the repository itself, a real agent session and CI. Make each edit below, run, and undo it with `git checkout` or by deleting the new file.

- [ ] **Step 1: Per language,** add a function that scores 16 to an existing file of each language, then reduce it to 15. Expected: exit 1, then 0, with `check` and with `check --full`.
- [ ] **Step 2:** Make a listed function worse; raise its entry by hand as well; raise only an entry; improve a listed function, then run `update`. Expected: 1, 1, 1, 1, then 0.
- [ ] **Step 3:** Rename the cache folder; break a Kotlin, a TypeScript, a Python and a Rust file. Expected: exit 2 each time, with the cause and the file name.
- [ ] **Step 4:** Time `check` for one Python file, for 12 files of all languages, and `check --full`. Expected: all below 120 s, the first below 2 s on an idle machine.
- [ ] **Step 5:** Let the gate catch it: with a function of 16 in place, `node .agents/harness/verify-gate/cli.mjs run` fails and names the function.
- [ ] **Step 6:** Start a fresh session, `claude -p "Without reading any file or running a command: what limit does this repository set for cognitive complexity, and which command shows the scores in a file?"`. Expected: 15 and the `show` command.
- [ ] **Step 7:** Record commands, exit codes and times for the pull request.

### Task 14: Pay-down issues (tasks.md 5.2)

- [ ] **Step 1: Group `baseline.tsv` by module** and plan one issue per module, two when a module has more than about 40 entries. Order: Android sharing, extension connector, native host, installer; then the rest of Android and the extension, `protocol/`, `verify/` and `scripts/`, the root build file.
- [ ] **Step 2: Create them** before the pull request is opened, by `follow-up-github.md` of the skill `task-run` (body file, board, Backlog, blocked by the issue of this change, read back). Each body has: the goal, the entries of the module with their scores, worst first; "split, rename or move only, no behaviour change"; how to verify (`update`, `check --full`, the module's tests, the real-device rule where shipped code changes); and that it need not be done in one pull request. Label `harness-improvement`.
- [ ] **Step 3: List them** for the pull request under "Work discovered", and in `brainstorm.md` under "Decided without you".

Expected: every baseline entry belongs to exactly one issue.
