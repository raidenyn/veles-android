# Locked phone with the default policy

Row `P.locked-default-policy`. Run on 2026-12-27 at the frozen commit, on a OnePlus 10 Pro (NE2215,
Android 15, user build) on USB power, with a swipe lock and the default policy `Unlocked only`, not
changed. Computer: macOS 26.5.2, Chrome for Testing 159.0.8154.112, the frozen extension and Mac
host of `../manifest.json`.

Judgement: `python3 -I docs/checks/gate_c_timing.py run.json` printed `locked phone run: pass`.
All times in `run.json` are phone monotonic milliseconds.

| Minute | Observed |
| --- | --- |
| 0 | The phone was locked. It reported a locked state in every sample until the unlock |
| 20 | The bank notification was posted; the phone buffered one event with a lifetime of 600 s |
| 21.5 and 23.3 | The page disconnected and connected again: the phone answered that it does not share codes while locked. No code reached the page |
| 26.1 | The phone was unlocked |
| 26.3 | A pull showed the code on the page |
| 30.0 | The first sample after the expiry showed neither an event on the phone nor the code on the page |
| 32.2 | A new pull returned nothing |

The longest gap between two recorded phone states was 85.6 s. The phone's clock was 2.5 s behind the
computer's before the run and 0.01 s behind after it; no judgement compares the two clocks.

## Captures and the leak scan

The phone log and the app's data folder were scanned for the run's codes, merchants and pairing code;
they stay outside the repository. The scan found the posted code and merchant in one line of the phone
log: the Android debug daemon logging the command that the test itself used to post the notification.
With that one line removed, the log and the app's data folder had no hit. The browser's consoles and
the bridge's error output were not captured in this run.

## A run that does not count

An earlier run the same day is void. The test script looked for the page's Disconnect, Connect and
Refresh buttons by the wrong names, so no reconnect and no pull happened; the judge rejected its
record for missing fields. It did not show a code on the locked phone or push one.
