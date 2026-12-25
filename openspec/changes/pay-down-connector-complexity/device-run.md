# Device run (tasks.md 3.2)

2026-12-25. Extension development build and Native Messaging host of commit 05f3563. OnePlus 6T, Android 15, fixture
build `me.nagaev.veles.otp23`; Windows 10.0.26300; Chrome 159.0.8154.113, dedicated profile. The plan names the NE2215:
another task's run held it, so the OnePlus replaced it.

| Scenario | Result |
|---|---|
| Open the page | pass: bridge version and `Connector ready.` |
| Toolbar action while the connector tab is open | pass: the open tab gets the focus, no second tab |
| Search, Stop search, Search again | pass: the phone is listed, the button and `Search running` follow. The texts `Searching …` and `Not searching.` are not on the page, on master either: nothing renders them |
| Pair from the page | pass: it connects without another click |
| One code, then three | pass: one card per code |
| Refresh | pass: still one card per code |
| Disconnect, Connect, new code | pass |
| Reload the page | pass: reconnects by itself, new code arrives |
| Phone's Bluetooth off and on | pass: the session ends at the idle deadline (3 minutes), attempts, then search; after `Start again` on the phone a new link opens |
| End the host process | pass: the bridge restarts and the phone reconnects; `Reconnect attempt 1 of 3 pending.` shown. See below |
| Remove the phone while connected | pass: the row goes, the phone lists no computer |

Page console: no uncaught exception, no `protocol_violation`.

**Seen also on the base commit 5a12058.** After the host process is ended, the new host sometimes answers connect
attempts with `access_denied`; the page then shows `Bluetooth is not available` and `Phone could not be verified`, and
`Reconnect` recovers. With this branch it happened in about two of six kills, with the build of 5a12058 in one of five,
with the same texts. The host is not changed by this branch.

Restored after the run: listener access, sensitive-notification access, sharing off, the test pairing removed on both
sides, the registry entry and the run folder on the PC removed.
