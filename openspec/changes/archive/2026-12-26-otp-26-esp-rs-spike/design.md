## Context

The approach, the probe evidence and the constraints are in `brainstorm.md`. This document fixes the contracts between the parts: the folder layout, the result lines, the verdict rules, the timing model and the go/no-go rule.

## Goals / Non-Goals

**Goals:**
- Evidence for every acceptance criterion of RFC section OTP-26, reproducible from a clean checkout.
- One judge for both SPAKE2 targets, which fails when something is missing rather than only when something is wrong.
- A recommendation that follows from a rule written before the recorded run.

**Non-Goals:**
- Firmware, UI, trust storage, real OTP data, real hardware or radio.
- SPAKE2 or record traffic over the virtual link: that is OTP-27.
- A CI job, a release, or support for macOS or Windows hosts.

## Decisions

### Layout

```text
spikes/otp-26/
  README.md            how to reproduce; what is real and what is emulated
  harness.py           command line: setup, linux, ble, firmware, qemu, all, check
  otp26/               pins.py, lines.py, verdict.py, timing.py, legs.py, tools.py
  tests/               unit tests of the pure modules (stdlib unittest)
  pins.json            every version, URL, commit and SHA-256
  container/Dockerfile base image by digest; QEMU libraries and linux-target tools
  core/                Rust library: vectors, measurements, result lines
  linux/               ESP-IDF linux application; shim/ is the Rust static library
  firmware/            esp-idf-svc + esp32-nimble application, Cargo.lock
  ble/                 roundtrip.py and hash-locked requirements.txt
  evidence/            recorded logs and summary.json
```

The Rust crates use edition 2021 and are their own workspaces. `core` depends on `../../../rust/veles-crypto` with `conformance` and embeds `protocol/v1/fixtures/crypto.json` with `include_str!`. It uses only the public `veles_crypto::api::pairing_command`.

### Result lines

Every machine-readable line is `@@otp26 ` followed by one JSON object. Everything else on the console is log output.

| `event` | Other fields | Emitted by |
|---|---|---|
| `boot` | `target` (`linux` or `esp32s3`), `idf` | first line of the application |
| `vector` | `id`, `result` (`pass` or `fail`) | once per vector |
| `timing` | `op` (`start`, `exchange`, `confirm`, `finish`, `login`), `sample`, `ns` | client role B only |
| `memory` | `peak_heap`, `peak_heap_absolute`, `stack_peak`, `free_heap_min` | after the timing samples |
| `ble-linked` | `crate` | firmware only, before `done` |
| `build` | `variant` (`plain` or `qemu`), `exit` | the driver, in `firmware-build.log` only |
| `done` | `passed`, `failed` | last line of the judged part |
| `radio-attempt`, `radio-up` | none | firmware only, after `done` |

Lines carry ids and results, never keys, scalars, codes or confirmations.

### Vectors

- **Positive**: every fixture of kind `rfc9382_anchor` or `spake2_pairing` that has `expected.outputs` (four today). Both parties run with the fixture scalars through opcode 127. Points, `c_a`, `c_b` and `Ke` must equal the fixture, and a second `finish` must fail.
- **Negative**: every `spake2_pairing` fixture with `expected.rejected` (nine today), run from the client's side with the positive base's scalars. The `deviation.type` selects the case; an unknown type is reported as `fail`.

| `deviation.type` | What the harness does | Must fail at |
|---|---|---|
| `wrong_code` | client uses `value` as its code (opcode 128) | client `confirm` |
| `context_mismatch` | client's context carries `value` as pairing id, same `w` (opcode 127) | client `confirm` |
| `swap_roles` | the client receives the point of a peer that blinds with N (opcode 127, role B, scalar `x`), then the base fixture's `c_a` | client `confirm` |
| `role_mismatch` | the client runs as role A against a role A server | client `confirm` |
| `off_curve_point`, `zero_point`, `identity_point`, `compressed_point` | client receives `value` | client `exchange` |
| `shared_secret_identity` | client receives `value2`, the point for role B | client `exchange` |

`swap_roles` needs the committed `c_a` because a role B peer has no confirmation of its own to send. Its control: the same `c_a` is accepted when the client receives the unswapped `p_a`. In every other `confirm` case the peer's real confirmation is used.

After every negative case the client's handle must be dead: a following `finish` fails.

The driver derives the expected id set from `crypto.json` itself. A vector that the application skips is therefore a failure.

### Verdict

`verdict.py` is pure: log text in, verdict out. A SPAKE2 run passes only when all of these hold:

1. exactly one `boot` with the expected target, and exactly one `done` after it;
2. the set of `vector` ids equals the expected set, each once, each `pass`;
3. the counts in `done` equal the counted lines;
4. every `timing` operation has at least five samples, and there is one `memory` line;
5. for the firmware, `ble-linked` came before `done`;
6. no panic text before `done`.

A malformed result line fails the run. What follows `done` never changes the verdict: `radio-attempt` is recorded as `radio-up`, `panic: <reason>` or `no result`.

The BLE leg writes one JSON trace line per step. It passes only when the steps `advertising`, `found`, `connected`, `mtu`, `discovered`, `subscribed`, `notified`, `written` and `disconnected` appear in that order, the MTU is at least 185, and the notified and written bytes equal what the other side sent.

