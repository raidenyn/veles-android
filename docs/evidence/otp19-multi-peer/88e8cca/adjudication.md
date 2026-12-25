# Adjudication of the runs after the fix 88e8cca

Date: 2026-12-25. The adjudicator ran none of these runs. There are no phone or page traces, so the evaluator does not
apply: the verdicts rest on page text, phone screen text and the last 50 lines of the page diagnostics. This is
weaker evidence than in `../d777bc8/`.

`SHA256SUMS`: all 14 listed files match, and no file is missing from the list.

## Verdicts

| Run | Verdict | Reason |
|---|---|---|
| refused-link/run-3 | PASS for the fix | Windows reported `access_denied` for the NE2215 three times (14:52:35, 14:52:59, 14:53:23). Profile 2 stayed "Connector ready", without the Bluetooth text. The failure was on the NE2215 row only. Disconnect, Refresh and "Pair a phone" stayed enabled, the search ran, and the connected OnePlus delivered a code. Profile 1 kept one connection from 14:52:09 until its own Disconnect. No code showed in a profile without its own connection |
| a6-fixed/run-1, run-2 | PASS for recovery, **not a check of the fix** | After the kill the page had a new host in about 1 s and the phone about 8 s later, without a click; the next code showed. No `access_denied` occurred. Only one computer is in the records, so they show no isolation |

Notes on run-3:

- After profile 1 disconnected, profile 2 got the NE2215 at the first device chosen in its open search list
  (14:54:39, connected 14:54:40), with no restart of its host in the log. **Connect on the row was not pressed**: the log says "no enabled
  button", because the row was still searching. The log label "plain connect" is not exact.
- Pairing and a second search were not started; their buttons were enabled or the search was already running.
- When the script chose the OnePlus for the NE2215 row, the page repeated `busy already_connected` about once a second
  for some seconds. No effect on the OnePlus link was seen.

## Failed attempts

| Folder | Class | Check of the stated reason |
|---|---|---|
| refused-link/run-1-failed-setup | Setup and harness | The OnePlus was not connected: supported. The reason is not complete: the open search belonged to the NE2215 row, whose note changed, while the OnePlus row said "Choose Connect to search for this phone". The part that ran agrees with run-3: three `access_denied`, page ready, **Connect of the other phone still enabled**, and the NE2215 connected from the list after profile 1 disconnected |
| refused-link/run-2-failed-setup | Setup | Supported: the NE2215 said "No paired devices yet". That a cleanup script did it is not in the records. The OnePlus listed one computer, not connected; which profile that was is not recorded |

Neither shows a code at a wrong peer or an effect of one peer on another. Run-2 shows by accident that a phone without the
pairing refuses computers that still have theirs: every link was closed at once, and no code showed. `../d777bc8/adjudication.md` lists
that as unproven; this is a hint, not a planned check.

## Private data

No Bluetooth address, serial number, account or user name, e-mail address, key or pairing code was found. Two pairing fingerprints are
kept, as the manifest says. The diagnostics have opaque `connection=`, `scan=` and `device=` ids.

## The manifest

- "The NE2215, which refuses the second" is not shown: the records have only `access_denied` from the Windows host, and the
  fix takes it as a refusal by Windows.
- The list of removed data is copied from `../d777bc8/`: there are no phone traces and no screenshots here.

## What stays unproven

- **Recovery after a killed host when Windows does refuse the connect** (`../d777bc8/` `a6` runs 2 and 3). By the source, three
  refusals start no search, so a click on Connect is probably still needed.
- Connect pressed on the row after the other profile disconnected.
- Pairing, or connecting another phone, while one phone is refused: only the enabled buttons were seen.
- The complete refused-link case ran once. The plan asks for a repeat; run-1-failed-setup repeats only a part.
- Two profiles on macOS.
