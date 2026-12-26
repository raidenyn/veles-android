# Adjudication of the connector evidence (#127)

Date: 2026-12-26, at 955617c. The adjudicator is an agent that ran none of the device runs. It read the published files and,
where they carry no times, the private raw phone traces. It used no device.

**Method.** `sha256sum -c SHA256SUMS`: 391 of 391 match. The judge ran again on every redacted log that has a
judgement (aliases replaced by synthetic handles): every field equals the stored one. The connector and device-matrix unit
tests pass (1010). `test:connector-browser` was not run: Chrome for Testing does not start in this environment.
Verdicts are about the claim of the line, not about the product. "Confirmed" of a `NOT RUN` or `FAIL` line means that
the line reports it correctly.

## Ledger lines

| Item | Platform | Ledger | Verdict | Reason |
|---|---|---|---|---|
| 1.1 | Windows | EXCEPTION | confirmed | The case is not applicable; the label is wrong, because no owner decision covers it |
| 1.1 | macOS | NOT RUN | confirmed | The note says that the switch was not changed for a check |
| 1.2 | macOS | NOT RUN | confirmed | As 1.1 |
| 1.3 | macOS | NOT RUN | confirmed | As 1.1; the unit tests for the clearing exist and pass |
| 1.4 | macOS | PASS | confirmed | The manifest records it; the signature itself cannot be checked from the files |
| 2.1 errors | Windows | PASS | confirmed | Page texts and errors match in each case; the held service affects one phone and leaves the other connected |
| 2.1 no adapter | Windows | NOT RUN | confirmed | The attempt did not reach the state |
| 2.1 errors | macOS | PASS | confirmed | Page texts and errors match |
| 2.1 adapter, service | macOS | EXCEPTION | confirmed | The owner's decision is recorded in the change |
| 2.2 | Windows | PASS | confirmed | By the 273add6 runs. The 34c2a40 search run does not show it, see 1 below |
| 2.2 | macOS | FAIL | confirmed | It fails, but the search run fails differently from the text, see 2 |
| 2.3 | both | PASS | confirmed | `hello` is first on every port, no post before ready, no send repeated |
| 3.1 | both | PASS | confirmed | Each counted run has two links, a search and one open connect at the ending |
| 3.2 | Windows | PASS | not confirmed | Cleanup, new handles and link release are shown; the published times are wrong, see 3 |
| 3.2 | macOS | PASS | not checkable | Cleanup and release are shown; no release time or bound is published, see 3 |
| 3.3 | both | EXCEPTION | confirmed | The owner's decision is recorded; host exits are recorded |
| 3.4 | both | SIMULATED | confirmed | The named unit test exists and passes |
| 4.1 | both | PASS | confirmed | Finite retries, then search; after a killed host a new port opens first |
| 4.2 stale, invalid | Windows | PASS | confirmed | Log and stored-address record agree |
| 4.2 ambiguous | Windows | REUSED | confirmed | The old record shows a search that tried another phone first; it does not use the word "ambiguous" |
| 4.2 stale, invalid | macOS | PASS | not confirmed | Stale, invalid and fallback are shown; there is no stored-address record for "saved only after authentication" |
| 4.2 ambiguous | macOS | REUSED | not confirmed | The old macOS record had one phone, so no choice between candidates |
| 4.3 | Windows | PASS | not confirmed | In both counted kill runs no recovery was waiting or open at the kill, see 4 |
| 4.3 | macOS | PASS | not confirmed | Open connect: shown. Scheduled wait: the retry was already posted at the kill, see 4 |
| 4.4 | both | PASS | confirmed | No connect after Disconnect, Shut down or closing; no send repeated |
| 5.1 | Windows | PASS | not confirmed | Late events change nothing, but no code arrived during or after the replay, see 5 |
| 5.1 | macOS | PASS | confirmed | Weakly: one code from one phone, a keepalive from the other |
| 5.2 | both | PASS | confirmed | The tool is at the real port; its source hashes match the manifests |
| 6.1 | both | PASS | confirmed | One ready owner and one host in every row, owner's tab in front |
| 6.2 | both | PASS | confirmed | A click after the worker stop leads to the owner |
| F1 | both | PASS | not checkable | The unit test passes; no device row opens a duplicate after a worker restart, and no browser-test result is published, see 6 |
| F2 | both | PASS | confirmed | The audit passes in the unit tests and in the repeated judge runs |
| E1 | both | PASS | not confirmed | Until the lines above are corrected |
| E2 | both | PASS | confirmed | Tool hashes match; host, app and extension hashes cannot be recomputed from the repository. The 72aa368 manifest has no archive hash or version name |
| E3 | both | PASS | not confirmed | Some attempts are neither published nor named, and `ledger.md` has no checksum, see 7 |
| E4 | both | NOT RUN | confirmed | This file is the adjudication |
| E5 | both | NOT RUN | confirmed | #102 is open and the connector documentation still calls #127 open |

