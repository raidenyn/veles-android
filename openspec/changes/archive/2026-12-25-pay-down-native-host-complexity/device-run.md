# Device run (tasks.md 3.2)

2026-12-25. Native Messaging host and extension development build of commit 36639de, host executable SHA-256
`A81BC198D8900D03B20EB129F7B13E535C5E3E3CED9A2EE29A55BF4508C856D3`; the running process was checked to be that file.
OnePlus 6T, Android 15, fixture build `me.nagaev.veles.otp23`; Windows 10.0.26300; Chrome 159.0.8154.113, dedicated
profile. The base host for comparisons was built from 5777fce on the same PC. The plan names the NE2215 first: on it,
adb cannot grant the sensitive-notification access (`MANAGE_APP_OPS_MODES` is refused), so the OnePlus replaced it.

| Scenario | Result |
|---|---|
| Open the page | pass: bridge version and `Connector ready.` |
| Search | pass: the phone is listed |
| Stop search at once, three times, then Search again | pass: each search ends and the last one lists the phone. It is listed twice (the stopped search's row stays); the base host does the same |
| Pair the phone from the page | pass: it connects without another click |
| One code, then three | pass: one card per code |
| Refresh | pass: still one card per code |
| Disconnect, Connect, new code | pass |
| Phone's Bluetooth off while connected, on, Start again | pass after choosing the phone in the search list: it comes back with a new Bluetooth address, so the saved address does not answer. The base host needs the same |
| Connect, and Bluetooth off at once | pass: `connect_failed` at `gatt_profile`, nothing stays connected; a later connect works |
| Search left running for over five minutes | pass: the search ends at 300 s (the page's side ended it) and a new search works |
| Close the connector page | pass: no `veles-native-host` process within 8 s |

Diagnostics held no `protocol_violation`. A console listener attached through DevTools for a second pass (connect, three
codes, refresh, disconnect, connect, search, close) saw no exception, warning or error. The console of the first pass
was not captured.

## Two observations outside the scenarios

- **Kill of Chrome.** After the test Chrome was force-killed during cleanup, one host of this commit was still running
  about 5 s later and had ended by itself within about 70 s. Timed repeats ended in under 1 s for both hosts, but they
  had no connected phone. The case with a live link was not reproduced, so it is not compared with the base.
- **Second pairing.** Late in the run, after several Bluetooth and sharing restarts, pairing again failed with
  `Pairing did not work`, twice with this commit's host and once with the base host, in the same way.

Restored after the run: listener access, app-op, sharing off, the test pairing removed on both sides (the later pairing
attempts left none), the registry entry, the scheduled task and the run folder on the PC removed. On the NE2215 the
listener access was withdrawn again; the fixture build of the same signer stays installed.
