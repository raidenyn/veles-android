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
