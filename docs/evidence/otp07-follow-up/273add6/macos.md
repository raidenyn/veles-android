# macOS connector matrix (#127)

Identities are in [manifest.json](manifest.json). Computer: the owner's Mac. Two physical phones, A and B,
paired with a test Chrome profile; the production Native Messaging host in the `VelesOtpDebug` test bundle.
Run folders are under [macos/](macos/), [../03ad714/macos/](../03ad714/macos/) and
[../34c2a40/macos/](../34c2a40/macos/); the folder names the commit of the extension. The host is the same in all.
No computer was restarted. The logs are redacted as on [Windows](windows.md), and "clean" means the same.

The screen was locked while the rows up to F5 ran (the display kept awake). The radio, toolbar and
permission steps ran after the owner unlocked it.

## Setup: the tool changes nothing a user sees

`macos/{tap,no-tap}`: the pages reach the same states, and the phones' transport events have the same kinds
and counts. The series of page snapshots differs (7 and 9) in passing states.

## F2: errors of the actual host

| Row | Runs on | Result | What the page showed, and recovery |
|---|---|---|---|
| No host registered | `273add6/macos/no-host` | PASS | "Native bridge not installed", with the macOS install text; after registration both phones return |
| No common API version | `273add6/macos/no-common-version` | PASS | "Update required"; `incompatible_api`, fatal, stage `negotiation`; no Bluetooth request. The extension of this row is a scratch build that offers only API 2; its one shape violation is that value |
| Radio off during a pairing search | `34c2a40/macos/radio-off-search` | FAIL | The banner appears. No phone was connected before the radio went off. After radio on both are refused `busy/already_connected`; later Connect clicks on the search list connect them, without "Reconnect" |
| Radio off, two links | `34c2a40/macos/radio-off-links`, `radio-off-links-160s` | FAIL | Both connected before. After radio on one returns, the other is refused `busy/already_connected`, still 160 s later. "Reconnect" brings both back. Follow-up [#257](https://github.com/raidenyn/veles-android/issues/257) |
| No adapter, service held by another program | — | EXCEPTION | Owner, 2026-12-26: not run on macOS |

`radio-off-links` stopped at its second "Disconnect" step, since only one row was connected.

## F3: closing with a request open

Two links and one `connect` with no answer. macOS gives no exit code here; the exit was observed with
`kqueue` `NOTE_EXIT`.

| Ending | Runs | Result |
|---|---|---|
| Native port disconnect | `273add6 … closeport-1`, `03ad714 … closeport-2` | PASS |
| Host process killed (`kill -9`) | `273add6 … killhost-1`, `03ad714 … killhost-2` | PASS |
| Connector tab closed | `273add6 … closetab-1`, `03ad714 … closetab-2` | PASS |
| Shut down, before the fix | `273add6 … shutdown-before-fix` | FAIL: "Reconnect" stayed disabled. Fixed in 03ad714 |
| Shut down | `03ad714 … shutdown-1, -2`, `34c2a40 … shutdown-3, -4` | PASS |
| Browser quit (`osascript`) and reopened | `34c2a40 … browser-1 to -3` and `-reopen` | PASS |

In the counted endings the host exited 0 to 31 ms after the ending and the phone links ended 93 to 159 ms after
it, with an uncertainty of about 0.12 s; see `close/timings.txt` of each commit folder.

## F4: loss and recovery

`34c2a40/macos/f4/`: `disconnect`, `stop-app`, `kill-host`, `kill-scheduled`, `kill-open`, `other-fails`,
`unusable` (a Windows-shaped address), `stale`, `shutdown`, `closetab`, and `kill-scheduled-2`. All PASS, with
the same page states as on Windows apart from timing. `kill-open` kills the host while a recovery `connect` has
no answer. In `kill-scheduled` the retry was already posted at the kill; `kill-scheduled-2` kills it in the wait
before the first retry. `stale/stored-addresses.txt` shows that the address changes only after authentication. `other-fails` differs from the plan in the same way as on
Windows. The ambiguous address is NOT RUN on macOS: it needs two stored phones that one search cannot tell apart, and
the [earlier record](../../reconnect-recovery/a5cd33e/macos.md) had one phone.

## F5: late events

`34c2a40/macos/f5`: clean, weakly: after the replay one code came from one phone and a keepalive from the
other. A first attempt overlapped with the leftover process of a timed-out one; its log is kept privately.

## F6: the toolbar button

`34c2a40/macos/f6`, System Events clicks on the pinned button. PASS in every row of the Windows list: one
owner, one host process, the owner's tab in front. Differences from the plan are in `f6/note.txt`.

## The Bluetooth permission (F1 of the plan)

Not run, and accepted by the owner on 2026-12-27. See [the note of the attempt](../34c2a40/macos/permission-attempt/note.txt): System Settings asks
for Touch ID or the password before it changes the switch, and that is the owner's to give.

## Defects the runs showed

- "Reconnect" stayed disabled after "Shut down" when the host's exit reached the page before the page had
  closed its port. Fixed test-first in 03ad714.
- One phone stays refused after the radio is off and on: not fixed here, since the task excludes host
  changes and the host's release rule is a contract. [#257](https://github.com/raidenyn/veles-android/issues/257).

## Attempts that do not count

Kept privately: `mac-tap` and `mac-no-tap`, a first tap/no-tap pair whose event counts differ (the pair above
is the second); `mac-nov.picture-failed`, a no-common-version run whose picture failed; the overlapped F5 run.

The steps of each case are in [../cases/macos/](../cases/macos/); the radio rows used `radio-search`,
`radio-links` and `radio-links-long` of [../cases/windows/](../cases/windows/).
