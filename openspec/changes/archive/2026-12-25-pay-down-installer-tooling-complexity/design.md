## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. The six modules build and check the unsigned installer input: `package_inputs.py` inventories trees and archives, `release_config.py` owns the tool lock, `assemble_unsigned.py` assembles, `development.py` serves development builds, `evidence.py` validates acceptance evidence. `nsis_model.py` and the test files only run in tests.

## Goals / Non-Goals

**Goals:**

- The 31 functions and every function split from them score 15 or less.
- The same observable behaviour: findings and their order, refusal codes and texts, inventories, archive bytes, exit codes, and what the tests assert.

**Non-Goals:**

- `correspondence.py`, `release_gate.py` and their tests, which have their own issue; new files; merging similar checks across files; changing what a check accepts.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Findings.** A checker reports the same findings in the same order. Where one finding ended the check of an item before, it still does.
- **Refusals.** The checks of a function that raises run in the old order, so that input with several faults is refused with the same code and text.
- **Archives.** A size, count or offset is checked before it drives a read or an allocation. Inflating never produces more than one byte past the declared size. The checks after the last chunk still run before the reader's caller sees the end. After a tar header is read, the extension body is read from the same position without a seek.
- **Trees.** The node, entry and byte limits count over the whole tree, and nodes count while a directory is listed. A file is opened without following links, and its size is compared again after it is open.
- **Evidence.** A capture is indexed before its path is checked, so that a repeated path is reported as such. Only a capture that passed every check can be used by a later check.
- **Development builds.** The descriptor is checked before a binary is read. A production config that exists and cannot be read is a refusal.
- **NSIS model.** An instruction outside `SUPPORTED` still raises. A jump and an effect evaluate their arguments in the old order.
- **Command line.** Options, output and exit codes stay.
- **Names the tests use.** The split functions keep their names and signatures. A function that tests replace in its module is still looked up there when it is called.
- **Contract checkers.** Every search text and every message stays. The loop over the one variable `installerBuildRoot` becomes a single check, and the `test-driver` flag goes through the general branch, which gives the same message.

## Risks / Trade-offs

- [A branch that no test runs changes] → old and new code were compared on random and directed input that reached every changed line.
- [The comparison misses a fault] → planted faults were found, as `brainstorm.md` says, and the review reads each patch against the rules above.
- [Windows and macOS behave differently from Linux, where all of this ran] → the platform-dependent calls (`os.open` flags, `os.fstat`, `is_executable`, `os.access`) keep their arguments and order. The producers run in the owner's installer workflows and are listed as NOT RUN.
- [`master` changes the same functions first] → the patch does not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
