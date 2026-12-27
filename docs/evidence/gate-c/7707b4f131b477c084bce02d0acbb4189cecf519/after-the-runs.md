# Product code changed after the runs

The device runs used commit `7707b4f131b477c084bce02d0acbb4189cecf519`. The code review that followed changed the
Android app up to commit `99256f29d1a9ce3524dab79dc5866ccfb0dcde78`:

- `android/app/src/main/java/me/nagaev/veles/pairing/EnrollmentSession.kt`
- `android/app/src/main/java/me/nagaev/veles/pairing/PhonePairingMachine.kt`
- `android/app/src/main/java/me/nagaev/veles/sharing/SessionHost.kt`
- `android/app/src/main/java/me/nagaev/veles/sharing/SharingGattServer.kt`
- `android/app/src/main/java/me/nagaev/veles/sharing/SharingService.kt`
- `android/app/src/main/java/me/nagaev/veles/trust/PeerRevocationCoordinator.kt`

The changes are: the 1 second key erasure for explicit session endings, pairing cancel and a removal that is still
being answered; and Bluetooth stack errors at the server's start and close. They are proven by unit tests only, not on a
device. The extension, the Rust core and the Native Messaging host did not change. By the owner's decision of
2026-12-27 the rows are not run again.

A short check, not a Gate C row, ran the new build on the NE2215 (debug app, apk sha256
`cb797a618d37129b1d1b02bd6e627df1bf3ec68132a5815ba59e2ecce7f07110`): sharing turned on and off three times, and a
pairing window opened and cancelled. The service started and stopped each time and the log held no crash. No computer
took part, so no session, removal or revocation ran.