## Overstated, missing or inconsistent

1. **34c2a40, Windows, radio off during a search.** Neither phone was connected before the radio went off. After it came
   back the automatic tries failed, and the first link came about 64 s later, after clicks on the pairing search and
   Disconnect. "All PASS, return without a click" holds for the links run only. This product code has no clean run of
   the search case.
2. **macOS, radio off during a search.** Both phones were refused with `busy/already_connected`, not one, and neither
   had been connected before. Later Connect clicks connected both without Reconnect. The text in `macos.md`, the ledger
   and #257 ("one phone returns", "until Reconnect") does not fit this run.
3. **Closing times.** The page events are on the PC clock, but `timings.txt` corrected only the browser entries, which
   gives the impossible negative host exits (-126 to -137 ms). On one clock the host exits 11 to 13 ms after the ending
   (-2 ms when it was killed), and the phone links end 3.17 to 3.32 s after it, not 3.06 to 3.15 s, each about ±0.16 s. The
   browser row points to `clock.json`, which has no link end. The published trace kinds have no times. The private
   traces give 0.09 to 0.16 s on macOS; a timings file is needed there.
4. **Kill during a recovery.** Windows `kill-scheduled` and `kill-open`: one phone was connected and the other was
   searching since the page opened. The rejected run `f4/invalid/kill-open-failed2` does have an open recovery connect
   at the kill, with a clean new port. macOS `kill-scheduled`: connect posted at 31.27 s, host killed at 31.88 s. A kill
   during a scheduled wait is shown on neither platform, only by a unit test.
5. **Windows late events.** Between the replay and the end each phone sent one keepalive and no code. The sentences
   about codes that arrived on the new port are not supported.
6. **Browser test.** The only passing log found is private, from just before d52aba4 was committed. The later private
   logs, up to 03ad714, fail earlier in the script ("Target page, context or browser has been closed"), before the
   duplicate-page check. The cause is not established, and there is no log for 34c2a40.
7. **Attempts.** Not published or named: the Windows runs `after-adapter` and `warm`, and on macOS a first tap/no-tap
   pair with different event counts and a no-common-version run whose picture failed. `macos.md` says that the
   overlapped F5 run was not kept; it exists privately. `SHA256SUMS` lacks `ledger.md` and this file.
8. **Tap and no tap.** "Page texts are identical" is not literal: the sequences of page snapshots differ (8 and 6 on
   Windows, 7 and 9 on macOS), in passing states. The phones' event counts are equal, the order is not always.
9. **macOS toolbar rows.** "Every row of the Windows list" is too much: there is no row for "no page, one click" or
   "page in the background, one click" by itself, only equivalents.
10. **Steps.** The case files are not published. The logs say "click" or "pause" without which button or action, so
    clicks and radio or phone actions cannot be identified from the evidence.
11. **Held service, Windows.** "Keeps its codes" means that the row kept its text; no new code came during the hold.

## Private data

None found: no serial number, device address, account, phone name, installation id, raw handle or code in the
texts, and none visible in the screenshots. `stored-addresses.txt` has shortened address hashes, a low risk.

## Second pass (2026-12-26, at 98e5ccb)

Scope: the findings above, the changed lines and the new runs. No device was used. `sha256sum -c SHA256SUMS`: 465 of 465
match before this section was added. The judge ran again on the five new logs: every field equals the stored one.

### Findings of the first pass

| Finding | State | Reason |
|---|---|---|
| 1 Windows radio search | resolved | `radio-off-search-2`: both linked before, banner, both back without a click |
| 2 macOS radio search | resolved | `macos.md`, the ledger and #257 now fit the logs |
| 3 Closing times | resolved | Nine of 27 rows recomputed from the raw traces: equal. The ranges in the texts fit |
| 4 Kill during a recovery | resolved | See the table below |
| 5 Windows late events | resolved, one clause open | See correction 1 |
| 6 Browser test | resolved | The lines equal the private log made after 955617c; the duplicate check passes |
| 7 Attempts | partly | The Windows list is wrong in two places, see correction 2 |
| 8 Tap and no tap | resolved | The texts give the different snapshot counts |
| 9 macOS toolbar rows | not resolved | Two rows were added without a source, see correction 3 |
| 10 Steps | resolved, one gap | The case files are published; the macOS radio cases are missing, see correction 4 |
| 11 Held service | resolved | The text says that no new code was sent |

