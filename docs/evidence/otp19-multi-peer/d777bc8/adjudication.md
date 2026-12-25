# Adjudication of the OTP-19 physical runs

Date: 2026-12-25. The adjudicator ran none of the cases. Basis: this folder, `design.md`, Tasks 13 to 15
of `plan.md`, the evaluator, and issue #101. Product code was read only to explain a finding.

## Result

- **Isolation held in every run.** No code or record reached a peer that must not get it, and no fault of one peer
  ended, delayed or changed the link of another.
- **Recovery did not meet the plan** in `a4`, `b4`, `b5`, `b6`, and on Windows in `a6`: the disturbed peer came back only
  after a user action. These runs are PARTIAL although the evaluator says `pass`.
- `two-profiles` does not support one statement of the manifest and of `docs/otp-19-multi-peer.md` (finding 1).

## Integrity

- `SHA256SUMS`: every listed file matches, and no file is missing from the list.
- The evaluator has the hash that the manifest names. It was run again on all 52 case files. All verdicts, counts,
  overlaps and violations are equal. In topology B the stored `links` list has the two phones in the other order; the
  content is the same.
- All 1058 notifications in the phone traces, failed attempts included, returned `SUCCESS` and got the callback `GATT_SUCCESS`.

## Verdicts

PASS: the plan's expectation is met. PARTIAL: isolation is shown, but a part of the expectation is not met or not tested.

### Topology A

| Case | Run | Verdict | Reason |
|---|---|---|---|
| a1-two-computers | 1, 2 | PASS | Five codes on both pages, five Refresh on each, overlap 300 s. Background tab: Windows only |
| a2-automatic-copy | 1, 2 | PASS | Windows copied while hidden; the Mac clipboard was unchanged. The Mac never was the copying side |
| a3-slow | 1 (Mac), 2 (Windows) | PASS | The other page showed both codes within about 0.5 s; only the slow session ended, and it came back by itself |
| a4-failed | 1, 2 (both Windows) | PARTIAL | The Mac was unaffected. Windows did not reconnect in 90 s; after a Connect click its pull showed the code |
| a5-orderly | 1, 2 | PASS | No reconnect for 30 s, no code meanwhile, codes after Connect |
| a6-abrupt | 1 (Mac) | PASS | New host and phone in about 10 s, without a click |
| a6-abrupt | 2, 3 (Windows) | PARTIAL | The Mac was unaffected. Windows did not recover in 90 s and asked for a Bluetooth permission; Reconnect was needed |
| a7-ninth | 1 (Mac refused) | PARTIAL | Refusal text, limit on the row, no code to the refused Mac, connected after the reset. The host failure stage is missing |
| a7-ninth | 2 (Windows refused) | PARTIAL | As run 1. The logged "host failure stage" is an old line from before the run (11:20:48 `connection_closed code=user`); no failure stage was recorded |
| a7-ninth | 3 (Mac refused) | PASS | Complete, stage `setup_timeout` three times |
| a8-revoked | 1, 2 | PASS | Three later codes went only to the other computer, on its first connection. "Cannot connect" is shown only by the missing row, see below |

### Topology B (runs 1, 2 on Windows; 3, 4 on macOS)

| Case | Run | Verdict | Reason |
|---|---|---|---|
| b1-two-phones | 1, 2 | PASS | Each code under its phone's fingerprint, two codes about 0.1 s apart, overlap 300 s |
| b1-two-phones | 3, 4 | PARTIAL | As above, but the tab was never in the background |
| b2-automatic-copy | 1, 2 | PASS | Each code copied in its turn in the background, and the right phone named |
| b2-automatic-copy | 3, 4 | PARTIAL | Copy and name are right, but the tab was in front |
| b3-slow | 1 to 4 | PARTIAL | The other phone was unaffected, its buttons stayed enabled, only the stopped phone's row changed. The plan's **Disconnect on the stopped phone was never pressed** |
| b4-failed | 1 to 4 | PARTIAL | The other phone was unaffected. No reconnect by itself; the phone had to be chosen in the search list |
| b5-orderly | 1 to 4 | PARTIAL | As b4 |
| b6-abrupt | 1 to 4 | PARTIAL | As b4; the app itself was back after about 10 s |
| b7-revoked | 1 to 4 | PASS | The row and codes of the removed phone are gone; the other phone received on its first connection |

