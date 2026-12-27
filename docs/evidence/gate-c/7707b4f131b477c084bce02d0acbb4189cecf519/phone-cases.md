# Gate C new phone cases

Commit `7707b4f131b477c084bce02d0acbb4189cecf519`, debug app `me.nagaev.veles.otp23`, run on 2026-12-27 on
the NE2215 phone with the Mac test profile of Chrome for Testing. The phone runs a second build of the same
source and certificate from `P.stop-during-start` on (`manifest.json`). Delivery policy: the default.
Notifications were posted with `adb shell cmd notification post`; codes were random and are not recorded.

A session is named by the first characters of its id, as the debug harness reports them.

| Row | Result | What was done and seen |
|---|---|---|
| `P.permission-revoked-in-session` | pass | Nearby devices revoked in Settings during a session: the process was ended, the buffer emptied, the service gone, local notifications stayed. After "Start again" the page reconnected by itself. Session `110e1022`, then `4603a6c4`. |
| `P.process-ended-in-session` | pass | `am crash` during a session: the system restarted the service and only the new event was delivered. Session `4603a6c4`, then `2c87ceb2`. |
| `P.force-stop` | pass | Sharing stayed off until "Start again"; no old code came back. Session `2c87ceb2`, then `27190c46`. |
| `P.task-removed` | pass | The task was removed by the second swipe; sharing and the session `27190c46` went on. |
| `P.restoration` | pass | `run-as` `kill -9`: new process, service restored, one buffered event, new session `067fc5f1` after choosing Connect, about 70 s. |
| `P.bluetooth-off-in-pull` | pass | Bluetooth off during repeated pulls: the pull ended as interrupted. The app said sharing was turned on but not running; after "Start again" the buffered events were kept. New session `bcf3aa41`. |
| `P.bluetooth-off-in-push` | pass | A push was held with `DROP_NEXT` and Bluetooth turned off 2 s later: the local notification was made and the held code was delivered after recovery. New session `cc3bbe6e`. A first attempt did not count, because the push arrived before the radio went off. |
| `P.stop-during-start` | pass | Sharing turned off before the start had finished: two 30 s searches of the Mac found no phone, and one with sharing on found it. The Bluetooth service dump listed an entry under "Ongoing advertising" without a stop time; it was first read as a failure, which the searches disproved. |
| `P.ninth-client` | pass | With all 8 slots taken by the debug fixture the Mac was refused. After the release, choosing Connect opened session `f1750546`. The phone's card still said a device had been refused. |
| `P.notifications-blocked` | pass | With the app's notifications off, a bank notification stayed shown and no local code notification was made. |
| `P.local-otp-with-sharing-failed` | pass | With sharing failed (permission revoked) the local code notification was made. Recovery opened session `9b5a18c2`. |
| `P.revoked-peer` | pass | The computer was revoked on the phone and then connected: its connection reached the phone's GATT server with sharing running, was dropped after 1.4 s and got no session. |
| `P.key-loss` | pass, with a limit | `identity key dropped`. A new session was refused; the app said paired devices can't be read and offered "Remove all pairings"; no identity or pairing appeared by itself. After the removal and a new pairing: new phone identity, session `a5530176`, buffered codes delivered. **Limit:** the session that was open when the key was deleted delivered one more code and ended only when it was closed. |
| `P.damaged-trust-store` | pass | App force-stopped, trust database overwritten, `-wal` and `-shm` deleted. The app said paired devices can't be read; after "Start again" no session opened and no connection reached the phone. After the removal and a new pairing: new session `c5c89d4d`, the code posted meanwhile delivered. |

`P.reboot` was not run, by the owner's decision.

Not shown: what a phone other than the NE2215 does in these cases.