### Changed lines

| Line | Verdict | What the record shows |
|---|---|---|
| 1.1 Windows, NOT RUN | confirmed | Not applicable |
| 2.2 Windows, PASS | confirmed | Radio on by 34.1 s, links at 45.9 and 46.8 s, first later click at 75.5 s |
| 2.2 macOS, FAIL | confirmed | Search: both refused. Links: one back, the other refused until Reconnect |
| 3.2 Windows, PASS | confirmed | Links end after 3.17 to 3.32 s; the largest uncertainty is 0.188 s |
| 3.2 macOS, PASS | confirmed | Host exit after 0 to 31 ms, links after 93 to 159 ms, ±0.11 to 0.13 s |
| 4.2 stale, macOS, PASS | confirmed | Same address during the failed tries, another after the new link |
| 4.2 ambiguous, macOS, NOT RUN | confirmed | |
| 4.3 Windows, `kill-open` | confirmed | Connect at 48.32 s, no answer, host gone at 48.71 s; then `hello` first |
| 4.3 Windows, `kill-scheduled` | confirmed | Second failure at 56.20 s, host gone at 56.55 s, no connect between |
| 4.3 macOS, `kill-scheduled-2` | confirmed | Link lost at 35.28 s, host gone at 35.52 s, no connect between |
| 5.1 Windows, PASS | confirmed | 38 new-code records after the replay, 19 on each connection; no post |
| 5.1 Windows, "none under the other phone" | not checkable | Names and codes are hidden, also in the private log |
| 5.1 macOS, PASS | confirmed | The weakness is now stated |
| 6.1 macOS, PASS | confirmed | By the rows that were there before; the two added rows are not checkable |
| F1, PASS | confirmed | By the browser test; the missing device row is stated |
| E1, PASS | confirmed | Once the corrections below are made |
| E2, PASS | confirmed | The rebuilt Windows host and the repeats are in the manifest |
| E3, PASS | not confirmed | Until corrections 2 and 3 are made |
| E4, PASS | confirmed | By this file |

### Still to correct

1. `273add6/windows.md`, F5: replace "38 arrived on the new port's connections, none under the other phone" with
   "after the replay 38 arrived, 19 on each phone's connection". Replace "changed no page text" with
   "changed no page text (only the lines for new codes changed)".
2. `273add6/windows.md`, "Attempts that do not count": `f5.one-send` and `f5.picture-failed` are not "kept only
   privately"; they are published in `windows/f5/invalid`. Remove them from that sentence. Only one private radio-search
   run failed at the button that was gone; the other is the published `83d35ae/windows/radio-off-search-failed`. Write
   "one radio-search run whose last step failed on a button that was already gone". Also name the
   first tap/no-tap pair on 72aa368, which exists only privately; the published pair there is the second.
3. `34c2a40/macos/f6/rows.txt`: the first six lines ("no page, one click", "page in background, one click") were added
   after the first pass. Their click times are in no private file; the kept raw output begins
   with "no page, five clicks". Keep the raw output and name its source in `f6/note.txt`. If there is none,
   remove the six lines and write in `macos.md`: "PASS in every row that ran; one click without a page and with
   a page in the background are shown only by equivalent rows".
4. `273add6/macos.md`, last line: `cases/macos/` has no radio case. Add "the radio rows used `radio-search`,
   `radio-links` and `radio-links-long` of [../cases/windows/](../cases/windows/)".
5. `SHA256SUMS`: write it again after these changes and this section.

### Private data

None found in the added files: no code, serial number, device address, name, account name, installation id or raw
handle. The added picture hides the codes and the phone names; its two copies are identical. The macOS
`stored-addresses.txt` has shortened address hashes, as the Windows one, a low risk.

## Corrections after the second pass (by the author of the runs, not the adjudicator)

1, 2 and 4 are made as written. 3: the source of the six lines is named in `34c2a40/macos/f6/note.txt`; the text
was copied from the session record, so the adjudicator could not check it against a file. 5: done.
