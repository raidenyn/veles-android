## Context

The approach, the probe evidence and the constraints are in `brainstorm.md`. This document fixes the contracts between the parts: layout, processes, step protocol, trace, verdict, reliability, adoption rule and evidence.

## Goals / Non-Goals

**Goals:**
- Evidence for every acceptance criterion of RFC section OTP-27, reproducible from a clean checkout.
- A judge that fails when something is missing, and that wants confirmation from the phone, not only from the client.
- A recommendation that follows from a rule written before the recorded run.

**Non-Goals:**
- Watch firmware, a NimBLE port, real radio, real OTP data, or a change to the app's debug hooks.
- Filling Gate B rows, a CI job, or support for hosts without KVM (macOS, Windows, arm64).
- The connector, the Native Messaging host and Chrome: they have no part in a watch's path.

## Decisions

### Layout

```text
spikes/otp-27/
  README.md             how to reproduce; what is real and what is emulated
  harness.py            command line: setup, build, run, reliability, all, check
  pins.json             URLs, SHA-256 and revisions; base image digest; Bumble version
  otp27/                paths, pins, normalise, trace, reliability, evidence (pure);
                        tools, emulator, phone, watch, scenario (effects behind injected functions)
  container/Dockerfile  emulator libraries and the Bumble environment
  link/                 link.py (Bumble central), fragments.py (pure), requirements.in and .txt (hashes)
  client/               run.mjs, watch.ts, link.ts, tsconfig.json
  tests/                stdlib unittest
  evidence/             run.log, link.log, phone.log, reliability.log, summary.json
```

### Processes

| Process | Where | Role |
|---|---|---|
| `harness.py` | host | runs the steps, drives the phone over `adb`, writes and judges the trace |
| emulator with `netsimd` and its own `adb` server | container `veles-otp27-<pid>` | the phone and the virtual controller |
| `link.py` | the same container, by `docker exec -i` | the watch's radio side: scan, connect, MTU, discovery, subscription, fragmentation |
| `run.mjs` with `watch.ts` | host, Node | the watch's protocol side; starts `link.py` |

The container runs as the calling user with `--network none`, `--device /dev/kvm` and the group id of `/dev/kvm`. The SDK is mounted read-only, one run folder read-write. `HOME`, `TMPDIR` and `XDG_RUNTIME_DIR` point into the run folder, where `netsimd` writes `netsim.ini`. `adb` runs only by `docker exec`, so the host's `adb` server, which may belong to other devices, is never used. The emulator starts with `-no-window -no-audio -no-boot-anim -no-snapshot -no-metrics -gpu swiftshader_indirect` on a freshly written AVD (API 36, 720×1280, density 320, 4 cores, 3 GiB). A `finally` stops the container.

`run.mjs` loads `watch.ts` with the Vite of `web-extension/node_modules` (`ssrLoadModule`, `configFile: false`, cache folder in the harness cache), because the client's sources use extensionless imports and a `?url` asset. It adds no dependency. `watch.ts` imports `ClientMachine`, `ActivationEngine`, `PairingExecution` and `ProofRegistry` from `web-extension/src`, and `MemoryTrust`, `deriveIdentity`, `newClientEngine`, `openSession`, `parseEvent` and `parsePullEvents` from `web-extension/test/gate-b`. `link.ts` gives the link the `LoopbackProcess` shape that `openSession` needs (`send(0, frame)` and `next(match)`).

The client's identity is derived from a random seed for each process. Nonces are random.

### Link protocol (`watch.ts` ↔ `link.py`)

JSON lines. Requests: `{"op":"connect","mtu":n}`, `{"op":"send","hex":…}`, `{"op":"disconnect"}`. Events: `ready`, `found`, `connected` (`mtu`), `record` (`hex`, `fragments`), `sent` (`bytes`, `fragments`), `disconnected` (`reason`), `error` (`text`).

Fragments follow OTP2-GAT-010: a 4-byte header, `min(MTU − 3, 512) − 4` payload bytes, exact non-final size, transaction ids 1 to 255. The receiver rejects a wrong index, a changed transaction id, non-zero reserved bytes, a non-final fragment of another size and a wrong total length. It handles one transaction at a time, which is all the phone sends. On end of input, on `SIGTERM` and on an error it disconnects before it exits.

### Step protocol (`harness.py` ↔ `run.mjs`)

One JSON line in, one out. A reply is `{"ok":true,…}` or `{"ok":false,"error":"…"}`. The error is a fixed text or an exception's message, never a value received.

