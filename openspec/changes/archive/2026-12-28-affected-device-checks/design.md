## Context

The device matrix tool (`web-extension/test/device-matrix/`) runs one case per call. A call holds the devices, puts back what a killed run left, attaches to Chrome, reads the identity of the setup, runs the steps, ends the pages, puts everything back and writes the record. 45 cases exist; automated tests cover 26 of them in full (`coverage.json`, `docs/device-runs.md`), and 19 need a device.

What takes the time (`docs/evidence/device-runs/rehearsals.md`, `comparison.md`): each case connects both phones again, two cases wait 32 minutes for an expiry, a long run needs a rehearsal, and the identity of a rehearsal holds the hash of every file of the tool, `README.md` and `coverage.json` included. Nothing says which cases a change affects.

Constraints are in `brainstorm.md`, "Constraints". The people involved are the agent that must check a change, and the owner, whose phones and computers are used.

## Goals / Non-Goals

**Goals:**
- A typical change that touches the contract is checked in 5 minutes or less, from the start of the command to its end.
- The choice of cases is made by a command and a reviewed table.
- A case in a session has the same steps, checks and judge as alone.
- A rehearsal ends only through something that its case uses.
- The two expiry cases have a variant of about a minute on a debug build.

**Non-Goals:**
- Automated tests in place of device cases, and a change of a release build.
- A run on phones or computers from CI.
- Less than 5 minutes for every area. The cases about ending links need long quiet windows. The command says so.
- Automatic update of the table or of the times.

## Decisions

### D1. The affected cases come from a table of path patterns

`areas.json` holds two parts:

- `topics`: a name and its cases, automated ones included, for example `phone-link: [stop-app, delivery, one-phone-fails, force-stop]`.
- `areas`: ordered rows `{ "paths": [...], "topics": [...], "platform"?: "windows" | "macos", "note"?: "..." }`. The first row that matches a path wins. `*` matches inside one path segment, `**` any number of segments.

Rows for single files come first. Each root of the contract ends with a wide row (for example `native-bridge/host/src/**`), so a new or renamed file has cases without an edit. The roots are the host's sources, the vendored Bluetooth library, the installer, the Tauri package, the crypto core, `protocol/v1`, the folders `sharing`, `session`, `pairing`, `trust`, `crypto`, `delivery` and `permissions/services` of the app, the files directly in its folder `otp`, and the folders `connector`, `background`, `delivery`, `session`, `pairing` and `trust` of the extension. A row may have no topics only with a `note` that says why its files are outside the contract, for example the texts of the page. A path that matches no row is outside the contract and is not listed.

A pattern that matches no file of the repository is a **stale** pattern. The command prints it as a warning. A unit test does not fail on it, because moving an Android file would then break the CI of the extension, which does not run for that change. The wide row still covers the moved file.

A unit test checks the table itself: every named case exists; every case that is not automated is reachable; every topic is used; every contract area of the rule has a sample path that leads to at least one case; and a made-up new file under each root gets cases. Two cases are outside the table on purpose, in a part `notChosen` with a reason each: `smoke`, which always runs, and `pair-phones`, which needs phones without a pairing and belongs to the test setup.

*Alternatives*: the import graph and labels in source files, see `brainstorm.md`.

### D2. What the command does

`npm run device-affected -- <base> [--computer windows|macos]`

1. Changed files: `git diff --name-only --no-renames <base>` from the merge base with `HEAD` to the working tree, plus untracked files. Without renames a moved file counts at both places. An unknown base is an error that names it.
2. Cases: the topics of each file's row.
3. Each case goes into one of these lists: **to run**, **covered by automated tests** (`automatedCases(coverage)`), or **fails today** (a row of `coverage.json` with `fault`), which is named with its issue and is not in the command. A row can say with `faultOn` that the fault holds on one platform only; on the other one the case runs. `other-fails` fails on both, `close-host-killed` on Windows.
4. When any file matched a row with topics, `smoke` runs first, also when all other cases are covered. Without a match the command says that the change does not touch the contract and exits with 0.
5. Computers: a row without `platform` is shared code, and one computer is enough. The default is Windows. A row with `platform` puts its cases on that computer. When only one platform has rows of its own, the shared cases run there too, so that one computer is enough. When both have, there is one list and one command for each, and the shared cases go to Windows only, or to the computer that `--computer` names. A case that does not run on the chosen computer (`platforms` in the case file) is named with the computer it needs.
6. Order: `smoke`, then the linked cases (D4), then the others. This gives the longest chain.
7. Output: the files and their topics, the lists, the notes, the expected seconds of each case and in total, the extra time of the rehearsals that a long case needs, a line when the total is above 300 s, and the exact `npm run device-matrix` command.