Exit codes follow the repository: 0 pass, 1 a failed check, 2 a missing tool or a usage error.

### Tools

`setup` downloads into `$VELES_OTP26_CACHE`, else `~/.cache/veles-otp26`. It checks the SHA-256 of the QEMU archive, the ESP-IDF commit, the exact esp `rustc` version, the `rustc` 1.98.0 toolchain, `ldproxy`, `espflash` and the base image digest, and installs Bumble with `--require-hashes`. It installs no host tool: a missing or different one exits 2 with the command that installs it.

The Xtensa build runs on the host with `cargo build --release --locked`. QEMU and the `linux` target run in the container, as the calling user, with the cache mounted read-write and the repository read-only.

### The QEMU variant

The Cargo feature `qemu` adds the link argument `--wrap=adc_calc_hw_calibration_code` and a stand-in that returns 0. The reason is in `brainstorm.md`. Both variants are built:

- the image **without** the feature is the one that proves compile and link of the configuration as it would ship. It is booted once, and what happens is recorded, not judged;
- the image **with** the feature gives the judged run.

The firmware contains a real central routine (scan for the Veles service, connect, preferred MTU, discover, subscribe, write without response). It is reachable only after the controller starts, so it is compiled and linked but never claimed as executed.

### Timing and memory

QEMU runs with `-icount shift=0,align=off,sleep=off`, so one instruction advances virtual time by 1 ns and `ns` is the instruction count. Then

```text
estimate = instructions × 1.5 / 240 MHz        band = estimate × (0.5 … 1.5)
```

1.5 cycles per instruction is an assumption and the band is the RFC's ±50 %. `CCOUNT` is not used: QEMU runs it at 40 MHz. The host wall time of the same run without `-icount` is recorded and labelled as not a hardware figure.

The timed client uses opcode 1, the production start: it includes the code transform and the random scalar. The server side uses opcode 1 as well. Since the client's point is random, one sample runs in this order:

1. server `start`, then the baseline of held bytes is read;
2. client `start` (timed);
3. server `exchange` with the client's point: not timed, and peak tracking is paused;
4. client `exchange`, `confirm` and `finish` (each timed);
5. both handles are closed. `login` is the sum of the four client calls.

`peak_heap` is the **increase** during one client login: the highest number of bytes held by Rust allocations during its four calls, minus the baseline. The server's 33-byte answer is part of the increase. It comes from a counting global allocator in `core`. `peak_heap_absolute` is the same peak without the subtraction. It contains the parsed fixtures, which a product would not hold, so it is recorded and not judged.

The timed logins and the memory reading run in a thread of their own with a 32 KiB stack. `stack_peak` is that stack size minus the thread's FreeRTOS high-water mark, so neither the vectors nor the JSON parser are in it. The server's `exchange` runs on the same thread and is included; it does the same work as the client's. `free_heap_min` is ESP-IDF's own minimum over the whole run, as a cross-check. On the `linux` target `stack_peak` and `free_heap_min` are `null`.

### Go/no-go rule

The recommendation is **GO** when all of these hold, else **NO-GO**:

1. the SPAKE2 verdict passes on Xtensa;
2. the firmware without the `qemu` feature compiles and links, and the `qemu` variant boots to `done`;
3. the BLE verdict passes;
4. the upper end of the timing band for `login` is at most 2 seconds;
5. `peak_heap` is at most 32 KiB and `stack_peak` at most 16 KiB;
6. no gap found in the crates or the board survey lacks a workaround that is written down.

`check` computes 1 to 5 from the committed logs; rule 2 reads the `build` lines of `firmware-build.log`. Point 6 is a judgement in the report. A GO lists its conditions: every item that only hardware can settle. The limits in 4 and 5 are budgets: two seconds is a tolerable wait in a pairing window of five minutes, and the memory limits leave most of the chip's 512 KiB of internal RAM to BLE and the UI.

### Evidence

`--record` writes each leg's log and `summary.json` to `evidence/`. Repository, cache and home paths are replaced by `<repo>`, `<cache>` and `<home>`; the host specification holds CPU model, core count, memory, kernel and tool versions, and no host or user name. `check` judges the committed logs again and fails when `summary.json` differs, so it needs none of the tools.

### Path ownership

`spikes/` joins the paths of the `complexity` node only. Listing it as `unowned` would fail `test_every_measured_file_selects_complexity`, and excluding it from measurement would exempt new code from the limit.

## Risks / Trade-offs

- [Instruction count is not time: flash cache misses and memory latency are not emulated] → the band, the stated assumption, and a condition in the recommendation to measure on hardware.
- [The `qemu` variant is not the shipping image] → one wrapped symbol, both variants built, and the hang of the plain image kept as evidence.
- [Upstream releases break the build, as `libc` 0.2.192 did] → committed lockfiles with `--locked`, and the pins and their reasons in the report.
- [apt packages in the container are not pinned] → they only host the emulator; their versions are recorded with the evidence.
- [The harness rots, since CI does not run it] → it is a research artifact; `check` and the unit tests need no toolchain.