| Request | Reply fields |
|---|---|
| `{"do":"hello"}` | `installation_id` (used for the revoke, never recorded) |
| `{"do":"connect","mtu":n}` | `found_ms`, `mtu` |
| `{"do":"enroll","code":"…"}` | `state`, `failed`, `peers`, `ended_by` (`null` when it failed), `fingerprint` (compared, never recorded) |
| `{"do":"session"}` | `class`, `prefix_changed` (against the previous session; `null` for the first) |
| `{"do":"pull"}` | `count`, `events` (ids), `bytes`, `fragments` |
| `{"do":"push"}` | `event` (id), `lifetime` |
| `{"do":"ack"}` | none |
| `{"do":"rejected"}` | `frame_type`, `protected_records`, `closed` |
| `{"do":"disconnect"}` | none |

The code reaches Node only through standard input. Every record after the handshake goes through the engine in arrival order; `phone_policy_state` is consumed on the way to the awaited record. The first `session` uses the `ActivationEngine` handler, as the Gate B journey does. The second accepts `PULL_EVENTS`, `PUSH_EVENT` and `PHONE_POLICY_STATE`.

After a successful enrollment the client waits up to 5 s for the phone's disconnection and then disconnects itself; `enrolled` records which side ended the link. After a failed one it does not wait: the harness sends `disconnect`.

### Phone control

| Action | How |
|---|---|
| fresh state | `pm clear`, `pm grant` of `POST_NOTIFICATIONS`, `BLUETOOTH_CONNECT` and `BLUETOOTH_ADVERTISE`, launch, tap `Desktop Sharing`, tap `Share with paired devices`, wait for `On. Paired devices nearby can connect.` |
| open the window | broadcast `me.nagaev.veles.debugpairing.START`; result `pairing window open` |
| read the code | text `Pairing code: NNNNNN` in a `uiautomator` dump of `PairingDebugScreen` |
| peer state | text `Watch · <STATE> · …` on that screen; the client's label is `Watch`. Absent only when `No trusted peers` is shown; with neither text the read fails |
| fingerprint | text `Pairing fingerprint: …` on that screen |
| seed, schedule | broadcasts `GATE_B_SEED` and `GATE_B_SCHEDULE_PUSH --es delay 1` |
| confirmations | `VelesProbe` log lines `seeded`, `pull count=5`, `fired` and `ack event=<id>` |
| revoke | broadcast `REVOKE_PEER --es id <installation id>`, then the log line `revoked peer=` |

Elements are found by text, scrolling when absent, with a fixed number of attempts. Polling uses an injected `pause` function, so tests do not sleep.

### Trace

`run.log` holds one JSON line per step: `step`, `ms` since the start of the run, and the fields below. A field that is not in the table makes the writer fail, so an id, a code or a key cannot slip in.

| # | `step` | Fields | Passes when |
|---|---|---|---|
| 1 | `booted` | `api`, `seconds` | `api` is 36 |
| 2 | `sharing` | | |
| 3 | `connected` | `mtu`, `found_ms` | `mtu` ≥ 185 |
| 4 | `wrong-code` | `failed`, `client_peers`, `phone_peer` | `true`, 0, `false` |
| 5 | `enrolled` | `client`, `phone`, `same_fingerprint`, `ended_by` | `active`, `ACTIVE`, `true`, `phone` or `client` |
| 6 | `session` | `class`, `mtu`, `prefix_changed` | `FULL`, 517, `null` |
| 7 | `session` | the same | `FULL`, 185, `true` |
| 8 | `pulled` | `count`, `same_events`, `bytes`, `fragments` | 5, `true`, `fragments` ≥ 2 |
| 9 | `pushed` | `same_event`, `lifetime` | `true`, 1 to 600 |
| 10 | `acked` | `phone_logged` | `true` |
| 11 | `revoked` | `phone_logged` | `true` |
| 12 | `rejected` | `frame_type`, `protected_records`, `closed` | 15, 0, `true` |
| 13 | `done` | | |

`same_events` compares the pulled ids with the phone's `seeded` line, `same_event` the pushed id with a new `ack event=` line. That line appears only after the acknowledgement, so `pushed` and `acked` are both written then. The session is closed before the revoke.

`judge_run(text)` is pure. A run passes only when the 13 steps appear in this order, once each, each with exactly its fields and a passing value, and `ms` never falls. A failed step writes `{"step":"failed","at":<step>,"error":<text>}` and ends the run.

### Reliability