The pure part is `affected.ts`; `affected-cli.ts` reads git and files. The expected time of a session is

`START + Σ (work(case, platform) + fixedSeconds(case)) + FRESH × (fresh starts − 1) − Σ over handed cases (fixed seconds of the ordinary ending)`.

`case-seconds.json` holds `work`: the measured seconds of a case without its fixed waits. The first values are the recorded rehearsals minus 1 s for each fixed wait. The runs of this change replace the Windows values of the cases that ran. A case without a value on a platform takes the other platform's value and is marked as an estimate. `START` and `FRESH` are in the same file.

### D3. The smoke case

`cases/smoke.json`: open the page, both phones connected, a code from phone A, end the host process, `ready` on port 2, both phones connected again, a code from phone B, the ordinary ending. It has no quiet window other than the ending's, so it stays below 60 s of fixed waits and needs no rehearsal. Its two checks both have a device reason in `coverage.json`: the radio carries the codes, and the system must end the links of a killed process.

`cases/pair-again.json`: the standard start, `ask_remove` and `confirm_remove` for phone A, one phone connected, `pair` for phone A, both phones connected, a code from phone A, the ordinary ending. Its opposite, `pair`, is noted before the removal, as today in `remove-phone`. Its check has the device reason that the pairing runs over the radio.

### D4. A chain: the page goes from case to case

A case is **linked** when it starts with the standard three steps (`open`; `text` "Connector ready."; `phones` 2), ends with the ordinary ending, and has neither `times` nor a `lock` step. The ordinary ending is a constant that is compared field by field, only `reason` aside: `click disconnect`, `phones` 1, `quiet` 5 s without a `connect`, `click disconnect`, `phones` 0, `quiet` 5 s without a `connect`. A case whose last steps differ in anything has its own check there and is not linked; `after-disconnect`, with a window of 65 s, is one. Every other case has a new field `fresh` with the reason why it needs a fresh start. A unit test demands for the committed cases that `fresh` is there exactly when the case is not linked. The tool itself accepts a case file without it and starts it fresh, so earlier case files keep working.

A linked case **hands its page on** when the next case is linked, all its steps are in a list of steps that leave the page as it was (no `control`, `copyCode`, `clipboard`, `toolbar`, `newTab`, `closeTab`, `stopWorkers`, `debugConnect`, `damageStore`, `pair`, `setHint`, `shareHint`, `pause`; no `click` on `set_automatic_copy` or `ask_remove`; no `computer` action other than `killHost`, `radioOff`, `radioOn`, `hosts`), and at its end:

- every step before the ordinary ending passed;
- exactly one connector page and one port are open, both phones are connected, and the page shows "Connector ready.", which the next case waits for;
- every change that the case made is put back, except the setting that keeps the phones awake;
- the judge finds nothing in its log. A request without an answer gets up to 10 s for this.

When a condition does not hold, the case does its ordinary ending itself, as if it were the last, and the next case starts fresh. The case counts as completed only after the last step that it has to do itself, so an ending that fails there makes it not clean. So a hand-over can be missed but not forced. All conditions are read before the page is taken from the case, so that its own ending still has the page. The session keeps the handed page until the next `Run` has it, and closes it when that never happens, for example after a signal.

The next case gets a new `Run`. Its log starts with one entry `{ "carried": <name of the case before> }` and then the entries of the open port from its opening on, numbered as port 1. So `port: 2` in a case means the same as alone, the judge sees each `connect` with its link, and a second `send` of the same record is still found. The waits for messages begin after the carried entries, so an old message cannot answer for a new step. Its `open` step takes the page instead of opening one. The other two steps of the start run as written: they check the state of the taken page.

