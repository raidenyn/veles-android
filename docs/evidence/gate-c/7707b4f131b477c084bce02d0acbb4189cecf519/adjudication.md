# Gate C adjudication

Commit under test `7707b4f131b477c084bce02d0acbb4189cecf519`. Adjudicated on 2026-12-27 by an agent separate from the
implementer. It ran none of the cases and touched no device or computer.

Basis: this folder, the raw records outside the repository, the runbook, D11 to D13 of the design and the specs of the
change. The adjudicator also read the uncommitted test scripts, ran `leak_scan.py` and `gate_c_timing.py` again on the
stored captures, compared the stored APKs and unpacked the LevelDB tables of the two profile captures.

Rows judged: the 53 that `docs/gate-c/matrix.json` lists as `NOT RUN`.

- **PASS: 47. FAIL: 0. NOT RUN: 6.** No record shows a product failure in a counted run.
- A row is `NOT RUN` when its `case` or `claim`, as worded, says something that the evidence contradicts or does not
  show. Five of the six need only a narrower wording to be a pass; `W.no-expired-code-after-restart` needs a record.
- "Note" means a sentence that the implementer wrote during the run. "Port log" means `log.jsonl` of the device matrix.

## Verdicts

| Row | Verdict | Rests on | Reservation |
|---|---|---|---|
| `P.locked-default-policy` | PASS | `locked/run.json`, judged again: pass; samples | None. Swipe lock, USB power |
| `P.permission-revoked-in-session` | PASS | Snapshots: new process, empty buffer, no service, bank notification kept, new session | Key erasure follows from the ended process |
| `P.process-ended-in-session` | PASS | Snapshots: new process, empty buffer, service back, new session | The reconnect time was not measured |
| `P.force-stop` | PASS | Snapshots: no service, empty buffer, new session after "Start again" | "Stayed off" was watched for about half a minute |
| `P.task-removed` | PASS | Same process and session, two later pulls | That the task was gone is a note |
| `P.bluetooth-off-in-pull` | PASS | Recorded result "interrupted", snapshots, new session | The new pull needs "Start again". Key erasure is inferred from the new session |
| `P.bluetooth-off-in-push` | PASS | Snapshots: a new local notification, event kept, new session | The push was held by a debug hook. Key erasure is inferred |
| `P.stop-during-start` | PASS | Log excerpt, service gone; note on two searches | See point 4 |
| `P.restoration` | PASS | Snapshots: new process, service back, empty buffer, new session | None |
| `P.ninth-client` | NOT RUN | Refusal and recovery are shown | "The eight stay connected" is not shown: a debug counter filled the slots, there were no eight clients. Pass if the claim says "a client is refused while all eight slots are taken, and connects after one is free" |
| `P.key-loss` | PASS | Snapshots, two pulls, notes | With the limit of point 1, which `not_shown` must state |
| `P.damaged-trust-store` | PASS | Failed pull, snapshots, new session after pairing | The app's message and "no connection reached the phone" are notes |
| `P.revoked-peer` | PASS | Two pulls without a session, page texts | That the link reached the phone is a note without its log lines. Its time is two minutes before the note that sharing was on |
| `P.notifications-blocked` | PASS | Snapshot: bank notification kept, none of Veles, event handled | None |
| `P.local-otp-with-sharing-failed` | PASS | Recorded count of local notifications 4 to 5, no service | None |
| `P.two-computers-one-fails` | PASS | `regression/macos.txt`, 14:53 to 14:55 | The links were ended with Disconnect, not by a fault |
| `P.log` | NOT RUN | Two captures, scanned again: no hit | They cover the last 19 minutes only. The locked run's log is a third. No log was kept of the other phone rows or of the computer rows. The locked log did hold a code and name, written by the test's own `adb` command. Pass if the claim names the captured windows and that line |
| `P.app-data` | PASS | Both folders, scanned again | See point 3. The list lacks earlier pairing codes |
| `P.backup` | PASS | Archive listing. `sharing.xml` was in the app's data two minutes earlier and is not in the archive | That test text and raw-log setting were set before the backup is only stated in `leaks.md` |
| `W.service-held` | PASS | Port log: `access_denied` four times, other phone delivers, held phone connects after the release | The holding program itself left no record |
| `W.worker-restarted` | PASS | Port log: one port through the whole run, code after the stop | The tab count was only printed. Toolbar action over DevTools |
| `W.bridge-removed` | PASS | Port log: "host not found", the page's message, recovery | A live link goes on. The message comes on a new page |
| `W.bridge-replaced` | PASS | Port log: second port, delivery, no repeated send | That the new process was the second build is only stated. It needs Shut down and Retry |
| `W.connect-to-absent-phone` | NOT RUN | Port log: error shown, second phone connected and delivering | The error came 7.8 s after Connect, from Windows itself, so "after its limit" is not shown. Pass if the claim says "within its limit" |
| `W.stale-address` | PASS | Port log: lookup fails, search, right phone found and delivering | None |
| `W.ambiguous-address` | PASS | Port log | See point 5 |
| `W.damaged-trust-store` | PASS | Port log: the page's message, no connect in 33 s, code not received | Pairing again is not in the log; both phones are connected in the later `service-held` log |
| `W.no-expired-code-after-restart` | NOT RUN | One sentence in `computers.md` | The raw records hold only the time of the post. No record of the restart or of the check |
| `W.pull-push-reconnect` | PASS | `regression/windows.txt`, three passes | Pairing is not a logged step; removed phones are connected again later, which needs a pairing |
| `W.manual-copy` | PASS | `regression/windows.txt`, three passes | Point 6 |
| `W.automatic-copy` | PASS | `regression/windows.txt`, three passes | Point 6 |
| `W.copy-fails-visibly` | PASS | `regression/windows.txt`, three passes | The failure was injected in the page |
| `W.regression-pass` | PASS | `regression/windows.txt` | Radio not switched with a message in flight |
| `W.two-phones-one-fails` | PASS | `regression/windows.txt`, 14:42 | "Fails" is sharing turned off |
| `W.bridge-output` | PASS | Capture, scanned again | One short run |
| `W.page-and-worker-console` | PASS | Capture, scanned again, with planted markers | One short run |
| `W.browser-storage` | NOT RUN | Capture and unpacked tables: no hit in the profile | The case says "browser storage", and `storage.session` holds codes. See point 2 |
| `M.worker-restarted` | PASS | As on Windows | As on Windows |
| `M.bridge-removed` | PASS | As on Windows | As on Windows |
| `M.bridge-replaced` | PASS | As on Windows | As on Windows. The two builds are the same program before signing |
| `M.connect-to-absent-phone` | PASS | Port log: `setup_timeout` 20.0 s after Connect, second phone delivers | None |
| `M.stale-address` | PASS | As on Windows | None |
| `M.damaged-trust-store` | PASS | Port log, as on Windows | Pairing again is not in the log; both phones deliver in the later regression pass |
| `M.no-expired-code-after-restart` | PASS | A raw note with times, which fit the stored time of the post | Weakest pass here: a note, no output of the check |
| `M.pull-push-reconnect` | PASS | `regression/macos.txt`, three passes | Pairing is not a logged step; the page text at 14:33 says that a phone is paired |
| `M.manual-copy` | PASS | `regression/macos.txt`, three passes | The first try failed in the test script, not in the product |
| `M.automatic-copy` | PASS | `regression/macos.txt`, three passes | Same |
| `M.copy-fails-visibly` | PASS | `regression/macos.txt`, three passes | The failure was injected in the page |
| `M.regression-pass` | PASS | `regression/macos.txt` | Radio not switched with a message in flight. More failed tries than `regression.md` says, see below |
| `M.two-phones-one-fails` | PASS | `regression/macos.txt`: the other phone delivered in all three tries | The failed phone came back by itself only in the third |
| `M.bridge-output` | PASS | Capture, scanned again | One short run |
| `M.page-and-worker-console` | PASS | Capture, scanned again, with planted markers | One short run |
| `M.browser-storage` | NOT RUN | Capture and unpacked table: no hit in the profile | As on Windows |

