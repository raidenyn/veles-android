## Context

`brainstorm.md` has the two causes, their evidence and the constraints. `probes/prototype.patch` is the change as it ran; `probes/hold-restart.sh` forces the first cause beside the real test.

## Goals / Non-Goals

**Goals:**
- The crash test passes whatever memory the emulator has left and whenever Android computes priorities.
- The setup turns sharing on whatever the screen shows between two reads.
- The next failure of a wait can be explained from the test result of CI alone.

**Non-Goals:**
- Changes of product code, of the CI workflow or of the bound of 60 s.
- Making Veles share again when Android drops the restart: a follow-up issue.

## Decisions

The decisions are in `brainstorm.md`, "Approach and alternatives" and "Key Decisions". Their place in the code:

| Decision | Place |
| --- | --- |
| Memory level normal, before the force-stop of the setup | `Phone.fixMemoryLevel()` in `RestartConditions.kt`, called by `SharingPhoneTest.setUpTheApp` |
| Exemption for 120 s, just before `am crash` | `Phone.exemptFromIdleLimits()`, called by the crash test only |
| Put back | `Phone.putBackRestartConditions()`, called by `SharingPhoneTest.putBack` |
| Record in the failure message | `Phone.processRecord()`, used by `Phone.await` |
| Switch tapped only while off, state read again before the tap | `Screen.turnOn(text)`, called by `SharingPhoneTest.turnSharingOn` |

The setup first tries "Start again", then `turnOn`. When "Start again" appears between the two, the switch is on, `turnOn` does nothing, and the next round of the wait taps "Start again".

## Risks / Trade-offs

- [The crash test no longer shows that a non-exempt app comes back every time] → true, and it never could: Android 13 does not promise it. The test comment and the follow-up issue say so.
- [The exemption hides broken product code] → the break with `START_NOT_STICKY` is repeated and must fail.
- [An exempt app may also start a foreground service from the background] → the test does not show that an app without the exemption may do so after a restart. The comment in the test and `docs/android.md` say it; the follow-up issue covers what the app can do.
- [Another Android level names the commands differently] → CI pins API 33, and the commands are in one file.
- [A dead test leaves the memory level fixed] → the next test sets it again and puts it back; a restart of the emulator clears it. The exemption ends by itself.
