# Evidence

Emulator: API 33 `google_apis` x86_64 image, revision 17, in a container of its own, wiped before the first run.

## The setup turns sharing off (task 1.1)

A temporary test ran what the setup did when "Start again" appeared between its two reads: after `forceStopEndsSharingUntilItIsStartedAgain`, with the switch on, it tapped the switch because "Turn on sharing first" showed.

```text
PROBE: tapped=true
java.lang.AssertionError: Not within 60000 ms: sharing runs
PROBE: stored: <map> <boolean name="enabled" value="false" /> </map>
```

## `turnOn` leaves a switch that is on (task 1.2)

The same probe with `Screen.turnOn`, after the force-stop test again:

```text
PROBE: turnOn on a switch that is on=false stored: <map> <boolean name="enabled" value="true" /> </map>
PROBE: start again tapped=true
(sharing ran, then one tap on the switch turned it off, and the screen was opened again)
PROBE: turnOn on a switch that is off=true
PROBE: stored: <map> <boolean name="enabled" value="true" /> </map>
OK (1 test)
```

The probe is removed.

## Android drops the restart (task 2.1)

The crash test beside `probes/hold-restart.sh`, with only the failure record added. The script printed `held after 17 waits`. The lines below are an excerpt.

```text
java.lang.AssertionError: Not within 60000 ms: sharing runs in a new process
I am_schedule_service_restart: [0,me.nagaev.veles.debug/me.nagaev.veles.sharing.SharingService,0]
I am_stop_idle_service: [10174,me.nagaev.veles.debug/me.nagaev.veles.sharing.SharingService]
I am_proc_start: [0,13454,10174,me.nagaev.veles.debug,service,{me.nagaev.veles.debug/me.nagaev.veles.otp.NotificationListener}]
I am_proc_bound: [0,13454,me.nagaev.veles.debug]
```

## The crash test with the states fixed (task 2.2)

Three runs, each beside a new `probes/hold-restart.sh`: `held after 16 waits` and `OK (1 test)` each time (5.2 s, 5.3 s, 5.5 s). detekt, spotless and the complexity check pass.

## Deliberate break (task 3.1)

With the last `return START_STICKY` of `SharingService.onStartCommand` changed to `START_NOT_STICKY`, the crash test failed: `Not within 60000 ms: sharing runs in a new process`. The break is reverted; `git diff -- android/app` printed nothing, and the app was rebuilt and installed.

## Cold boots and what the tests leave (task 3.2)

Three emulators of their own, each with wiped data, booted at the same time (not one after another, as the task words it) and ran the whole module at once: `OK (4 tests)` on each (35 s, 37 s, 38 s).

After that, on those emulators:

- Exemption: `cmd deviceidle tempwhitelist`, read in the same script as soon as the crash test ended (the test takes about 5 s of the 120 s), named no uid. Control, set by hand: the same read named the app's uid (`UID=10174: +1m59s936ms - shell`).
- `settings get global hide_error_dialogs`: `null`.
- Memory level: on one emulator, without any `set` or `reset` after the tests, `am kill-all` moved Android's own level: 3 of 20 reads were `MODERATE`, so no level was left fixed. Control with `memory-factor set NORMAL`: 20 of 20 reads `NORMAL`. On another emulator Android's own level did not leave `NORMAL` in 20 reads, so nothing is claimed from it.

## Follow-up issue (task 3.4)

[#278](https://github.com/raidenyn/veles-android/issues/278) "Sharing can stay off after a crash on Android 13": on the board as Backlog, blocked by #274.