## The six points

1. **Key loss: agree, pass with the limit.** The claim is about trust, and that is shown: no new session, no new
   identity by itself, recovery after pairing. The spec asks that no session authenticates after the loss; the open one
   had authenticated before. But "no OTP data flows until pairing is repeated" can be read more strictly, and one code
   did flow. The owner should see this limit when deciding.
2. **`storage.session`: agree with leaving it out of the claim, not with the case text.** It is kept in memory, it is
   the documented place of the history, and the claim speaks of the profile's storage. The case says "Browser storage
   holds no code", and a scan of `storage.session` finds codes. Word it as "The browser profile's stored data holds no
   code, name or pairing code" and name `storage.session` in `not_shown`; both rows then pass.
3. **App data: agree.** Each match was read in place. Three secrets match digits inside elapsed-time numbers and one
   matches digits inside a hex id. The files are dated the day before the runs. All 37 trace files of each phone were
   left out, not only the four; the original scan does fail, so the row must say that it passes without them.
4. **Stop during start: agree, on more than the searches.** The log has "no callback found" when the late start is
   reported. To the adjudicator's knowledge, Android stops the set itself in that branch. The dump lists entries of
   another app that are days old in the same way, so an entry there does not prove an advertisement. The searches left
   no output, and they followed a second race on the second build. `phone-cases.md` calls the entry "history"; the dump
   lists it under "Ongoing advertising".
