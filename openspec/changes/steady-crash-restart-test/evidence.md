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

The crash test beside `probes/hold-restart.sh`, with only the failure record added. The script printed `held after 17 waits`.

```text
java.lang.AssertionError: Not within 60000 ms: sharing runs in a new process
I am_schedule_service_restart: [0,me.nagaev.veles.debug/me.nagaev.veles.sharing.SharingService,0]
I am_stop_idle_service: [10174,me.nagaev.veles.debug/me.nagaev.veles.sharing.SharingService]
I am_proc_start: [0,13454,10174,me.nagaev.veles.debug,service,{me.nagaev.veles.debug/me.nagaev.veles.otp.NotificationListener}]
I am_proc_bound: [0,13454,me.nagaev.veles.debug]
```

## The crash test with the states fixed (task 2.2)

Three runs, each beside a new `probes/hold-restart.sh`: `held after 16 waits` and `OK (1 test)` each time (5.2 s, 5.3 s, 5.5 s). detekt, spotless and the complexity check pass.
