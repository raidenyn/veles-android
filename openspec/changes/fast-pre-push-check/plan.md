Planning: detailed

# Fast Pre-Push Check Implementation Plan

**Goal:** Bring the check before a push to about 3 minutes or less for a usual change in a built checkout.

**Architecture:** Three table entries leave the task gate; the push check reads the same remembered passes as the turn-end
command; the key of a pass gains the tracked state, which makes the reuse safe. Task 1.1 comes before 1.2, because 1.2 without
it would accept a pass that did not see a new file.

**Tech Stack:** Python 3.8 standard library, JSON, `unittest`.

**Constraints:** no edit under `.agents/harness/`; no test that sleeps or reads the clock; the table is the single source of commands.

---

## Task 1: Reuse passes at the push check (1.1, 1.2)

**Files:** `scripts/verify.py`, `scripts/verify_gate.py`, `scripts/tests/test_verify_fingerprint.py`, `scripts/tests/test_verify_gate.py`

- [ ] **Step 1:** In `RememberedLookupTest`, record a pass with `FakeGit(untracked=[EXT])`, look it up with
  `FakeGit(diff=[EXT], index={EXT: ...})` and expect the commands to run. Add the opposite case: `unstaged=[EXT]` with the file in the
  index, then `diff=[EXT]`, expects `PASS (remembered)`.
- [ ] **Step 2:** In `PushRun`, expect `("task", None, True, 1100.0)` from `run_gate` on a clean checkout.
- [ ] **Step 3:** Run `python3 -I -m unittest discover -s scripts/tests -p 'test_verify_[fg]*.py'`: the untracked case and the push case fail.
- [ ] **Step 4:** In `_files_digest`, append `path in index` to both entries of a changed path; set `FINGERPRINT_VERSION = 2`.
- [ ] **Step 5:** In `push_run`, return `deadline, True`; correct the docstrings of both modules.
- [ ] **Step 6:** Run step 3 again: all pass.

## Task 1b: Declare files of other nodes (1.3)

**Files:** `scripts/verify-commands.json`, `scripts/tests/test_verify_fingerprint.py`, `docs/verify.md`

- [ ] **Step 1:** With the real table and a `FakeFs`, compute `_inputs_digest` for each pair of command and file named in D4 of
  `design.md`, change the file's bytes and expect another digest. It fails for the undeclared ones.
- [ ] **Step 2:** Add the files to the `inputs` of `tooling.scripts-test`, `tooling.root-aliases`, `docs.gate-b-matrix` and `docs.tests`.
- [ ] **Step 3:** Run the test again; add the known limit to `docs/verify.md`.

## Task 2: Leave the slow checks to CI (2.1)

**Files:** `scripts/verify-commands.json`, `scripts/tests/test_verify_plan.py`, `scripts/tests/test_verify.py`

- [ ] **Step 1:** In `test_verify_plan.py`, plan `android` and `supply-chain` with the real table: the task gate lists the three ids as
  `NOT RUN (branch gate only: <id>)` and plans none of them, the branch gate plans them.
- [ ] **Step 2:** Set `"kind": "test"` for the three entries.
- [ ] **Step 3:** `test_mixed_failure_and_skip` needs a check that wants a JDK: use `android.detekt` instead of `android.lint`.
- [ ] **Step 4:** Run every module of `scripts/tests` with `VELES_GIT_CLIFF` and `VELES_GITLEAKS` set, as `./gradlew scriptsTest` does.

## Task 3: Documentation and measurement (3.1, 3.2)

**Files:** `docs/verify.md`, this file

- [ ] **Step 1:** Update "The two gates", "Entries and kinds", "Remembered passes", "The verify gate" and known limit 9.
- [ ] **Step 2:** Run `check_agent_files.py`, `check_offline.py` and `check_site.py` with `--root .`.
- [ ] **Step 3:** In a built checkout, add a function to `RegexMessageHandler.kt`, time `verify_gate.py` and then the push check, restore
  the file and record the times below.

### Measured

2026-12-24, 6 CPUs shared with other sessions (load average 27 to 34), this branch with the Android edit, so the nodes `android`,
`docs` and `tooling` were selected:

| Run | `verify_gate.py` | push check |
|---|---|---|
| first edit, `android/` never built in this worktree | 910 s | 6 s |
| second edit, built checkout | 172 s | 3 s |

The push check ran through `push_run` without the clean-checkout refusal, because the edit was temporary and not committed.