5. **Ambiguous address: agree, and the row can be a pass.** The port log shows the wrong phone answering at the shared
   address, the page dropping it as not verified, and the right phone found by a search. It shows one address in two
   records, not one address that leads to two phones; `not_shown` must say so. Page codes are hidden in the log, so
   "only under its own phone" rests on connection and row status.
6. **Summary lines: enough for some rows.**
   - Regression, delivery, copy, two phones: enough. The lines have times and page texts, were written by the script and
     repeat. The clipboard was overwritten before each check, so "True" means a real copy. The scripts are not in the
     repository, so a reader cannot check what a line means.
   - Two computers: enough, for the same reasons.
   - Leak rows: enough where the capture is stored, because the scan was repeated. Not enough for `P.log` as worded.
   - Backup: the archive is enough for the sharing switch; the other two settings rest on a sentence.
   - `no-expired-code-after-restart`: a dated raw note is just enough on macOS. On Windows there is none.

## Corrections that the other records need

- `computers.md`: "after about 20 s" is wrong for Windows; it was 7.8 s.
- `leaks.md`: "every code, merchant name and pairing code of the runs" is wrong. The list has 5 pairing codes; about a
  dozen pairings before 14:56 UTC are missing, and one code and name posted by hand. The pairings inside the final
  captures are in the list. A scan for the missing code and name found nothing; the pairing codes cannot be checked.
- `leaks.md`: it does not say that the phone logs cover only the end of the runs. The raw backup archive also fails the
  scan, on the same trace files as point 3. The DevTools dump does not cover old values in compressed tables, as it
  claims; the adjudicator unpacked these tables and found nothing.
- `regression.md`: on macOS two one-phone-fails tries did not recover, not one. The first, at 14:27, shows no finished
  pairing panel. A bridge-end try at 14:37 has no result line. "Clipboard unchanged" was not checked, only that it does
  not hold the code.
