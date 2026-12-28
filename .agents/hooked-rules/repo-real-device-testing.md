---
pointer: "Behaviour changes need automated tests; a change that touches the contract with real devices (Bluetooth, Android system behaviour, how Chrome starts the host, the message format) also needs a run on real devices, stated in the PR or report; delivered at planning, apply, verify and before `gh pr create`; read this file then if it was not."
skills:
  - "openspec-ff-change"
  - "openspec-propose"
  - "openspec-continue-change"
  - "openspec-apply-change"
  - "openspec-verify-change"
commands:
  - "\\bopenspec\\s+instructions\\s+(tasks|plan|finalize)\\b"
gates:
  - "\\bgh\\s+pr\\s+create\\b"
---

Every behaviour change is covered by automated tests, in the lowest layer that can show the fault: unit tests, Robolectric, the emulator, the fake Bluetooth backend, or Chromium with the simulated host.

**A run on real devices is needed only when a change touches the contract with them:**

- **Bluetooth**: advertising, scanning, connections and transfers on the phone, and the Windows and macOS backends of the native host.
- **Android system behaviour**: notification access, lock state, permissions, the companion association and the background service.
- **How Chrome starts the native host**: its registration, its start and end, and the installers.
- **The message format** between phone, host and extension, pairing and session setup included.
- **A device case without a full automated test**: when the change touches the behaviour that the case checks, that one case runs.

Then:

- Run only the affected cases, on each platform whose code changed; for shared code one computer is enough. Aim for 5 minutes or less.
- Run the full set of device cases before a release, or when a new version of an operating system or of Chrome must be checked, not for a single task.
- When a device shows something that no automated test expected, add it to the automated tests in the same change.
- When it is unclear whether a change touches the contract, it does.

What a run with real devices needs from the owner, and the answers that already stand, are in `docs/device-runs.md`: read it while planning, and ask for all missing items at once.

State in the PR note, or the completion report if there is no PR, what ran and on what, or that the change does not touch the contract. If a needed device is unavailable, say so and ask; never report the change as tested on it.