### Two Chrome profiles (no traces, no evaluator)

| Run | Verdict | Reason |
|---|---|---|
| 1 | PARTIAL | Profile 2 was connected from the start and profile 1 never connected, so the planned order was not run. The log label "profile1 connected" is not true. No code showed in profile 1 |
| 2 | PARTIAL | Planned order. The code showed only in the connected profile. The part "after the first one disconnected" was not tested, see finding 1 |

## Failed attempts

No attempt shows an effect of one peer on another, or a code at a wrong peer.

| Folder | Class | Check of the stated reason |
|---|---|---|
| a1 run-1-failed-setup | Script timing that shows a product weakness | Supported: the phone answered the first record with 3 bytes and closed the link. Windows did not recover in 45 s (finding 5). The Mac connected and got its code |
| a1 run-1-failed-setup-page-not-hidden | Setup | Supported: the log says `visible` |
| a3 run-2-failed-setup | Harness | Plausible: the log stops before the pause; nothing else was kept |
| a4 run-1-failed | **Product, recovery** | The reason blames the script, but the plan expected a reconnect. The later runs passed the evaluator with an added Connect click, not with a changed product (finding 3) |
| a7 run-1-failed-setup | Harness | Supported by the log: no Connect button while the search was open. No trace was kept |
| a7 run-1-failed-setup-2 | Harness | **Partly contradicted.** The reason says that the first attempt reached the phone. The phone trace has one peer and no refused fragment, and the screenshot has no refusal text: no attempt is recorded. The complete runs have one refused fragment for each attempt |
| a7 run-2-failed-setup | Harness | Supported: the rows still said "Connecting…" |
| b1 run-1-failed-setup | Setup | Plausible: stale address, the next run needed the list. No trace |
| b4 run-1-failed-setup | Harness, shows finding 2 | Supported: sharing was not started again, and the dead phone's row said "Connected" |
| b4 run-3-failed-setup | Harness | Plausible from the log. No trace |
| b7 run-1-failed-setup | Harness | Supported: both rows and both links stayed |
| b7 run-1-failed-setup-2 | Harness | Plausible, not proven. The healthy phone's code was "not shown", but the script looked for a fingerprint that the page hides with one row. The page text before the code says "Connected" without a fingerprint; no trace was kept. Four later runs show the code in the same step |
| b7 run-1-failed-setup-3 | Setup | Plausible. No trace |
| b7 run-3-failed | Check | Supported: the phone's clock is 0.83 s behind the page's. The only disconnect of the healthy link follows its last record by 0.45 s and is the script's own |
| two-profiles run-1-failed-setup | Setup | Supported: `unreachable` in the diagnostics |
| two-profiles run-1-failed-setup-2 | **Product, or not decided** | The reason names `access_denied`, but no diagnostics were kept. The log shows that Connect could not be pressed for profile 2 (finding 1) |
| two-profiles run-1-incomplete | Harness | Supported. Until it stopped, codes showed only in the connected profile |

## Where a check is weaker than it looks

- **Label check in topology B.** Both phones have the label "Phone", so the evaluator's label check cannot tell them apart.
  The right source is shown by the fingerprints in `actions.log`. The log checks that a code is under the right phone; it
  does not check that it is absent under the other.
- **Healthy disconnect in topology B.** The evaluator compares the phone's wall clock with a window on the page's clock. The
  OnePlus clock is about 46 s ahead, so in the even runs of `b3` to `b7` it could not have seen a disconnect. Checked by hand
  for all fault runs: each healthy link has one connection and one page handle, and at most the closing disconnect.
