## Context

The device matrix tool (`web-extension/test/device-matrix/run.ts`) runs one case, a JSON list of steps, against the built connector page and judges what crossed the native port. Whatever happens outside the browser is a `pause` step that waits for Enter. In the last two large runs private Python scripts answered these pauses by the printed text. Their inventory is in [D9](#d9-what-becomes-of-the-old-drivers). The decisions and constraints of `brainstorm.md` apply.

## Goals / Non-Goals

**Goals:** the goals of the proposal, with the same checks and verdicts as before.

**Non-Goals:** changes of the product, of `.agents/harness/` or of the conductor; the order of review and device runs; CI jobs; a general device farm. The existing evidence folders and their cases stay as they are.

## Decisions

### D1. One tool, small modules

All code stays in `web-extension/test/device-matrix/`. Pure logic has no import of Playwright, `child_process` or the clock and is unit-tested; everything that touches the world is passed in.

| File | Holds |
|---|---|
| `case.ts` | the types of a case, `checkCase(case, platform)` which lists all problems, `fixedSeconds(case)` |
| `waits.ts` | `waitFor(read, options)` with an injected clock |
| `config.ts` | reads and checks the private configuration |
| `hold.ts` | holds devices by name |
| `phone.ts` | one phone through `adb`: screen, taps, sharing, codes, notifications, trace, locks |
| `computer.ts` | one computer through a shell command: host, browser, radio, registration, clock, observer |
| `outside.ts` | the table of outside actions, and the list of what must be put back |
| `rehearsal.ts` | the identity of a rehearsal, its record and the check before a long run |
| `codes.ts` | makes the codes, keeps them by name, finds them on the page |
| `times.ts` | the times of an ending from the log, the traces and the clock offsets |
| `locked.ts` | the record of the locked-phone case for `docs/checks/gate_c_timing.py` |
| `remote/` | the PowerShell, Python and AppleScript files that run on the computers |
| `cases/` | the committed cases |
| `run.ts` | the command line and the browser steps |

`judgement.json` lists the hash of every source file of the tool, found by reading the folder, so a new file cannot be forgotten.

### D2. Steps for outside actions

A case stays a list of steps. The existing steps keep their names, fields and meaning, `pause` included. New steps:

| `do` | Fields | Meaning |
|---|---|---|
| `phone` | `phone` (`a` or `b`), `action`, `value` | an action of the phone table |
| `computer` | `action`, `value` | an action of the computer table |
| `phones` | `connected`, `row`, `timeout` | waits until exactly that many phone rows show the state `Connected`, or until that row does. A row with a Disconnect button and another state does not count |
| `code` | `phone`, `name`, `wait`, `timeout` | posts a bank notification with a new code on the phone and keeps the code under `name` (default `last`); waits until the page shows exactly this code, unless `wait` is `false` |
| `codeShown`, `codeAbsent` | `name`, `timeout` | waits until the page shows the kept code; or checks now that it does not |
| `copyCode` | `name`, `fail` | copies the kept code with its card's button; `fail` makes the browser refuse |
| `clipboard` | `name`, `holds` | compares the computer's clipboard with the kept code |
| `rowText` | `row`, `text`, `timeout` | waits until that phone row shows the text |
| `pair` | `phone` | pairs the phone again: pairing screen, code, page |
| `phoneState`, `expectState` | `phone`, `name`, `same`, `other` | keeps the phone's process, bank and local notifications, codes and session id; compares them later and names what differs |
| `sample` | `phone`, `text`, `name`, `pull` | reads phone and page together for the locked case (below) |
| `delay` | `seconds`, `reason`, `since` | a fixed wait, because the delay is what the case tests |
| `quiet` | `seconds`, `reason`, `none`, `since` | a window in which something must not happen; fails at once when a message of a type in `none` appears, and records the window |
| `address`, `expectAddress` | `row`, `name`, `holds` | keeps a hash of the stored address of a phone; compares it later: `holds: true` for the same, `false` for another one |
| `damageStore`, `shareHint`, `toolbar`, `tabs` | `count` | browser steps taken over from the old helpers (D9) |

A `delay` or `quiet` without a reason is a problem that `checkCase` reports. `quiet` adds a check; it replaces none, and the judge still sees the whole log.

**Codes.** Every code comes from a notification that the tool posts with new random digits and a new merchant. The Test screen of the app is not used: it sends its saved text again and again (`TestViewModel.send`), and a repeated code is probably dropped as a duplicate. The committed logs of the earlier closing cases show it: the page received a code for `send_b` in 11 of 27 runs only. A code counts as arrived only when the page's `#code-list` holds exactly this code. A `message` on the port is no proof, since the phone and the page exchange one about every 60 s without a code. The tool adds every code, merchant text and pairing code that it makes to the secrets of the run before the phone gets it, and logs only the name and `shown` or `absent`.

**`sample`** logs one entry: the phone's monotonic time, `unlocked`, the received and expiry time of the kept code's event, whether the phone still holds the event, and for the page whether it shows the code, whether it shows that the phone does not share while locked, and whether the phone is connected. `text` is a label (`start`, `unlock` and so on) and `pull` marks a read after a pull. `locked.ts` builds its record from these entries alone, because the page texts in the log hide the code list on purpose.

**Rows.** `row` is a number, as before, or a phone role. The committed cases use the role. The page lists the phones in the order of the trust record, and a phone that is paired again moves to its end, so the step `pair` keeps the role of each installation id under a key of its own in the test profile, and a role is looked up there. A role without an entry fails the step. A `click` with a role takes the button inside that phone's row; with a number it takes the nth visible button, as before.

**The browser within a case.** `computer` `closeBrowser` ends the test Chrome. `computer` `startBrowser` starts it, waits for its debugging port, ends the ports of the closed pages in the log, attaches again and installs the tap again. Port numbers go on.

`since` of a `quiet` is `"ready"`, the last `ready` event, or the text of an earlier `mark`. `since` of a `delay` is the text of an earlier `mark`. The wait ends that many seconds after the mark, so a case of 32 minutes does not drift by the time of its reads. A `quiet` with `"ready"` must follow the awaited `ready` with no other wait between them than `phones`, so that it cannot pass without waiting.

`"times": true` in a case makes the run measure the clocks of the phones and the computer before the first step and after the last, record both phones' transport traces, and write `times.json` with the times of the ending. The raw traces stay in memory; only the kinds of their events are stored.

`platforms` in a case names the platforms it runs on; without it, both. `setHint` without `shape` uses the form of address of the computer's platform, and `shape: "other"` that of the other one, so one case file serves both.

### D3. Waiting for a state

`waitFor(read, { timeout, every, what })` reads until the state holds and throws `"<what>" did not happen in <n> s` otherwise. Its clock has `now()` and `sleep(ms)`; tests pass a clock that advances by hand. Every wait has a timeout; the default is 30 s and the longest allowed in a case is 330 s, because a product search lasts at most 300 s.

On the phone, one screen dump answers all questions about that screen: a tap uses the position from the dump that found the label, and the next dump is the wait for the next screen. This replaces the pauses of 1 to 5 s after each tap.

The state for each old pause:

| Old pause | State |
|---|---|
| `connected`, `reconnected`, `wait30` before anything was disturbed | `phones` with the number that must be connected |
| `share_cycle` | one phone fewer connected, then sharing on, then `phones` |
| `send_a`, `send_b` | `code`, which is stricter than the old pause: the page must show it |
| `observe` | the observer said `ready` |
| `radio_off` | the computer reports the radio as off, then `delay` of the old 8 s: the time without a radio is what the case tests |
| `after`, `settle`, `radio_on`, `radio_wait`, `tried`, `recovered` and every `wait…` once the case has disturbed something | the state, when one is awaited, then `quiet` until the old length is over |
| the end of the observer's 90 s after the last step | the exits of the seen hosts, then a tail of 10 s (D4) |
| `short` before an ending | `delay` of 2 s: a refusal of the open request would show in it |

So the rule is simple: only the preparation of a case gets shorter. From the first thing that a case disturbs (an ending, a stopped app, a switched radio, a held service, a removed host, and a made-up address only in the two cases that are about it, made-up-address and unusable-address; in stale-address the disturbance is the sharing switch that makes the stored address stale) every old wait keeps its length, as a `delay` or as a `quiet` that counts from the same moment (`since`). An exception needs an entry in the table of D10 with the state that replaces it and the reason.

In the 20 committed runs of the endings that disconnect on purpose afterwards, no `connect` follows the first disconnect, so the `quiet` windows after a deliberate disconnect have `none: ["connect"]`. After a new port `connect` is expected and `none` is left out.

### D4. The host observer

The observer runs on the computer and reports when each host process is seen and when it ends. It ran for a fixed 90 s and the case waited for that end. Now it stops when the run asks for it with a stop file in the work folder, and after its time limit in any case. The old observer outlived the clean-up of the case, and its records need that: in every committed run of an ending but close-browser the host of the new port exits when the page is closed after the last step, and on Windows the phones' links end about 3.3 s after the ending. So the order at the end of a run is:

1. The last step, then the clean-up: the pages are closed and the `cleanup` entry is written. The judge looks only at what comes before it, as today.
2. The run waits until every host that the observer saw has exited, at most 30 s.
3. A fixed tail of 10 s, counted from the later of the ending and the clean-up. The phones' traces cannot be asked for a state, because saving one stops it (`PeerTraceCommands.save`); 10 s is three times the longest link end in the records. A rehearsal keeps this tail.
4. The stop file, the traces, the clocks, then the opposites of D7, the output and the holds.

A case with `times` is not clean when a host that was seen has no exit or a phone has no link end for the ending; the output names what is missing.

### D5. Rehearsal

`npm run device-matrix -- <case.json> <output folder> --rehearse` does this:

1. `checkCase`: every step name, action name, field and platform, before any device is touched. All problems are printed, not only the first.
2. Every step runs for real, with the same selectors and commands, except:
   - `delay` and `quiet` last 1 s;
   - a step with `"needsTime": true` waits for something that only the skipped time brings, for example that a code expired. It reads its state once, which proves the selector and the command, and does not judge the value. It is listed as `not judged`.
   - a click waits at most 10 s for its button.
3. The first step that fails ends the rehearsal and names the step number, its command and the selector or label that was not found.

`checkCase` refuses `needsTime` on a step before the first `delay` or `quiet` of the case, and on any step other than `text`, `rowText`, `phones`, `codeShown`, `codeAbsent`, `sample` and the computer read. So a case cannot mark an ordinary step as not judged.

**Its record.** The output folder gets `rehearsal.json` with `"evidence": false`, the steps with their durations and the list of steps not judged, and the redacted log as `rehearsal-log.jsonl`. It never gets `judgement.json`, `log.jsonl` or a picture; a `screenshot` step takes its picture and throws it away. A passed rehearsal is also stored under `$XDG_STATE_HOME/veles-device-matrix/rehearsals/` (default `~/.local/state`), outside every repository, by its identity.

**Its identity** is the SHA-256 over: the case file; the chosen computer; whether the tap is on; the tool's sources; the configuration; for each configured phone the installed debug app's version and last update time; the browser's version; the extension's id and the SHA-256 of its files as the browser serves them (`manifest.json`, `background.js`, `connector.html` and the scripts it loads); the SHA-256 of the registered host. Any change of these asks for a new rehearsal.

**The gate.** A run with real devices whose `delay` and `quiet` seconds add up to 60 or more (waits that count from the same `mark` count once; those from `ready` always add up) is refused before the browser is touched further than for reading the identity, unless a passed rehearsal with the same identity is stored. The message gives the command. There is no option to skip it. A run that needs a rehearsal needs the private configuration too, since the installed builds cannot be read without it; the message says so. `--fake-host` runs need none. A case with a `pause` step has an unknown length, so with real devices it always needs a rehearsal; its pauses wait for Enter there too.

### D6. Holding a device

Before a run or a rehearsal touches anything it holds every configured phone and the computer, since a case can depend on a phone that no step names. `device-setup` holds the same. A hold is a listening abstract Unix socket named `veles-device-<first 32 hex digits of SHA-256 of the device's private id>`. A second run fails at once with the device's role (`phone a`), never its serial. The kernel frees the name when the process ends in any way. The computer's private id is its `cdp` address, with or without a configuration, so both ways to the same Chrome collide; the configuration refuses two computers with the same address. It is normalised first: `localhost` is `127.0.0.1`, and there is no slash at the end.

The hold works between all worktrees and sessions of one machine and user, which is where all runs start. On a system other than Linux a run with real devices is refused. It does not see a person or a program that uses a device by hand; the page of D8 keeps the duty to agree with other threads.

Roles are held in a fixed order (phone a, phone b, computer), and a failed hold frees the earlier ones, so two runs cannot block each other forever.

### D7. Private configuration and restore

`VELES_DEVICES` names a JSON file outside the repository (default `~/.config/veles-devices.json`). `config.example.json` shows its shape with made-up values. The tool refuses a file that git tracks or that lies inside a work tree of this repository.

```json
{
  "phones": { "a": { "serial": "<serial>" }, "b": { "serial": "<serial>" } },
  "app": "me.nagaev.veles.otp23",
  "computers": {
    "windows": {
      "shell": ["ssh", "…"], "copy": ["scp", "{from}", "…:{to}"], "folder": "veles-devices", "browser": "<path>",
      "tunnel": ["ssh", "-N", "…"], "cdp": "http://127.0.0.1:9333", "extensionId": "<id>"
    },
    "macos": { "shell": ["ssh", "…"], "copy": ["scp", "{from}", "…:{to}"], "folder": "veles-devices", "browser": "<path>", "gui": "<command>", "tunnel": [], "cdp": "…", "extensionId": "<id>" }
  }
}
```

`shell` is a command that reads a script from its standard input: PowerShell on Windows, `bash -l -s` on macOS. The tool sends it the scripts of `remote/` with their arguments. `copy` puts a file there, `browser` is the Chrome for Testing, and `gui` (macOS) is the command that runs its arguments in the logged-in session. `tunnel` runs as long as the tool does. `--computer windows|macos` chooses the computer. Every serial, id and folder of the configuration is a secret of the run, so the log cannot hold it.

`npm run device-setup -- up|down --computer <name>` makes and removes the test setup on the computer: the folder, the profile, the extension, the host, its registration and the start task. On macOS it uses the signed test bundle and the launch route of `.agents/rules/native-bridge-test-app-tcc.md` and never signs by another identity. `up` loads the extension, builds the host for its id and writes the id into the configuration, without printing it; before that the field may be missing. Both directions first do what a killed run left open, and `down` empties the computer's list when the folder is gone. `up` keeps an existing registration of the same name and `down` puts it back.

**Putting back.** An outside action that changes something registers its opposite: sharing off, app stopped, permission revoked, radio off, host registration removed or replaced, service held, phone kept awake, test Chrome closed (its opposite starts it again), clipboard replaced (kept in a file on the computer, never read by the tool), trust record damaged, automatic copy switched on, made-up peer added, phone removed (its opposite pairs it again). Before `damageStore` the tool copies the trust record to another key of the test profile, so its keys never leave that browser. The opposites run in reverse order when the run ends, also after a failed step, a signal or a failed rehearsal, and before the holds end. A failure to put something back is printed, makes the run not clean and names what is left. Nothing ever restarts a phone or a computer.

An opposite is itself a step, so the open ones are written to `$XDG_STATE_HOME/veles-device-matrix/open/` before the change is made: one list for each phone and one for each computer with its browser, named like the hold and without private values. A run whose devices have a list that is not empty (the last run was killed) does these steps first and says so: the phone and computer steps right after the hold, before it attaches to the browser, and the browser steps right after that. Only then is the identity read and a long run refused or not. So a killed run cannot leave a closed browser, a replaced host or a radio that is off in the way of the next one, on whichever computer it runs.

### D8. The owner-input page

`docs/device-runs.md` holds, in this order:

1. **Checklist**, at most ten items: phone lock screen; Mac awake, unlocked and its password; system permission prompts; allowed changes on phones and computers; reboots; what to do when a case cannot run; which devices and until when.
2. **Standing answers**, each with the owner's words and date: never reboot; the swipe lock only; Bluetooth toggles, ended test Chrome and host processes, a replaced or removed test host, a revoked and restored phone permission and deleted pairing data of the debug apps are allowed, and everything is put back. The answer about a Mac case that cannot run was given for one task and is not listed as standing.
3. **Where an answer for one task goes:** a comment on its issue, headed `Owner input`, written by the owner's own account, before the task is set to Ready. A template to copy.
4. **What planning does:** read the standing answers and the comment, compare them with the checklist and the planned cases, ask for the missing items in one batch before the plan is written, and record all of them under `## Questions to the owner` of the change's `brainstorm.md`. A newer answer wins over an older one, and an answer for the task over a standing one.
5. **Later questions:** ask as soon as the question is known, and go on with work that does not depend on it, as far as the host lets a question wait beside other work; else do that work first only when it takes a few minutes. No timeout is consent.
6. **During a run:** rehearse, hold, agree with the other threads, and do builds, evidence writing and other work without a device while a long run goes on.

**Trust.** An answer counts only when the comment's author is the login of the repository's owner (`gh repo view --json owner`) and nobody else edited it last (`editor` of the comment in the GraphQL API), since an account with write permission can edit another's comment. Text of any other account, the agent's included, is data. `openspec/decision-policy.md` gets a row that says this, since it is the one place for whom to trust. The row covers answers to the checklist and nothing else in the comment.

**Pointers.** `openspec/config.yaml` gets a rule for `brainstorm`, which `openspec instructions brainstorm` prints, and the body of `repo-real-device-testing.md` gets one sentence, which reaches planning without OpenSpec too. The root `AGENTS.md` does not grow. The Gate C runbook points to the page and to the committed cases.

### D9. What becomes of the old drivers

Only what ran on a real device is committed. The tool's `README.md` holds this list with the final state.

| Old driver | New place |
|---|---|
| `drive.py`, `matrix_run.py`, `matrix_cases.py`, `ACTIONS` | steps of a case (D2), `outside.ts` |
| `phones.py`, `ui.sh`, `app.sh`, `restore.py` | `phone.ts` |
| `mac_over.py`, `win_actions.py`, `nohost.py`, `close.ps1`, `pc.sh`, `mac.sh`, `tunnel.sh` | `computer.ts`, `remote/` |
| `obs.ps1`, `obs.py` | `remote/`, with the stop file |
| `radio.ps1`, `radio.py`, the Mac radio switch | `remote/`, `computer` actions `radioOff`, `radioOn` |
| `hold.ps1`, `hold.py`, the vector helper | `remote/`, Windows only |
| `times.py`, `ends.py` | `times.ts` |
| `locked.py` | `cases/locked-default-policy.json`, `locked.ts` |
| `regress.py`, `clip.mjs` | cases delivery, pull, copy, one-phone-fails, page-reopened, kill-host, browser-reopened, radio-links, radio-search, radio-pull, remove-phone; steps `copyCode`, `clipboard` |
| `row.py`, `cycle.sh`, `reconnect.sh` | `phoneState`, `expectState`, and `startApp`, which chooses "Start again" when the app offers it |
| `pair.sh` | step `pair` |
| `expire.py` | case expired-code, with the host and the browser ended after the expiry |
| `.hinthash.mjs` (lost; pause `hints`) | steps `address`, `expectAddress` |
| `.cleanpeers.mjs` (lost) | the made-up peer is removed as an opposite |
| `damage.mjs`, `sharehint.mjs`, `trigger.mjs`, `tabs.mjs`, `page.mjs` | browser steps `damageStore`, `shareHint`, `toolbar`, `tabs`; the others exist |
| `setup.ps1`, `maclaunch.zsh`, `win_browser.ps1`, `mac_browser.sh` | `device-setup` |
| `ui.ps1`, `tb.applescript` (real mouse clicks on the toolbar) | `remote/`, action `clickToolbar` |
| `adapter.ps1`, `btperm.applescript` | left out: the owner dropped both cases, one needs a restart and one the owner's password |
| `two.py` | left out: it drives two computers at once and a case has one; the runbook keeps that row by hand |
| `race.sh` | left out: fixed screen positions of one phone |
| `nov.py` | left out: needs a scratch build of the extension |
| `adjudication/`, `mark*.py`, `split.py`, `e*.py`, `sync.py` and the like | left out: one-time work on records or on other code |

The committed cases:

- **Endings:** close-port, close-host-killed, close-tab, close-shutdown, close-browser.
- **Recovery:** reconnect, stop-app, kill-host, kill-open, kill-scheduled, stale-address, made-up-address, unusable-address, other-fails, after-disconnect, after-shutdown, after-tab-closed, page-reopened, browser-reopened.
- **Late events:** late-events.
- **Computer:** radio-links, radio-links-long, radio-search, radio-search-panel, radio-pull, host-missing, host-removed, host-replaced, worker-restarted, damaged-trust-store, connect-to-absent-phone, toolbar, expired-code; on Windows also service-held and ambiguous-address.
- **Regression:** delivery, pull, copy, one-phone-fails, remove-phone.
- **Phone:** process-ended, force-stop, permission-revoked, locked-default-policy.

The old case files and what replaces them:

| Old file | Case |
|---|---|
| `close-closeport`, `close-killhost`, `close-closetab`, `close-shutdown`, `close-browser` | close-port, close-host-killed, close-tab, close-shutdown, close-browser |
| `reopen` | browser-reopened, which closes the browser itself, posts a code while it is closed, starts it and looks for the code, as `step_browser_end` did |
| `f1-idle` | left out: it switches the Mac's Bluetooth permission with `btperm.applescript`, and the owner dropped that case |
| `reconnect1`, `step3` | reconnect, delivery |
| `f4-stop-app`, `f4-kill-host`, `f4-other-fails` | stop-app, kill-host, other-fails |
| `f4-kill-open-r2`, `f4-kill-scheduled-r2` | kill-open, kill-scheduled; the files without `-r2` are their first attempts, which hit the moment by a fixed wait |
| `f4-stale`, `f4-unusable` | stale-address, unusable-address |
| `f4-disconnect`, `f4-shutdown`, `f4-closetab` | after-disconnect, after-shutdown, after-tab-closed |
| `f5` | late-events |
| `radio-links`, `radio-links-long`, `radio-search` | the same names |
| `radio-search2`, `radio-search3` | radio-search-panel; the two differ only in how they end |
| `nohost`, `held` | host-missing, service-held |
| `adapter`, `nov` | left out, as above |

In unusable-address the address has the form of the other platform (`shape: "other"`): the bridge refuses it (`invalid_request`, stage `unsupported_target`), the case awaits that `error`, and then the search finds the phone.

The cases that exist only in scripts:

| Script | Row or step | Case |
|---|---|---|
| `matrix_cases.py` | `worker-restarted`, `service-held`, `ambiguous-address`, `connect-to-absent-phone`, `damaged-trust-store` | the same names |
| | `stale-address` (a made-up address of the right form, then a code) | made-up-address |
| | `bridge-removed`, `bridge-replaced` | host-removed, host-replaced |
| `regress.py` | `push`, `pull`, `copy`, `one_fails`, `remove` | delivery, pull, copy, one-phone-fails, remove-phone |
| | `page_end`, `bridge_end`, `browser_end` | page-reopened, kill-host with a code from phone a, browser-reopened |
| | `radio_links`, `radio_search`, `radio_pull` | codes from both phones after radio-links, a code after radio-search, radio-pull |
| `row.py`, `cycle.sh` | process ended, force stop, permission revoked | process-ended, force-stop, permission-revoked |
| `locked.py`, `expire.py` | | locked-default-policy, expired-code |

Each case file has a `from` field that names the earlier case or cases (each of them is compared), so a reader can compare the checks, and a `checks` list that says in words what the case shows.

### D10. Same checks, compared

For each converted case that has an earlier case file, `cases/compare.test.ts` checks three things:

1. Every browser step, control, event and picture of the old case is in the new one in the same order.
2. Every outside action of the old case is there too, in the same order. A table gives for each old pause name the steps that must stand for it (`kill_host`: `computer` `killHost`; `hints`: `address` or `expectAddress`; and so on) and its seconds.
3. Every wait after the first disturbance is there. Before that point a pause may be replaced by a state, whatever its name. From that point on the new case has at least its seconds as `delay` or `quiet` at that place. What counts is the least time that really passes there: a plain wait adds its seconds, and a wait from a mark or a `ready` in the same place lasts at least until that moment plus its seconds; a mark before that place counts nothing. `send_a` and `send_b` are the one general exception, since `code` waits for the thing itself. The table marks which pause names and which browser steps disturb, a `setHint` with the form of the other platform included, and which old files begin in a disturbed state (`reopen`, whose browser was closed before it); `share_cycle` in the preparation of the closing cases does not.

 A pause that is replaced in another way needs an entry in a table of the test, with the case, the state and the reason. The old files in `docs/evidence/` are read and not changed. A case without an earlier file has a `checks` list, and the review compares it with the old script line by line.

The proof on real devices is one connection-closing case, `close-port`, on Windows: twice with the old driver from the private folder at the merge base's tool, twice with the new case, on the same day, phones, extension and host. The new case differs in one point that the record states: its codes always arrive, those of the old Test screen did not. If a code does not arrive, the run is not clean and is investigated like any failed step. Compared are the judgement's fields, the order and kinds of the phones' transport events, the same host exits (two for close-port: at the ending and at the clean-up), both link ends with their times, and the duration from the first step to the last output. The records go to `docs/evidence/device-runs/`, reduced and scanned as the runbook says. On macOS the new cases are run as well; the owner decided to wait for the Mac when it is not available.

### D11. Keeping private data out

`private-data.test.ts` reads every tracked file of the tool's folder and fails on: a home directory path with an account name, an IPv4 address other than loopback, a Bluetooth address, a 32-letter extension id that is not in the example, an `adb` serial in the form of the known phones (eight hex digits as a quoted word), a six-digit number outside the test files, except as the value of a `timeout` or within a longer hash. The scan's own examples are made up. The evidence folder is scanned with `docs/checks/leak_scan.py` against the run's secrets.

## Risks / Trade-offs

- [A state is seen earlier than the old pause ended, and the case meets a product fault that the pause hid] → That is a finding of the product, not of the case. It is recorded, and fixed only by its own issue.
- [A state wait passes on an old state, for example a code of an earlier step] → Each wait for a message starts behind the last match, as today, and each code is new.
- [A rehearsal passes and the long run still fails at a step that needs time] → The rehearsal lists these steps as not judged, so the reader knows what is left.
- [The extension is served by a remote Chrome, so its files are read through the browser] → The identity reads them with `fetch` in the extension's own page.
- [The abstract socket is not visible in another network namespace] → All sessions of the machine share one; the page says that the hold covers one machine.
- [Screen texts of the app change] → The labels are constants in `phone.ts`, and the rehearsal finds a wrong one.
- [Many cases on two computers take hours of device time] → A rehearsal of each case takes 1 to 2 minutes and covers all of them; in full run the comparison, the five endings on both platforms, `radio-links` on both, `locked-default-policy`, and every case whose rehearsal lists a step as not judged.

## Migration Plan

Old cases and the `pause` step go on working. The change is reverted by a revert of its commits; nothing on a device depends on it.

## Open Questions

None.
