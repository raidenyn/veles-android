# Device run, 2026-12-25

Commit `b32ab07` (the Rust code is that of `d802b92`).

| Part | Version |
|---|---|
| Emulator | `Pixel_10_Pro` AVD, Android 17, x86_64 |
| Phone | OnePlus 6T, Android 15, fixture package `me.nagaev.veles.otp23` |
| Computer | Windows 11 Pro 10.0.26300 |
| Browser | Chrome 159.0.8154.113 with the development extension and the native host of this commit; the host was built with the test extension's origin |

## JNI on the emulator

`VELES_RUN_EXPIRY=true bash rust/scripts/test-jni-conformance.sh <serial>`: exit 0, `OK (6 tests)`,
300 s, the expiry case included.

The emulator first held `me.nagaev.veles.debug` with another signer. On the owner's instruction it was
removed (by the thread of the sibling task, which shares the emulator).

## Phone and Chrome on Windows

| Scenario | Result |
|---|---|
| Pair with a wrong code | Pass: `Pairing did not work …`, nothing added on either side |
| Submit the digits, cancel at once, pair again | Pass: the first added nothing, the second started. The run does not show whether the cancel reached the close command (opcode 5); the unit, WASM and JNI tests cover it |
| Pair with the right code | Pass: the same fingerprint on both sides, the phone connected |
| Post notifications with new six-digit codes | Pass: the page showed each code |
| Remove the phone, pair again with a new code | Pass: paired and connected again, a new code arrived |

The app's log on the phone had no crash, exception, panic or `protocol_violation`. The page's diagnostics
had no error or violation line.

Afterwards the test pairing was removed on both sides, sharing was off, the phone's listener access,
sensitive-notification setting and stay-awake setting were as before, and the computer's run folder,
scheduled task and registry entry were removed.
