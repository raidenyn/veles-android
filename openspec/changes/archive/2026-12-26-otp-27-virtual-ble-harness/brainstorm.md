## Design Summary

OTP-27 is a feasibility spike. It answers one question: can the protected synthetic transport be exercised end to end without Bluetooth hardware, so that watch development and CI need not wait for a device?

The result is a disposable harness in `spikes/otp-27/`, its recorded evidence, and a report with an adoption recommendation in `docs/otp-27-virtual-ble-harness.md`. No product code changes.

The unmodified Veles debug app runs in the Android emulator inside a container. The emulator's Bluetooth controller is netsim (rootcanal). A scripted Bumble central attaches to the same netsim and plays the watch's radio side. A Node script plays the watch's protocol side with the client-agnostic scripted client of the Gate B journeys. A Python driver runs the steps, judges the trace and records the evidence.

## Outcome

Outcome: ready
Authority: the accepted RFC `docs/rfcs/2026-08-21-otp-external-devices.md`, section `### OTP-27`, named by the issue; `openspec/decision-policy.md` trusts it as owner approval for the scope it settles.
Assumptions (all tested on 2026-12-26 with a throwaway probe outside the repository, removed afterwards):
- The emulator runs headless in a container on this host. Yes: emulator 37.3.10 with the Android 16 (API 36) `google_apis` x86_64 image boots in 36 to 37 s with KVM. The host user need not be in the `kvm` group: the container gets the device's group id.
- No network is needed at run time. Yes: a whole run passed with `--network none` and the SDK mounted read-only.
- The emulator's Bluetooth is a virtual controller a Bumble host can join. Yes: the emulator starts `netsimd`, and Bumble 0.0.236 with its `android` extra attaches through `android-netsim`. It finds the port in `netsim.ini` below `XDG_RUNTIME_DIR`.
- The Veles sharing service advertises and serves GATT there. Yes: the frozen service UUID is found in 0.1 s, the MTU is 517 or the requested 185, and discovery and subscription pass.
- Enrollment, reconnect, pull, push and ack pass. Yes: `active` on both sides, two FULL sessions, five pulled records, one push, and the phone's `ack event=` log line for that push.
- Fragmentation is exercised. Only at a small MTU: at 185 the pull answer (445 bytes) arrives in 3 fragments. At 517 every record fits one.
- The negative cases work. Yes: a wrong code fails on the client and stores no peer; after a revoke the phone answers the hello with `preauth_reject` (0x0f).
- Runs repeat. Yes: 5 of 5 fresh-state runs passed after the driver was correct, each about 6 s plus 13 s of app reset.
- The debug build needs no change. Yes: the existing debug broadcasts open the window, seed, schedule and revoke, and the code is read from the debug screen's accessibility tree.
Findings that shape the driver:
- The phone allows 5 pairing attempts in 300 s and 5 fresh points in 60 s, counted in its process. Each run therefore starts from cleared app data.
- After enrollment the phone cancels its GATT connection, but the virtual link stays up, because system services of the image hold it. The client must disconnect by itself, as the production client does after its hold.
- The phone sends an unprompted `phone_policy_state` record when a session opens. The client must open every record in order; skipping one breaks the sequence and ends the session.
- A central that dies without disconnecting leaves the link up until the supervision timeout, and the next connection from the same address then failed (once, in the probe). The link process always disconnects, and each process uses a new random address.
- Taps at fixed coordinates hit another app once. The driver finds UI elements by text.
Constraints:
- No real radio, phone or watch, no OTP data, no production code (RFC OTP-27, Exclusions).
- The report separates real from emulated layers and names the Gate B and C criteria that can and cannot adopt the harness (RFC OTP-27, Acceptance criteria).
- The harness never fills a row of `docs/gate-b/matrix.json`: its rows are physical (`docs/otp-12-gate-b-runbook.md`).
- Pairing codes, installation ids, public keys and fingerprints are never recorded (`docs/otp-12-gate-b-runbook.md`).
- Every new function scores at most 15; `spikes/` is measured (`.agents/rules/repo-cognitive-complexity.md`, `docs/ci.md`).
- Unit tests neither sleep nor read the wall clock (`.agents/rules/repo-no-time-based-tests.md`).
- Harness files name no issue number or board (`.agents/rules/repo-project-board.md`).
- Signing keys are never created or replaced (`.agents/rules/repo-signing-keys.md`): the harness installs the ordinary debug APK in its own emulator only.
- A new capability needs a documentation-site page (`docs/AGENTS.md`), written in the archive commit.
- Behaviour changes need a device run (`.agents/hooked-rules/repo-real-device-testing.md`): no product behaviour changes, so the exemption applies; the harness run is itself the emulator evidence.

