# Windows runs of #241

2026-12-26 (UTC), one run of each row group. Page texts and actions with times are in [windows.log](windows.log).
Setup and versions are in [manifest.json](manifest.json). Phone A is the OnePlus A6013, phone B the NE2215.

| Step | Action | Result |
| --- | --- | --- |
| 1 | Disconnect phone A, choose Connect about 1 s later, five times | Pass 5/5. A said "Connecting…", then "Connected". No "could not be verified". B stayed "Connected". |
| 2 | Windows Bluetooth off, wait for the page to ask, on, no click, three times | Pass 3/3. The page asked "Turn Bluetooth on. This page notices it and connects again." Both phones "Connected" 9 s, 17 s and 17 s after Bluetooth returned. |
| 2 | The same after Disconnect of A | Pass. Only B returned (16 s); A still said "Not connected" 60 s later. |
| 3 | A's sharing off and on, B connected, three times | Pass 3/3. A "Connected" without a click about 25 s after sharing was on, each time. B never left "Connected". A code sent from B during the tries arrived each time. |
| 3 | Force-stop A's app and open it | Pass, with one step on the phone that the plan did not have. Opening the app did not restart sharing: the app said "Turned on, but not running" (seen on the phone screen, not logged). The page's tries ended in that state ("Phone, [phone-A] was not among these phones"). After "Start again" on the phone, A was "Connected" 3 s later without a click on the computer. A code from B arrived meanwhile. While B was connected, the search for A also listed and tried B, see below. |
| 4 | Disconnect B and remove it in Chrome, then A's sharing off and on | Pass. Chrome warned that the phone "may still list this computer". B was then a foreign phone nearby: its entry said "Did not connect", A was "Connected" without a click 27 s after sharing was on, and no list showed an entry twice. B was paired again. |
| 5 | Finished pairing panel left open, A's sharing off and on | Pass. A's row offered Connect and said "Choose Connect to search for this phone". After the click the row said "Connecting…" for about 7 s, then the search replaced the finished panel and A connected. |
| 5 | The same, then close the panel | Pass. The search started by itself and A was "Connected" about 3 s later. |

## A connected phone in the list

In the app-restart run of step 3 the search for A listed a device, tried it and marked it "Did not connect" while B said
"Connected". That device was B: the page later listed only it when B was paired again. Android had changed B's
advertising address while the link to B stayed, and the page knows a connected phone's device only by its handle and its
address. B kept its link and its code arrived; the cost is one wasted try. The limit is in
[otp-19-multi-peer.md](../../../otp-19-multi-peer.md).

## Notes on the log

- In step 3 the script's own summary lines say "NEVER": the script lacked a tool for its arithmetic. The times above come
  from the page lines, from "A sharing on" to the first line where phone A is "Connected".
- The first code attempts before step 3 did not arrive: two notifications that `adb` posted on B did not reach the page,
  and the script's typing was wrong twice. No step depends on them. The first code card comes from one tap on "Send" in
  the Test tab, with the app's sample text; that tap is not logged. All codes are synthetic.
- An action line is written by another process than the page lines, so some lines are up to a second out of order.
- Page lines that look the same differ in a part that was removed (codes, addresses). The last field of a page line is the
  text for screen readers, not text on the screen.
- "B paired again" in step 5 was written before the pairing finished; the pairing was finished by the next lines.

## Not covered

Another Windows adapter, another phone model as phone A, the app restart of step 3 with the foreign phone of step 4 (only
sharing off and on was run there), and the 180 s idle limit (out of scope).

## Restored

The test pairings are removed, sharing is off on both phones, phone B's notification listener is off again (it was turned
on for the test codes) and Windows Bluetooth is on. On Windows the test Chrome is closed, and the scheduled task, the host
registration and the test folder are removed. The app was not installed, removed or cleared. Two test notifications that
`adb` posted stay in phone B's notification shade.