- **a7:** the traces end before the reset, so the connection after it is shown by `actions.log` only. Seven of the eight
  slots were occupied by the debug tool.
- **a8:** the removed computer had deleted its own pairing too. The phone's refusal of a removed computer that still
  has its keys was not tried.
- **Wait for a reconnect:** `b4` to `b6` waited 30 s after the old link was dropped, `a4` and `a6` 90 s.
- Screenshots exist for `a7` only. Page states and clipboards are statements of the script.

## Differences from the manifest

- "The other got access_denied until it had a new host" is not shown (finding 1).
- Not named there: `b3` without Disconnect; the missing failure stage of `a7` run 2; `two-profiles` run 1
  in another order than planned; the 46 s clock difference; the phone log's local time zone.

## Private data

No Bluetooth address, serial number, account or user name, e-mail address, key, or pairing code was found, in the text files
or the five screenshots. Six-digit numbers are the synthetic codes. Left in the records:

- four pairing fingerprints, which the manifest declares;
- the phone's UTC+7 time zone, visible in `a7-ninth/run-2/phone-gatt.log` against the UTC action log. The manifest does not name it;
- opaque `connection=`, `scan=` and `device=` ids in the diagnostics.

## What stays unproven for issue #101

- **Real ninth client:** no run had eight real links. The refusal is real, the other seven slots are not.
- **Independent keys and record numbers:** the traces show that no record crossed. Separate keys and counters, and the
  refusal of a record in a wrong session, rest on the automated tests.
- **Byte-exact records:** shown by size and SHA-256. Raw bytes were not kept, by design.
- **Bounded queues and starvation under load:** the traffic was a few records per minute. No queue came near a limit.
- **Unanswered disconnect or send, and the connector's own capacity limit:** not run on devices.
- **Background tab and background copy on macOS.**
- **Bluetooth off on the Mac** (`a4` ran only with Windows), and recovery without a user action where it is PARTIAL.
- **Refusal of a removed computer that keeps its keys.**
- **Two profiles:** whether a second profile can connect after the first one disconnects; macOS.
- **Cleanup:** the manifest says only that the test pairings were removed. Restored settings are not recorded.

## Product findings worth an issue

1. **`access_denied` for one phone blocks the whole page (Windows).** When another link still holds the phone, the connect
   fails with `access_denied`. The page then says "Bluetooth is not available" and asks for a permission that is not
   missing (`a6` runs 2, 3). In `two-profiles` run 2 the second profile made one connect attempt, at 14:00:54. After that the
   script found no Connect that it could press, also after the first profile had disconnected and shut down. So the lasting
   failure may come from the page and not from Windows. The source agrees: `failure-scope.ts` treats this stage as a failure
   of the computer's Bluetooth, and `mayUseBle` in `view-model.ts` then disables search, pairing and Connect on every row
   (`phones.ts`); Refresh and Disconnect of a connected phone stay. With two phones on the page, one phone's failure
   would so block Connect for the other. No run tested that, and it would break the requirement "An error about one phone stays with that phone". **This one touches OTP-19 itself.**
2. **Windows shows a dead phone as "Connected / Received a new code" for about 3 minutes** (`b4` to `b6`, runs 1, 2), until the
   180 s idle rule. macOS noticed within the first check, about 10 s.
3. **No reconnect after Bluetooth returns on Windows** (`a4`, all three attempts). The three automatic attempts are used up
   while Bluetooth is off.
4. **After sharing or the phone's app restarts, the user must search and choose the phone** (`b4` to `b6`, all 12 runs).
   The list has several entries with nothing to tell them apart; the script needed up to four tries of 25 s.
5. **Connect about 1 s after Disconnect fails on Windows** and did not recover in 45 s (`a1` run-1-failed-setup, seen once).
