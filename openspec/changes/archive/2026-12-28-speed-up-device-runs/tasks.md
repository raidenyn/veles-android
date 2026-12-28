## 1. Owner input

- [x] 1.1 `docs/device-runs.md` holds the checklist, the standing answers with words and dates, the comment template, what planning does, later questions and the work during a run; every item of design D8 is there (evidence: check_agent_files and check_site at 645a678e)
- [x] 1.2 `openspec/config.yaml` has the `brainstorm` rule, `openspec/decision-policy.md` the row for the owner's comment, and the body of `repo-real-device-testing.md` the pointer; `openspec instructions brainstorm` prints the page's path and the tests of the hooked rules and agent files pass (evidence: hooked-rules tests 17/17, openspec instructions brainstorm at 645a678e)
- [x] 1.3 The device rule, its line in the root `AGENTS.md`, the two changed specs, the release runbook, `docs/device-runs.md` and the documentation page say when real devices are needed, as the owner decided on 2026-12-28; the pointer check, the agent-file check and the hooked-rule tests pass (evidence: pointers --check, check_agent_files, check_site and hooked-rules tests 17/17 at 66e1fd96)

## 2. Case, waits and hold

- [x] 2.1 `case.ts` has the types, `checkCase` and `fixedSeconds`; tests show that all problems are listed together, that every earlier case file passes, and that a fixed wait without a reason, a wrong action, a wrong platform and a wrong `needsTime` are reported (evidence: case.test.ts and waits.test.ts at 98315c9d)
- [x] 2.2 `waits.ts` waits with an injected clock; tests show success, timeout with the name of the state, and no use of the real clock (evidence: case.test.ts and waits.test.ts at 98315c9d)
- [x] 2.3 `hold.ts` holds roles in a fixed order; tests show that a second holder is refused with the role and without the id, that a failed hold frees the earlier ones, and that a killed process frees its hold (evidence: hold, config and private-data tests at 81009967)
- [x] 2.4 `config.ts` reads the private configuration and refuses a missing field and a file inside the work tree; `config.example.json` passes its check; `private-data.test.ts` fails on a made-up example of each kind and passes on the folder (evidence: hold, config and private-data tests at 81009967)

## 3. Phones and computers

- [x] 3.1 `phone.ts` does every phone action of design D9 through an injected `adb`; tests with recorded, cleaned screen dumps show that one dump per screen is used, that a missing label is named, and that each code is new, is a secret before the phone gets it and is found on the page only as itself (evidence: phone and codes tests, smoke on a real phone at d4105815)
- [x] 3.2 `computer.ts` and `remote/` do every computer action for Windows and macOS through an injected shell; tests show the script and arguments sent, the parsed answers, an unsupported platform, and the end of the observer by its stop file (evidence: computer tests; clock, hosts, observer, clipboard and radio read answered on both computers at 743221b9)
- [x] 3.3 `outside.ts` puts changes back in reverse order after success, failure and a signal, and what a killed run left open at the next start; tests show the order and that a failed restore is named and makes the run not clean (evidence: outside and store tests at e610cb73)
- [x] 3.4 `times.ts` computes and `locked.ts` builds from `sample` entries the times of an ending and the record of the locked case; tests use made-up logs, and `docs/checks/gate_c_timing.py` accepts a record of `locked.ts` (evidence: times and locked tests at 38992a5a)

## 4. Rehearsal and the tool

- [x] 4.1 `rehearsal.ts` computes the identity, stores a passed rehearsal and decides whether a run may start; tests show a changed case, tool, configuration, app, extension and host, the 60 s limit, and that `rehearsal.json` says it is no evidence (evidence: rehearsal and store tests at e610cb73)
- [x] 4.2 `run.ts` is split and runs the new steps, `--rehearse` and `--computer`, and checks, holds and gates in the order of design D5 and D6; a run with `--fake-host` in a local Chrome passes for a small case, a rehearsal of it writes no judgement, and an earlier case file still runs (evidence: fake-host run, rehearsal, misspelled selector and step, f4-shutdown case in local Chrome at e610cb73)
- [x] 4.3 `device-setup up` and `down` make and remove the test setup on Windows and on macOS, and put an earlier registration back (evidence: setup.test.ts, also for an earlier registration (neither computer had one, as the agent that ran it states); `up` on 2026-12-27 did every step on macOS and every step but `pair` on Windows, where `pair-phones` then paired the phones; `down` ended with done on both, tool at a2f49d03; rehearsals.md)

## 5. Cases

- [x] 5.1 The committed cases of design D9 exist, each with `from`, `checks` and a reason for every fixed wait; `checkCase` passes for all, and `compare.test.ts` shows that no step, control, event or picture was lost and no wait after the first disturbance is shorter without a named reason (evidence: compare.test.ts, ten deliberate breaks all caught, at 13c13e65)
- [x] 5.2 `web-extension/test/device-matrix/README.md` documents the commands, every step and action, the configuration, rehearsal, hold, restore and the list of old drivers; the Gate C runbook points to the cases and to `docs/device-runs.md` (evidence: README and runbook reviewed, check_agent_files passes, at 13c13e65)

## 6. Runs on real devices

- [x] 6.1 The devices are agreed with the threads that use them, the state to put back is recorded, and the test setup is up on Windows and on macOS (evidence: agreed with the only other thread that used the devices, state recorded before the first run, both setups up as rehearsals.md says; the agreement is the statement of the agent that ran the cases)
- [x] 6.2 `close-port` ran on Windows twice with the earlier driver and twice with the new case on the same builds; the same checks and verdict and both durations are recorded (evidence: docs/evidence/device-runs/comparison.md, case at bb4e4de0)
- [x] 6.3 A rehearsal with a deliberately broken selector, one with a broken screen label and a case with a broken step name fail before the long run and name the place (evidence: docs/evidence/device-runs/rehearsals.md, "Broken on purpose")
- [x] 6.4 Every committed case except `pair-phones`, which the setup needs first, passed a rehearsal on each of its platforms, or is listed as failing with an issue; a driver that did not run is removed and listed; the cases whose old checks could pass wrongly passed again on Windows; by the owner's decision nothing ran again on macOS, and the record names the rehearsals that are not valid there (evidence: rehearsals.md, tool at a2f49d03; failing cases #267 and #268)
- [x] 6.5 The five endings and `radio-links` ran in full on both platforms, except `close-host-killed` on Windows, which fails and has an issue; the locked-phone case and every case with a step that its rehearsal did not judge ran in full on one; a second run on a held phone was refused; a run that failed with the radio off turned it on again (evidence: rehearsals.md and hold-restore.txt, tool at a2f49d03 for the hold and restore checks)
- [x] 6.6 The records are reduced, scanned and stored under `docs/evidence/device-runs/`, an agent that ran no case checked them, and the devices are back in their recorded state (evidence: leak_scan passes with 25 private values, a separate agent checked the records and its findings are corrected, devices read again)

## 7. Close

- [x] 7.1 The complexity check, the verify gate and the extension's tests pass, and the documentation pages of the two new capabilities are prepared for the archive step; the archive step also replaces the Purpose of `real-device-testing` with "This capability defines the hook-delivered rule that requires automated tests for every behaviour change and a run on real devices for a change that touches the contract with them, and honest reporting when an environment is unavailable." (evidence: npm test 2106 passed, typecheck, lint, format, build, complexity and turn-end gate at 9c17b9da; pages staged outside git)
- [x] 7.2 The text for the pull request lists both durations, the drivers left out, the remaining fixed waits and what would need a change in the conductor or its skills (evidence: text of the pull request, prepared at 0db9cf9b)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