## Approach and alternatives

- **Controller: the emulator's own netsim, not Bumble as controller.** The RFC allows both. netsim starts with the emulator, needs no flag, and Android supports it. Replacing it with a Bumble controller needs `-packet-streamer-endpoint` and a controller complete enough for Android's stack.
- **Watch radio side: Bumble, not a NimBLE Linux port.** OTP-26 chose and pinned Bumble; it built no NimBLE port.
- **Watch protocol side: the Gate B scripted client, not a new Python client.** `web-extension/test/gate-b/` holds the client-agnostic client that OTP-12 built so that this harness could reuse it. A second implementation would cost more and prove the app no better. The cost is a wider toolchain (Node and the WASM package), and that this is not watch firmware; the report says so.
- **Emulator in a container on the development host, not the home PC's emulator.** It is reproducible on a second machine, isolated, and shares nothing with other work.

## Key Decisions

- Location `spikes/otp-27/`, beside OTP-26, with the same shape: `harness.py`, pure modules with `unittest`, `pins.json`, `evidence/`, an offline `check`. It imports nothing from `spikes/otp-26/`; each spike stays disposable.
- "Fixture code": the phone generates the code, so the driver reads it from the debug screen and types it into the client. Injecting a fixed code would need a product change.
- One judged run uses MTU 517 for the first session and MTU 185 for the second, so that fragmentation is covered.
- Archives are downloaded by URL with a pinned SHA-256, not with `sdkmanager`, which installs only the newest revision.
- The Android SDK licence is the user's to accept: `setup` needs `--accept-android-sdk-license` once.
- The recommendation follows a rule written before the evidence (see `design.md`).
- No CI job runs the harness. The report says what a CI job would need.

## Work decisions

Design: detailed — the trace steps, the verdict rules and the adoption rule are contracts that two implementers could otherwise settle in incompatible ways.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — the link, the client and the driver meet in one step protocol and can only be verified together.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the probe ran the whole chain, so no open decision could invalidate the work.
- Reversible: holds — it adds a disposable folder and a report; nothing is removed, renamed or migrated.
- No staged review required: holds — the RFC names the emulator, the virtual controller and Bumble, so no Ask or Stop row applies to the planned work.
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: `batch`, by the criteria.
- Re-check: holds
- Reviewer: claude-opus-5-6 (medium effort) for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Batched review: 1 rounds, clean
- Low findings of that round, all fixed: source of `ended_by`, evidence for an absent peer row, redaction of the logged peer prefix, `typeRoots` of the type check, Vite's WebSocket port, the scope of the fragment fixtures, the scope of `dirty`, the reason given for `fixture-retention-expiry`.
- Research dependencies used only under `spikes/otp-27/`, all covered by the RFC section: the Android emulator with a system image, and Bumble with its `android` extra (gRPC and protobuf). They enter no product manifest.
- The watch's protocol side reuses `web-extension/test/gate-b/` instead of a new client.
- The pairing code is the one the phone generates, not an injected constant.
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 (medium effort) for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply whole-branch review: 2 rounds, clean. Round 1: 1 high (a closed terminal left the container running), fixed and re-reviewed.
- Ruling: `XDG_RUNTIME_DIR` and `TMPDIR` are one folder, because netsim writes `netsim.ini` to `TMPDIR` and Bumble reads `XDG_RUNTIME_DIR`.
- Ruling: `pushed` and `acked` are judged from the one new acknowledgement line, so a missing acknowledgement fails at `pushed`.
- Ruling: the README and the report test were added after the evidence recording without a new one; they are not harness sources.
- Deferred low findings: a lost link also passes `wrong-code`; `rejected` stops reading at the rejection frame; `reliability --runs 0` or `--boots 0` exits 0; a stalled or cut download has no timeout or clear reason; a failed container removal is silent; two `setup` runs on one cache can corrupt it; the Gate C rows for fuzzing and sensitive values read `physical` although they need no device; `summary.json` does not record that the run started from an empty cache; a SIGTERM followed by a SIGHUP can still cut the cleanup short.
- Head review: round 1 found 1 high (a newer base commit made the link-ownership finding stale); fixed by merging the base, recording again and rewriting the finding. Round 2 clean.

## Open Questions

None that block implementation. Radio behaviour, real timing, OEM Bluetooth stacks and the watch's own BLE stack remain for hardware.
