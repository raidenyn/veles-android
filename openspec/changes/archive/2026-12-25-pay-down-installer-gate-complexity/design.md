## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `release_gate.py` signs and assembles the
installers in stages and then validates the evidence bundle. `correspondence.py` proves that a signed file holds the content
of its unsigned input; the gate runs it as a separate command.

## Goals / Non-Goals

**Goals:**

- The 40 functions and every function split from them score 15 or less.
- The same observable behaviour: verdicts, findings and their order, refusal codes and texts, reports, native commands, files left behind, exit codes, and what the tests assert.

**Non-Goals:**

- The other scripts of `native-bridge/installer/scripts/`, which have their own issue; new files; merging similar checks.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Readers.** A malformed file is rejected at the same check as before, with the same code, text and region. Bounds are checked before the bytes they cover are read. The methods of `_CodeDirectory` are called in the order in which they are written.
- **Comparisons.** Findings are added in the old order. A comparison that stopped early still stops at the same point. Nothing is listed as allowed that was not listed before.
- **Limits.** The node, depth and byte limits of property lists are checked while walking, before a value is expanded. `canonical_plist` still calls itself by its module name.
- **Stage start.** Stage name, descriptor, authorization, policy, credentials and inputs are checked in this order, before the scratch directory exists or a credential is decoded. `check_stage_inputs` looks up the stage before it reads the descriptor file.
- **Stage end.** Cleanup and the removal of the scratch directory happen on every exit, also after an unexpected exception. The first failure is the one reported. A failed stage leaves only the BLOCKED marker, and reports that existed before stay.
- **Native commands.** Their order and arguments stay. The notary key is written at the same point.
- **Validation.** Every check still runs and reports when an earlier one failed, unless it returned early before. A value of a wrong type gives the same finding or the same exception.
- **Names the tests use.** `package_debug` keeps its signature. `authorize`, `package_debug` and `tools_lock` are still looked up in the module when they are called, because tests replace them there.
- **Command line.** Options, output and exit codes stay.
- **Tests.** Every assertion of a split test is in one of the tests that replace it. `build_pe` writes the same bytes, and `run_blocks` returns the same text.

## Risks / Trade-offs

- [A branch that no test runs changes] → old and new code were compared with random input and injected failures; `brainstorm.md` lists the lines that this did not reach, and the review reads those.
- [Real tools behave differently from the simulated ones] → the commands and the parsing of their output do not change; the comparator also runs against signatures that the MacBook's `codesign` and Apple made, when the MacBook can be reached.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
