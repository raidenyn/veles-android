# Device matrix tool

A test tool, not product code: no package contains it. It runs cases against the unmodified
built connector page, records what crosses the real Native Messaging port, and judges the log with
the auditor that the unit tests use (`../connector/contract-oracle.ts`).

```sh
npm run build
npm run device-matrix -- <case.json>... <output folder> [--computer windows|macos] [--rehearse] [--fake-host] [--no-tap]
```

- `--computer` uses the configured phones and that computer ([Configuration](#configuration)). The
  tool opens the tunnel, holds the devices and does the case's `phone` and `computer` steps itself.
- Without `--computer`: with `VELES_BROWSER_CDP` the tool attaches to that Chrome over a loopback
  tunnel (`VELES_EXTENSION_PATH` or `VELES_EXTENSION_ID` name the extension); without it, it starts
  `VELES_TEST_CHROMIUM` with `dist/` and a new profile. `--fake-host` registers `fake-host.ts` in
  that profile, for a run without phones.
- `--no-tap` runs the same case without the tap and stores only page texts. Such a case waits with
  `text` steps, because there is no port log to wait on: `event`, `posted` and a `quiet` step with
  `none` are refused, and `control` steps are skipped.

The exit code is 0 only when every step ran, a port was opened (unless the case says
`"noPort": true`), the judgement is clean and everything was put back. The judgement is of the state
after the last step: what is still open then must be ended by the case, or it is `unfinished`.

## Rehearsal

`--rehearse` runs every step for real, with the same selectors and commands, to show within a few
minutes that a case can run. It is never evidence.

- `delay` and `quiet` last 1 s, and a click waits at most 10 s for its button.
- A step with `"needsTime": true` waits for something that only the skipped time brings. It reads
  its state once, does not judge it and is listed as `not judged`.
- The first step that fails ends the rehearsal and is named with its number and command.
- A case with `times` still waits for the hosts and the links to end, and a missing one fails it.
- The folder gets `rehearsal.json` (`"evidence": false`) and `rehearsal-log.jsonl`, never a
  judgement, a log or a picture. A folder that holds the records of a run is refused.

A run with real devices whose fixed waits add up to 60 s or more, or that has a `pause` step, is
refused unless a rehearsal of the same setup passed. The setup is the case, the computer, the tap,
the files of the tool and the configuration fields that the case uses, the installed app of each
phone, the browser, the served extension and the registered host. A change of a step, phone action or
script that the case does not use keeps the rehearsal. A rehearsal that loads a step file which is
not counted as used is not kept, and the tool names the file (`uses.ts`). There is no option to skip
this. `--fake-host` runs need no rehearsal. Passed rehearsals are kept under
`$XDG_STATE_HOME/veles-device-matrix/rehearsals/`.

## Several cases in one call

All cases are checked and, where needed, their rehearsals found before a device is touched. With
several cases each one writes into `<output folder>/<case name>`, and `session.json` records the
verdict, the kind of start and the seconds of each case and the total. The exit code is 0 only when
every case ran and is clean. A rehearsal of several cases records `rehearsal-session.json` instead. A
folder that holds a `judgement.json` of a listed case or a `session.json` is refused: run cases again
in a new folder.

A case takes over the open page and links of the one before when both start in the usual way (`open`,
`text` "Connector ready.", `phones` 2) and end with the ordinary ending (two rows disconnected, each
followed by 5 s without a `connect`), neither has `times` or a `lock` step, and the case before
passed, left one page, one port and both phones connected, put back what it changed and has nothing
for the judge. A case file that cannot take over says why in `fresh`. The ordinary ending of a chain
runs once, after its last case; until it is clean there, the cases that left it are not clean, and
their records name the case that ran it. When the chain breaks, they are named as cases to run again.
A case that hands on no page runs its own ending. A failed case is put back before the next one starts
fresh; what cannot be put back ends the session, and the rest is recorded as not run.

## Holding and restoring

Before it touches anything, a run holds both phones and the computer. A second run on the same
machine and user fails at once and names the role that is taken, also from another worktree. The
hold ends with the process, however it ends. It runs on Linux only. It does not see a person or a
program that uses a device by hand, so agree with other sessions as
[`docs/device-runs.md`](../../../docs/device-runs.md) says.

A step that changes something (sharing off, app stopped or crashed, permission revoked, radio off, host removed
or replaced, service held, phone kept awake, browser closed, clipboard replaced, trust record
damaged, automatic copy switched on, made-up peer added, phone removed) notes its opposite before
the change. The opposites run when the run ends, also after a failed step or a signal. A killed run
leaves them in `$XDG_STATE_HOME/veles-device-matrix/open/`, and the next run on those devices does
them first. A failure to put something back makes the run not clean and names what is left. Nothing
restarts a phone or a computer. One change has no opposite: `setHint` leaves its made-up address in
the record until the extension next connects to that phone and stores the real one.

## Configuration

`VELES_DEVICES` names a JSON file outside every repository (default `~/.config/veles-devices.json`).
[`config.example.json`](config.example.json) shows its shape with made-up values: the serial of each
phone, the debug app's package, and for each computer the command that reads a script from its input
(`shell`), a copy command, the work folder in the user's home, the test browser, the tunnel, its
loopback `cdp` address, the extension's id and on macOS `gui`, which runs a command in the logged-in
session. Each of these values is kept out of the log.

## Cases

[`cases/`](cases/) holds the committed cases. `from` names what a case replaces and `checks` says
what it shows; [`cases/compare.test.ts`](cases/compare.test.ts) proves that no step of an earlier
case file was lost and that no wait after the first disturbance is shorter. Cases use the roles `a`
and `b`, which `cases/pair-phones.json` sets by pairing. `locked-default-policy` runs for over half
an hour on phone `a`, and `expired-code` as long. `locked-default-policy` locks phone `a`, so that
phone needs a swipe lock: with its lock screen turned off the case cannot run. A clean run of it says
only that its steps passed. The verdict on what was shared comes from
`python3 -I docs/checks/gate_c_timing.py <output folder>/locked.json`. The `-short` cases
(`expired-code-short`, `locked-default-policy-short`) keep these checks with a shorter lifetime of a
debug build; the timing check needs `--event-at <seconds> --lifetime <seconds>` for them.

```json
{ "steps": [{ "do": "open" }, { "do": "text", "text": "Connector ready." }], "secrets": [] }
```

A case may also have `platforms`, `times` (record the host's exit, the links' ends and the clocks),
`from`, `checks` and `noPort`.

| `do`              | Fields                                | What it does                                                                                                       |
| ----------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `open`, `newTab`  |                                       | opens a connector page                                                                                             |
| `closeTab`        |                                       | closes the present page                                                                                            |
| `click`           | `action`, `row`                       | clicks the visible button with that `data-action`: the `row`th of them, or the one in the row of phone `a` or `b`  |
| `text`            | `text`, `timeout`, `needsTime`        | waits until the page shows the text                                                                                |
| `rowText`         | `row`, `text`, `timeout`, `needsTime` | waits until that phone's row shows the text                                                                        |
| `phones`          | `connected` or `row`, `timeout`       | waits for that many connected phones, or for that phone                                                            |
| `event`, `posted` | `type`, `port`, `timeout`             | waits for the next host event, or post of the page, of that type on that port or later                             |
| `control`         | `name`, `oldPort`, `events`, `target` | `closePort`, `hold`, `release` or `replay` of the tap; `events` is `"all"` or a list of `{ "type", "occurrence" }` |
| `stopWorkers`     |                                       | stops the service worker                                                                                           |
| `screenshot`      | `name`                                | a picture, with names and ids overwritten and the lists of names and codes hidden                                  |
| `pause`           | `text`                                | waits for Enter, for an action that no step can do                                                                 |
| `mark`            | `text`                                | writes a note into the log, from which a later wait can count                                                      |
| `delay`           | `seconds`, `reason`, `since`          | a fixed wait that the case needs, with its reason                                                                  |
| `quiet`           | `seconds`, `reason`, `since`, `none`  | watches for that long, and fails when the page posts a message of a type in `none`                                 |
| `keepDevice`      | `name`, `row`                         | remembers the device of that phone row, or the newest one found                                                    |
| `debugConnect`    | `device`                              | connects a made-up peer to a kept device through `velesDebug`, without waiting                                     |
| `removeDebugPeer` | `row`                                 | removes it with the row's Remove button                                                                            |
| `setHint`         | `row`, `shape`                        | with no page open, stores a made-up address for a phone, of this platform's form or `other`                        |
| `phone`           | `phone`, `action`, `value`            | an action on a phone, see below                                                                                    |
| `computer`        | `action`, `value`, `timeout`          | an action on the computer, see below                                                                               |
| `code`            | `phone`, `name`, `wait`, `timeout`    | posts a made-up bank code on the phone and waits until the page shows it                                           |
| `codeShown`       | `name`, `timeout`, `needsTime`        | waits for an earlier code                                                                                          |
| `codeAbsent`      | `name`, `needsTime`                   | fails when the page shows the code                                                                                 |
| `copyCode`        | `name`, `fail`                        | chooses Copy on the code's card, with `fail` while the page refuses to copy                                        |
| `clipboard`       | `name`, `holds`                       | compares the computer's clipboard with the code, without reading it out                                            |
| `pair`            | `phone`                               | pairs that phone and notes its role                                                                                |
| `phoneState`      | `phone`, `name`                       | keeps hashes of the process, the bank's and Veles's notifications, the codes and the session                       |
| `expectState`     | `phone`, `name`, `same`, `other`      | compares with them                                                                                                 |
| `sample`          | `phone`, `text`, `name`, `pull`       | one reading of the locked-phone case; the run writes `locked.json`                                                 |
| `address`         | `name`, `row`                         | keeps a hash of the stored address of a phone                                                                      |
| `expectAddress`   | `name`, `row`, `holds`                | checks that it is the same, or with `holds: false` another                                                         |
| `damageStore`     |                                       | makes the trust record unreadable, after keeping a copy in the test profile                                        |
| `shareHint`       |                                       | gives the first phone the address of the second                                                                    |
| `toolbar`         | `count`                               | triggers the toolbar action                                                                                        |
| `tabs`            | `count`                               | waits for that many connector pages, by default one                                                                |

A wait has a timeout of 30 s unless the step says otherwise, at most 330 s. `since` is the `text` of
an earlier `mark`, or `ready` for a `quiet` right after the awaited `ready`.

| `phone` action                        | What it does                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------ |
| `shareOn`, `shareOff`                 | switches sharing with paired devices                                                       |
| `stopApp`                             | force stops the app                                                                        |
| `startApp`                            | opens the app and starts sharing again                                                     |
| `killProcess`                         | crashes the app's process                                                                  |
| `burst`                               | posts codes one after another in the background                                            |
| `lock`, `unlock`                      | the swipe lock                                                                             |
| `revokePermission`, `grantPermission` | the Bluetooth permission                                                                   |
| `lifetime`                            | a debug build gives new codes `value` seconds, 5 to 600; put back to 600 when the run ends |

| `computer` action                          | Where   | What it does                                 |
| ------------------------------------------ | ------- | -------------------------------------------- |
| `observe`                                  | both    | starts to record when each host ends         |
| `hosts`                                    | both    | counts the hosts; with `value`, waits for it |
| `killHost`                                 | both    | ends the host process                        |
| `closeBrowser`, `startBrowser`             | both    | the test browser                             |
| `removeHost`, `replaceHost`, `restoreHost` | both    | the host's registration in the test profile  |
| `radioOff`, `radioOn`                      | both    | the computer's Bluetooth                     |
| `replacedHosts`                            | both    | the running hosts of the replacing folder    |
| `clickToolbar`                             | both    | `value` real clicks on the toolbar button    |
| `clearClipboard`, `restoreClipboard`       | both    | the clipboard, kept in a file there          |
| `holdService`, `releaseService`            | Windows | another program holds the phone's service    |

## Which cases a change affects

`npm run device-affected -- <base>` reads `areas.json` and `case-seconds.json`
([`docs/device-runs.md`](../../../docs/device-runs.md)).

- **A row of `areas.json`** has `paths` (`*` within one segment, `**` across segments) and `topics`;
  the first row that matches a path wins. `platform` puts its cases on that computer. A row without
  topics needs a `note` that says why its files are outside the contract. Every pattern must match a
  file.
- **A topic** is a list of case names. A case that automated tests do not cover in full must be in a
  topic of some row, or in `notChosen` with the reason. `affected.test.ts` checks this.
- **A time** in `case-seconds.json` is the measured seconds of a case without its fixed waits, per
  computer. A case without one is shown as an estimate.
- A `fault` row of `coverage.json` leaves its case out of the command; `faultOn` limits that to one
  computer.

## What became of the drivers of earlier runs

The runs of two earlier tasks used private scripts. Only what ran on a real device is kept.

| Old driver                                                                                | Now                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `drive.py`, `matrix_run.py`, `matrix_cases.py`                                            | the steps of a case, `outside.ts`                                                                                                                   |
| `phones.py`, `ui.sh`, `app.sh`, `restore.py`                                              | `phone.ts`                                                                                                                                          |
| `mac_over.py`, `win_actions.py`, `nohost.py`, `close.ps1`, `pc.sh`, `mac.sh`, `tunnel.sh` | `computer.ts`, `remote/`                                                                                                                            |
| `obs.ps1`, `obs.py`, `radio.ps1`, `radio.py`, the Mac radio switch, `hold.ps1`, `hold.py` | `remote/`                                                                                                                                           |
| `ui.ps1`, `tb.applescript`                                                                | `remote/`, `clickToolbar`                                                                                                                           |
| `times.py`, `ends.py`, `locked.py`                                                        | `times.ts`, `locked.ts`, `locked-default-policy`                                                                                                    |
| `regress.py`, `clip.mjs`                                                                  | `delivery`, `pull`, `copy`, `one-phone-fails`, `page-reopened`, `kill-host`, `browser-reopened`, `radio-*`, `remove-phone`; `copyCode`, `clipboard` |
| `row.py`, `cycle.sh`, `reconnect.sh`                                                      | `process-ended`, `force-stop`, `permission-revoked`; `phoneState`, `expectState`, `startApp`                                                        |
| `pair.sh`, `expire.py`                                                                    | `pair-phones`, `expired-code`                                                                                                                       |
| `damage.mjs`, `sharehint.mjs`, `trigger.mjs`, `tabs.mjs`, `page.mjs`, two lost scripts    | the browser steps, `address`, the restore of a made-up peer                                                                                         |
| `setup.ps1`, `maclaunch.zsh`, `win_browser.ps1`, `mac_browser.sh`                         | `device-setup`                                                                                                                                      |
| `adapter.ps1`, `btperm.applescript`, `f1-idle`                                            | left out: the owner dropped those cases, one needs a restart and one the owner's password                                                           |
| `two.py`                                                                                  | left out: it drives two computers at once; the runbook keeps that row by hand                                                                       |
| `race.sh`, `nov.py`                                                                       | left out: fixed screen positions of one phone; needs a scratch build                                                                                |
| one-time scripts for records and code                                                     | left out                                                                                                                                            |

## Output

`log.jsonl`, `judgement.json` (from the raw log, with the SHA-256 of it and of the tool's sources)
and the pictures. The raw log is never written. In the stored log handles and addresses are
aliases, records and advertisements are size and SHA-256, and labels, names, installation ids and
fingerprints are removed. Name other texts that must not be stored in `secrets`. Read the output
before you commit it.

## Which cases automated tests cover

`coverage.json` has one row per check of every case: the tests that show it, and where they cannot, `device` (why only
a real device shows the rest) or `fault` (the open issue). A case whose rows
all have tests and nothing else is listed in [`docs/device-runs.md`](../../../docs/device-runs.md) as automated.
`coverage.test.ts` fails when a case, a check, a named test or that list no longer matches. For a new case, or a
changed check, edit its rows here; write the test first where one can show the check.