`reliability --boots 3 --runs 5` boots from scratch each time, one after the other. Each run begins with the fresh state and executes steps 2 to 13. `reliability.log` holds `{"boot":b,"seconds":s,"ok":…}` and `{"boot":b,"run":r,"passed":…,"seconds":s,"failed_step":…}`. Nothing is retried. A boot that fails counts all its runs as failed at `booted`. A failed run is torn down (client process ended, link disconnected), and the next one goes on. `seconds` includes the reset.

A single run stays far below the pairing limits (two attempts), and cleared data restarts the process that counts them.

### Adoption rule

- **ADOPT** when the judged run passes and all of at least 15 measured runs over at least 3 boots pass.
- **ADOPT WITH LIMITS** when the judged run passes and at least 13 of every 15 measured runs do. The report must then explain each failure.
- **DO NOT ADOPT** otherwise.

"Adopt" means use for watch development and for automated regression checks of the synthetic transport. It never closes a gate.

The report classifies each journey name of `docs/gate-b/matrix.json` (the part of a row id after the second dot) and each bullet of the RFC's Gate C list as **yes**, **in part** or **physical**. **yes** needs an observation in this harness, or in the same code path of it; **in part** names what is left; everything else is **physical**. A unit test compares the journey names with the report's table.

### Tools and pins

| Item | Pin |
|---|---|
| Emulator 37.3.10 | `https://dl.google.com/android/repository/emulator-linux_x64-16970787.zip`, SHA-256 `a4405349d8a9c52136ab7861e5331dc40e85574bd91cb8889a298a2ff4c52e26` |
| Platform tools 37.0.4 | `https://dl.google.com/android/repository/platform-tools_r37.0.4-linux.zip`, SHA-256 `dc3b78d8707b2163a510bc6a4715315e7735df71282d5112544fceeb96ad9ec8` |
| System image, API 36, `google_apis`, x86_64, revision 7 | `https://dl.google.com/android/repository/sys-img/google_apis/x86_64-36_r07.zip`, SHA-256 `b1bb0769d0bed7698e61f203d7dc9bf6e7c37cd01a39d0d8788a11186bc78160` |
| Container base | `ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09` |
| Bumble | 0.0.236 with the `android` extra, all packages by hash for Python 3.12 on x86_64 |

The cache is `$VELES_OTP27_CACHE`, else `~/.cache/veles-otp27`; it needs about 12 GB. `setup --accept-android-sdk-license` stores the acceptance there; without it `setup` exits 2 before any download. A download goes to a `.part` file that is renamed only after its digest matched. `build` runs `./gradlew assembleDebug` in `android/`, `./gradlew rustWasm` and `npm ci` in `web-extension/`. Exit codes: 0 pass, 1 a failed check, 2 a missing tool or a usage error.

### Evidence

`all --record` runs the judged run and the reliability measurement, and writes `evidence/`:

- `run.log` and `reliability.log` as above;
- `link.log`: the link events with direction, length and fragment count in place of the record bytes;
- `phone.log`: the `VelesProbe` lines of the judged run, with the values after `markers=` replaced by their count and the id prefix after `peer=` replaced by `<peer>`;
- `summary.json`: verdict, reliability figures, recommendation, SHA-256 of each log, host facts (CPU model, cores, memory, kernel), tool versions, and the commit and SHA-256 of the APK. `dirty` says whether `android`, `rust`, `protocol`, `web-extension` or `spikes/otp-27` without `evidence/` differ from the commit.

All text goes through `scrub` (repository, cache and home paths, user and host name). `record` refuses to write when a log contains the run's code, installation id or fingerprint. `check` computes the summary again from the logs, takes the recorded facts as they are, and reports every difference.

## Risks / Trade-offs

- [The watch client is TypeScript, not firmware] → the report says that the harness proves the phone side and the protocol, not the watch's BLE stack or crypto on the chip. The step protocol lets another client take its place.
- [rootcanal has no loss, interference or range, and timing is the host's] → every radio, timing, power and vendor-stack criterion is classified physical.
- [The app's UI texts change and the driver no longer finds an element] → texts are constants in one module, and a failure names the missing text.
- [Google removes an archive] → setup fails with the URL; the pins name the revision, so another can be chosen on purpose.
- [The harness rots, since CI does not run it] → it is a research artifact; `check` and the unit tests need no tools. The report lists what a CI job would need (KVM, 12 GB, the licence).
- [Imports from `web-extension/test/gate-b` break when it changes] → the client is type-checked with the extension's `tsc` in the final checks of this change, and a later break shows at the next run.