The binding through which the tap reports can be set once per browser context. A new class `TapReports` (in `steps.ts`'s neighbour `tap-reports.ts`) sets it and passes each report to the present `Run`. The copy of the entries and the change of the receiver happen in one step without a wait; what arrives until the next `Run` exists is kept in order and given to it. The page numbers of the ports go with the page.

*Verdict.* A case that handed its page on is `clean` only when its own part is clean **and** the ordinary ending that the chain ran later is clean. Its `judgement.json` is written at once with `clean: false` and `ending: { "in": null }`, and again when the chain has ended, with the name of the case that ran the ending and its verdict. When a later case of the chain fails before the ending, the ending of the earlier cases was not shown, so they are not clean, and the output says which cases to run again. A killed session therefore leaves no record that looks clean.

The ending itself is checked by every chain: both links are ended on purpose, and nothing connects again. This check is not removed: its result counts for each case that left it.

*Alternatives*: see `brainstorm.md`.

### D5. The session

`run.ts <case.json>... <output folder> [options]`. The last argument without `--` is the folder. One case writes into the folder itself, as before. Several write to `<folder>/<case name>/` and there is a `session.json` with, for each case: name, `clean`/`not clean`/`not run`, start (`fresh`, `linked`, with the reason), seconds, the ending's case, and the total seconds from the start of the command to its end. Two cases with the same name are refused.

Before a device is touched, all cases are checked and all problems are reported together. After the devices are held and before the first step, the gate reads the identity of the setup for every case and refuses the whole session when one long case has no passed rehearsal; it prints one command that rehearses all missing ones.

Between two cases without a hand-over: the pages are closed, `settle`, everything is put back, the phones are kept awake again as the next case needs. After a failed case it is the same. When something could not be put back, or the browser cannot be reached, the remaining cases are `not run`.

The exit code is 0 only when every case ran and is clean. A signal ends the present case, puts everything back, and marks the rest `not run`. `--rehearse` works for a list too and keeps one rehearsal per case; the ending of a chain counts for each of its rehearsals in the same way.

The parts: `session-plan.ts` (pure: linked, hands on, `fresh` problems), `case-run.ts` (one case: what `execute` does today), `session.ts` (the list), `run.ts` (arguments and signals).

### D6. What a rehearsal depends on

The identity keeps its parts, with these changes:

- `tool`: only the files that the case uses, instead of all. These are the **core** (the files that `run.ts` imports, directly or through others, without `import type`), the step modules and phone action modules of the case's steps and of their opposites, and the scripts under `remote/<platform>/` of its computer actions and of their opposites, and `cases/` never. The `clipboard` step sends the script of the browser without an action, so it counts that script. The clock and hash script of the host is always used, and the observer's scripts when the case has `times`.
- `config`: the phones, the app's package and the chosen computer, as one JSON text, instead of the whole file.

For this to help, the rarely used steps leave the core. `device-steps.ts` keeps the waits, the rows, `text`, `phones`, `rowText`, `delay`, `quiet`, `phone` and `computer`. These modules are loaded with `import()` when a step needs them:

| Module | Steps |
| --- | --- |
| `steps/codes.ts` | `code`, `codeShown`, `codeAbsent`, `copyCode`, `clipboard`, the switch for automatic copy |
| `steps/peers.ts` | `pair`, `keepDevice`, `debugConnect`, `removeDebugPeer`, `setHint`, `shareHint`, `address`, `expectAddress`, `damageStore`, and the opposites |
| `steps/state.ts` | `phoneState`, `expectState`, `sample` |
| `steps/browser.ts` | `toolbar`, `tabs`, `stopWorkers`, `screenshot`, `control` |
| `phone-actions/sharing.ts` | `shareOn`, `shareOff` |
| `phone-actions/app.ts` | `stopApp`, `startApp`, `killProcess` |
| `phone-actions/lock.ts` | `lock`, `unlock` |
| `phone-actions/permission.ts` | `revokePermission`, `grantPermission` |
| `phone-actions/burst.ts` | `burst` |
| `phone-actions/lifetime.ts` | `lifetime` |

One table in `load.ts` maps each step and action to its module; the loader and `uses.ts` read it, so the two cannot differ. A record of use belongs to one case. It begins after what a killed run left was put back, and ends when the case has put its own changes back. It notes each use of a module or script, not only the first load. When a rehearsal used a file that `usedFiles` did not name, it is not kept and the run says which file. So a mistake in the table gives a refusal, never a rehearsal that is valid for too long.

`judgement.json` keeps the hashes of all sources.

A unit test proves that an edit of `README.md`, `coverage.json`, `areas.json`, another case's step module or script, or the other computer's configuration keeps the identity, and that an edit of the case, a used module, a used script, the core, a phone or the chosen computer changes it.

*Trade-off*: the core is still about 15 files, and an edit of one ends every rehearsal. That is right: every case uses them.

### D7. A shorter lifetime in debug builds

- `OtpEventBuffer` takes `lifetimeMillis: () -> Long`. It asks once when an event is offered, limits the answer to 1 s to `LIFETIME_MILLIS`, and keeps it with the event. So a later change moves no expiry, and no caller can make an event live longer than 600 s. The next expiry becomes the smallest one over all entries, because the first entry is no longer always the first to end.
- `DesktopDeliveryCoordinator` passes `::eventLifetimeMillis`. This function exists once in each build type's source set. In `src/release` it returns the constant `LIFETIME_MILLIS`. In `src/debug` it reads `ShortLifetime`, an object with one volatile value in memory.
- The debug receiver gets the action `me.nagaev.veles.debug.DELIVERY_LIFETIME` with the text extra `seconds`: a whole number from 5 to 600. The answer is `VelesLifetime seconds=<n>`, or `VelesLifetime refused` for anything else, which changes nothing. `600` is the normal value. The end of the process ends the short one.
- `releaseHookForbidden` gets `VelesLifetime`. A unit test keeps the string of the code and the list together, as for the other debug strings. A second unit test reads the release source file and finds the constant and nothing else. `releaseHookGuard` scans the minified release APK in CI.
- The two checks catch different faults. The guard finds a switch that something can reach: its command and its answer are in the package. It does not find an object that nothing calls, because R8 removes it; then nothing can shorten the lifetime either. The test of the source file fails in both situations. The verification breaks each check once on purpose: the debug object alone in the release source set (the test fails), and the object with a receiver for its command in the release build (the guard fails).

In the tool the phone action `lifetime` with `value` in seconds notes its opposite (`lifetime` 600) before the change and fails with a clear text when the installed app does not answer with `VelesLifetime`.

Two cases:

- `expired-code-short`: the steps of `expired-code` with a lifetime of 30 s on phone A before the code, and a delay of 35 s in place of 1860 s.
- `locked-default-policy-short`: lifetime 90 s on phone A, then lock, a code at 10 s, a pull while locked, unlock at 40 s, a pull after it, and a pull after the expiry at 110 s, each with its sample. `gate_c_timing.py` gets `--event-at <seconds>` and `--lifetime <seconds>`. Without them everything is as today. With them its answer says `short run`, so it cannot pass for the 32-minute run.

Both have `checks` of their own and rows in `coverage.json` with the same tests as the long cases, so they are automated too. Their use is a change that needs the behaviour seen on a device, and the end of a debug session. The long cases stay unchanged and are what the full set before a release runs; `docs/device-runs.md` says so.

### D8. Words in the rule and the page

The rule's sentence "Run only the affected cases" gets "and the short smoke case; a case that automated tests cover in full is not needed for a single change". The item about a device case without a full automated test excepts a case that fails today because of a named fault and one that needs phones without a pairing; the report names both. The rule names no command and points to `docs/device-runs.md`, which names the command, what it prints, and how to run its output.

### D9. How this change is shown on devices

On the Windows PC and both phones, by the owner's answer. The new debug app is installed first, after its signing certificate was compared with that of the installed app.

1. Three cases (`stop-app`, `delivery`, `kill-host`) alone, then the same three in one session with `smoke`: the same verdicts, in a table with seconds.
2. A session with a case that fails on purpose in the middle, from a private case file: the case is put back and the next one starts fresh and is clean.
3. The affected cases of one real earlier change (the end of a central's link when sharing stops, `5b0df067`) as the command prints them, timed from start to end, 5 minutes or less.
4. Both short cases once, rehearsed first where the tool asks for it.
5. `pair-again` once, since it is a new case.
6. An edit of a file that the case does not use, and one of a file that it uses, between a rehearsal and a run.

The record goes to `docs/evidence/device-runs/` in new files with checksums. Evidence of earlier runs is not changed. The pull request lists the time of the command for the earlier changes `5b0df067`, `d6888465`, `b6a78a61` and `3f07b5a9`, and names each area whose cases need more than 5 minutes.

## Risks / Trade-offs

- [The table leaves out a case that a change affects] → wide rows per root, a test that every case that is not automated is reachable, the smoke case always, and the full set before a release. The rule still says that an unclear change touches the contract; the agent can add cases to the command.
- [A case behaves differently on a page that another case used] → only listed steps allow a hand-over, the judge must find nothing first, the start's checks run again, and the comparison D9.1 shows the same verdicts. A person can always run a case alone.
- [The failure of a late case takes the verdict of earlier ones] → they are reported as not clean with the reason, never as clean. Running them again costs one connection.
- [The split of `device-steps.ts` and `phone.ts` changes behaviour] → the split comes first, in commits without other changes, with the existing tests, and every moved step runs on a device or is named as not run.
- [The used files are listed wrongly] → the loader compares what really ran; a difference means that the rehearsal is not kept.
- [Expected times drift] → the command prints them as expectations, and `session.json` shows the real ones.
- [The short lifetime stays on after a killed run] → the opposite is in the journal, the next run does it first, and it ends with the app's process.
- [Two sessions use the phones] → the tool's holds, and an agreement with the other threads before the runs.

## Migration Plan

No data or configuration changes. The kept rehearsals have another identity and count no more; each long case is rehearsed once again. Going back is a revert; the debug app then has no short lifetime, and nothing is stored on the phones.

## Open Questions

None.