- `phone-cases.md`: see point 4 for the "history entry".
- `manifest.json`: it does not say which app build the OnePlus 6T ran. Both stored copies of its app are an older build
  without this change. The app's own record shows an update at 13:33:45 UTC, before the first row with two phones, and
  the backup follows the new rules. So the frozen build is likely but not recorded; its hash must be added.
- `SHA256SUMS` does not list this file yet.

## What the evidence does not show

- A secure lock, a restart of a phone or computer, battery operation, or a signed or installed release.
- The phone lifecycle rows on any phone but the NE2215.
- Eight real clients at once, or two phones behind one address.
- A copy that fails for a reason of the operating system, or the radio going off with a message in flight.
- The phone's log during the crash, key-loss, damaged-store and computer rows.
- Direct proof of key erasure on the phone; it is inferred from ended processes and new sessions, and tested automatically.
- An open session ending when the identity key is lost: it does not.

# Second adjudication, 2026-12-27

By the same adjudicator, after the five narrowed claims, the Windows rerun and the corrected notes. It ran no case and
touched no device. It judged the six rows from the evidence, not from the status that `docs/gate-c/matrix.json` already
had. **PASS: 5. NOT RUN as worded: 1.** The first section above is unchanged and describes the state before this.

| Row | Verdict | Why |
|---|---|---|
| `P.ninth-client` | NOT RUN as worded | "Connects after one is free" was not observed: the debug counter went from eight to none, and the user then chose Connect. The adjudicator proposed that wording above, and it was wrong. With "A client is refused while all eight slots are taken, and connects after the slots are free" the row is a PASS, without a new run |
| `P.log` | PASS | The claim now names the two windows and the line of the test's own command, and `not_shown` names the logs that were not kept |
| `W.connect-to-absent-phone` | PASS | The port log shows the error 7.8 s after Connect, inside the 20 s limit, and the second phone delivering after it |
| `W.browser-storage` | PASS | The claim is now about the profile's stored data, and `not_shown` names `storage.session`. The case text is fixed by the validator. A new search of the capture and its unpacked tables for any free-standing six-digit number found only parts of time stamps and file names, so the pairing codes missing from the scan list are not there either |
| `M.browser-storage` | PASS | The same, with the same search |
| `W.no-expired-code-after-restart` | PASS | The rerun: code seen on the page, browser and bridge ended 12.6 minutes later, no host left, new host process, phone connected again, neither code nor merchant on the page. The raw times agree with each other and with the stored time of the post |

Limits of the rerun, none of which changes the verdict:

- Browser and bridge were restarted together. A restart of the bridge alone, with the page open, is not shown. This also
  holds for `M.no-expired-code-after-restart`; `not_shown` of both rows should say so.
- The extension's hash differs from the first build. The adjudicator got the same new hash from the present build folder
  and found no difference in the product sources between the frozen commit and the branch. The cause stays open.
- The committed step lines leave out two error messages of a process-list command and two empty lines that the raw file
  has. They do not affect the result, but `rerun.md` does not say that lines were removed.

## Still wrong or incomplete

- `docs/gate-c/matrix.json`, times: `P.locked-default-policy` says "morning UTC"; the run was 12:06 to 12:39 UTC. The
  phone rows say 12:50 to 13:30; the first began at 12:40. The leak rows say 14:56 to 15:30; the phone logs end at 15:16.
- `docs/gate-c/matrix.json`, `P.log`: "the last 19 minutes of the runs" is no longer exact, because the rerun came later.
  "14:56 to 15:16 UTC" would be. The rerun's phone log was not scanned.
- `computers.md`: the Windows result of `no-expired-code-after-restart` still rests there on the first run, which left no
  record. It should point to `rerun.md`.
- `manifest.json`: the app hash of the OnePlus 6T is now given. It agrees with the other evidence, but no stored raw
  record shows how it was read.
- `SHA256SUMS` must be made again, because this section changed this file.

The other corrections asked for above are made and are right. The wording of the other 47 rows holds, with the limits
that their `not_shown` now names.
