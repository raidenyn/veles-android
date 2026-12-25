# Device run (tasks.md 4.2)

2026-12-25. Extension development build, Native Messaging host and fixture APK (`me.nagaev.veles.otp23`) built from
commit 071b17d, whose code equals 3dfaef2. OnePlus 6T, Android 15; Windows 10.0.26300; Chrome 159.0.8154.113,
dedicated profile. One phone, not both.

| Scenario | Result |
|---|---|
| Pair with a wrong code | pass: `Pairing did not work …`, nothing added |
| Cancel during the connect, then pair again | pass: the cancelled attempt added nothing |
| Pair with the right code | pass: the same fingerprint on both sides; connects without another click |
| Reload while a pairing runs, 0.4 s after `Pair` | pass: not listed on either side, can be paired again |
| Reload while a pairing runs, 2.5 s after `Pair` | pass: paired on both sides; the page searched, and connected after the phone was chosen |
| One code, three codes, Refresh | pass: one card per code, no duplicate |
| Disconnect, Connect, new code | pass |
| Reload the connected page | pass: reconnects by itself |
| Idle four minutes, then a code | pass: still connected, the code arrives; the oldest of six is dropped (five are kept) |
| Phone's Bluetooth off and on | pass: after about three minutes the page searches; the phone's sharing had turned off; with sharing on again it connects from the list and a new code arrives |
| Remove the phone while connected | pass: the row goes, the phone lists no computer |

Page console: no uncaught exception up to the first scripted reload. After a reload the console capture was gone, so the
later part was checked in the page's diagnostics: no `protocol_violation`.

The run does not reach the abort branches of `link.ts` (a trust reset during a pairing) for certain; unit tests cover
them.

Restored after the run: sharing off, listener access and the sensitive-notification app-op as before, the test pairing
removed on both sides, stay-awake off (its value before the run was not read), the registry entry, scheduled task,
Chrome and run folder on the PC removed.
