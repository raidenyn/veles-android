Planning: detailed

# OTP-26 Watch Feasibility Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show on emulators whether Approach A (pure Rust on ESP-IDF) can carry the watch client, with committed evidence and a GO or NO-GO.

**Architecture:** One Rust crate runs the committed SPAKE2 vectors and prints result lines. An ESP-IDF `linux` application and an ESP32-S3 firmware call it. A stdlib-only Python driver builds and runs both, runs the Bumble round trip, and judges logs with pure functions.

**Tech Stack:** Rust (esp toolchain and 1.98.0), ESP-IDF v5.5.7, esp-idf-svc, esp32-nimble, QEMU, Docker, Bumble, Python 3.11 or later with `unittest`.

**Spec:** `openspec/changes/otp-26-esp-rs-spike/design.md` (contracts, verdict and go/no-go rules), `specs/watch-feasibility-harness/spec.md`, and the probe evidence in `brainstorm.md`.

## Global Constraints

- No change under `rust/`, `protocol/`, `android/`, `web-extension/`, `native-bridge/`.
- Every function scores at most 15: `python3 -I verify/complexity/cli.py show <files>` before each commit.
- Unit tests neither sleep nor read the wall clock; pass process results and timestamps in.
- Exit codes: 0 pass, 1 failed check, 2 missing tool or usage error.
- Harness files name no issue number, project or board.
- Result lines and evidence hold no key, scalar, code or confirmation, and no user, host or home path.
- Use `/tmp` for nothing large: it is a small tmpfs on the development host.
- Commit subjects are Conventional Commits, `chore(watch): …` for the harness and `docs: …` for the report; none of these commits is a product `feat` or `fix`, which would cut a release.

Pins, for `pins.json` and the manifests:

| Item | Pin |
|---|---|
| esp toolchain | `rustc 1.100.0-nightly (860c29730 2026-11-16)`, espup 0.17.1 |
| ESP-IDF | `v5.5.7`, commit `90072eb93770b5edeea9fe97456a240fc71645fd` |
| `esp-idf-svc`, `esp32-nimble`, `embuild` | `=0.54.2`, `=0.14.0`, `=0.33.8` |
| lockfile holds | `rustix` 1.1.7 → 1.1.6, then `libc` → 0.2.191 |
| `serde_json` | `=1.0.154`, as in `rust/veles-crypto` |
| ldproxy, espflash | 0.3.5, 4.6.0 |
| QEMU | `qemu-xtensa-softmmu-esp_develop_9.2.2_20261109-x86_64-linux-gnu.tar.xz` from release `esp-develop-9.2.2-20261109` of `espressif/qemu`, SHA-256 `fbc3bffa9fa71192847969a627a584aabe2e86d85bed4902a096ff06c2b8a815` |
| container base | `ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09` |
| Bumble | 0.0.236, with hashes for all transitive packages |

## Review Focus

1. The UART log has `\r\n` endings, a result line cut in half, or log text before `@@otp26`: `\r` is ignored, a cut or malformed line fails the run. (Task 2)
2. QEMU hangs or the user interrupts: the container is stopped and removed, and the leg fails with the log kept. (Task 7)
3. A download is interrupted: the partial file is never taken for the finished one. (Task 4)
4. Docker is missing or not permitted: exit 2 with the reason, not a traceback. (Task 4)
5. The driver is started from another directory: paths still resolve from the script's location. (Task 2)

---

### Task 1: Path ownership (tasks.md 1.1)

**Files:** Modify `.github/components.json`, `scripts/tests/test_components.py`, `docs/ci.md` (one sentence beside the `verify/complexity/baseline.tsv` one).

- [ ] **Step 1: Write the failing test** next to `test_feasibility_sources_select_nothing`:

```python
def test_spike_files_select_only_complexity(self):
    for path in ("spikes/otp-26/harness.py", "spikes/otp-26/evidence/qemu.log"):
        with self.subTest(path=path):
            self.assertEqual({n for n, v in affected([path], CMAP).items() if v}, {"complexity"})
            self.assertEqual(unaccounted([path], CMAP), [])
```

- [ ] **Step 2: Run** `python3 -m unittest scripts.tests.test_components` from the root (or the invocation `docs/ci.md` gives). Expected: the new test fails, every node is selected.
- [ ] **Step 3: Add** `"spikes/"` to `nodes.complexity.paths`. Say in `docs/ci.md` that `spikes/` holds research harnesses that only `complexity` checks.
- [ ] **Step 4: Run the test again.** Expected: PASS, and `python3 scripts/components.py check` exits 0.
- [ ] **Step 5: Commit.**

### Task 2: Pure driver modules (tasks.md 1.2)

**Files:** Create `spikes/otp-26/otp26/{__init__,lines,verdict,timing,normalise,paths}.py`, `spikes/otp-26/tests/test_{lines,verdict,timing,normalise,paths}.py`, `spikes/otp-26/.gitignore` (`target/`, `.embuild/`, `__pycache__/`, `sdkconfig`, `sdkconfig.old`).

**Interfaces (produces):**

```python
# lines.py
PREFIX = "@@otp26 "
class BadLine(ValueError): ...
def parse(text: str) -> list[dict]            # every result line in order; raises BadLine
# verdict.py
@dataclass(frozen=True)
class Verdict: passed: bool; problems: tuple[str, ...]
def expected_vectors(crypto: dict) -> frozenset[str]
def judge_spake2(text: str, target: str, expected: frozenset[str]) -> Verdict
def judge_ble(trace: str) -> Verdict
def radio_outcome(text: str) -> str           # "radio-up" | "panic: <reason>" | "no result"
BLE_STEPS = ("advertising", "found", "connected", "mtu", "discovered", "subscribed", "notified", "written", "disconnected")
# timing.py
CPI = 1.5; CPU_HZ = 240_000_000; SPREAD = 0.5
@dataclass(frozen=True)
class Estimate: instructions: int; low_ms: float; mid_ms: float; high_ms: float
def estimate(instructions: int) -> Estimate
def builds(text: str) -> dict[str, int]       # variant -> exit code, from the `build` lines
def summarise(events: list[dict]) -> dict     # per op: samples, median, min, max, estimate; plus memory
def recommend(summary: dict) -> tuple[str, list[str]]   # ("GO" | "NO-GO", failed rule numbers 1..5 as text)
# normalise.py
def scrub(text: str, repo: str, cache: str, home: str, user: str, host: str) -> str
# paths.py
ROOT: Path                                    # spikes/otp-26, from __file__
REPO: Path
def cache_dir(env: Mapping[str, str], home: Path) -> Path    # VELES_OTP26_CACHE must be absolute, else ValueError
```

`expected_vectors` returns ids of kind `rfc9382_anchor` or `spake2_pairing`. `scrub` replaces the longest path first, so a cache below home becomes `<cache>`; then it replaces the user and the host name as whole words only. `radio_outcome` reads the text after `done`; the reason is the text in parentheses of the `Guru Meditation Error` line.

- [ ] **Step 1: Write the failing tests.** Build a good log with a helper `good_log(**changes)`; then one test per rule:

```python
CRYPTO = json.loads((REPO / "protocol/v1/fixtures/crypto.json").read_text())

def test_expected_vectors_match_the_fixture_file(self):
    ids = expected_vectors(CRYPTO)
    self.assertEqual(len(ids), 13)
    self.assertIn("rfc9382-p256-sha256-hkdf-hmac-server-client", ids)
    self.assertNotIn("veles-neg-sig-der", ids)

def test_estimate_uses_the_stated_model(self):
    e = estimate(240_000_000)
    self.assertEqual((e.low_ms, e.mid_ms, e.high_ms), (750.0, 1500.0, 2250.0))
```

  `judge_spake2` tests, each asserting `passed is False` and a problem that names the cause: no `boot`; two `boot`; wrong target; no `done`; `done` before `boot`; missing vector id; repeated id; unknown id; `result: fail`; counts in `done` differ; four samples of one operation; no `memory`; `esp32s3` without `ble-linked`; `Guru Meditation Error` before `done`; a result line cut in half. And that pass: the good log for both targets; `\r\n` endings; log text around the lines; a panic after `done`.
  `judge_ble` tests: good trace passes; each of the nine steps removed fails; two steps exchanged fails; MTU 184 fails and 185 passes; a payload that differs fails.
  `recommend` tests: all good gives `("GO", [])`; `login` high end 2000.0 ms passes and 2000.1 fails rule 4; `peak_heap` 32768 passes and 32769 fails rule 5; `stack_peak` 16384 passes and 16385 fails rule 5; a failed BLE verdict fails rule 3.
  `normalise` and `paths` tests: a home path, a cache path under home, the user and the host name disappear; with user `dev` the text `device esp_develop` stays as it is; `cache_dir` honours the variable, defaults to `~/.cache/veles-otp26`, refuses a relative path; `ROOT` is right with the working directory changed.

- [ ] **Step 2: Run** `cd spikes/otp-26 && python3 -m unittest discover -s tests -t .` Expected: import errors.
- [ ] **Step 3: Implement the modules.** Keep each verdict rule in its own small function returning a list of problems; `judge_spake2` joins them.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: The core crate (tasks.md 2.1)

**Files:** Create `spikes/otp-26/core/{Cargo.toml,Cargo.lock}`, `core/src/{lib,api,vectors,measure,emit}.rs`, `core/rust-toolchain.toml` (channel `1.98.0`).

**Interfaces (produces):**

```rust
pub struct Platform { pub target: &'static str, pub idf: String,
    pub stack_peak: fn() -> Option<u32>, pub free_heap_min: fn() -> Option<u32> }
pub struct Outcome { pub passed: u32, pub failed: u32 }
/// Prints `boot`, one `vector` line per fixture, five samples per operation and `memory`. Does not print `done`.
pub fn run(platform: &Platform) -> Outcome;
pub fn emit_done(outcome: &Outcome);
pub fn emit(event: serde_json::Value);        // one line, prefix "@@otp26 ", flushed
/// `run` does the timed logins and the memory reading in a thread with a 32 KiB stack; `stack_peak` is called there.
pub struct CountingAllocator;                 // front ends install it with #[global_allocator]
```

Opcodes, from `protocol/docs/otp-03-api.md` and `rust/veles-crypto/src/api.rs`: every input starts with version 1 and the opcode. Conformance start 127 is `role, w[32], scalar[32], len(id_a), len(id_b), id_a, id_b, context`; 128 is `role, scalar[32], code[6], context`. At most eight handles live at once, so close (opcode 5) the peer's handle after each negative case.

- [ ] **Step 1: Write the failing tests** in `vectors.rs`: `all_committed_fixtures_pass` (13 ids, all pass); `a_wrong_expected_value_is_reported` (change one byte of `c_b` in a parsed copy and expect `fail`); `an_unknown_deviation_is_a_failure`; `handles_do_not_leak` (run all the vectors twice in one process). In `measure.rs`: `peak_heap_counts_only_the_login` (above 0 and below 32 KiB with the parsed fixtures alive, equal for two logins in a row within 1 KiB, while `peak_heap_absolute` is larger); and in `vectors.rs` `swap_roles_control_accepts_the_unswapped_point`.
- [ ] **Step 2: Run** `cargo test --locked` in `spikes/otp-26/core`; the folder's `rust-toolchain.toml` counts only from there. Expected: FAIL.
- [ ] **Step 3: Implement.** `run_fixture(id, input, expected, base) -> Result<(), String>` dispatches on kind and `deviation.type` by the table in `design.md`. `measure` follows the order of one sample in `design.md` and times with `std::time::Instant`. The thread returns its samples and the caller prints them, so printing is not on the measured stack. `Cargo.toml` sets `opt-level = 2` for `[profile.test]` and for `[profile.dev.package."*"]`: in a debug build a login alone needs about 28 KiB of stack. The allocator keeps current and peak bytes in `AtomicUsize`. Every test that calls the core or parses the fixtures takes one shared `Mutex`: the allocator counters and the eight-handle registry belong to the process, and the test runner is parallel.
- [ ] **Step 4: Run the tests,** then `cargo clippy -- -D warnings` for the crate. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Pins, container, setup (tasks.md 2.2)

**Files:** Create `pins.json`, `container/Dockerfile`, `otp26/{pins,tools}.py`, `harness.py`, `tests/test_{pins,tools,cli}.py`, `ble/requirements.txt`.

**Interfaces (produces):**

```python
# tools.py
class ToolError(Exception): ...               # the CLI prints it and exits 2
@dataclass(frozen=True)
class Command: argv: tuple[str, ...]; cwd: Path; env: Mapping[str, str]; timeout: float
Runner = Callable[[Command], subprocess.CompletedProcess]
@dataclass(frozen=True)
class Streamed: log: str; ended: str          # "stop-text" | "exit" | "limit"
Streamer = Callable[[Command, tuple[str, ...]], Streamed]    # stops at one of the texts, the exit or the limit
def fetch(url: str, sha256: str, target: Path, open_url=urllib.request.urlopen) -> None
def check_version(name: str, output: str, wanted: str) -> None
def docker_argv(image: str, name: str, cache: Path, repo: Path, command: Sequence[str]) -> list[str]
def setup(pins: Pins, cache: Path, run: Runner) -> None
# harness.py
def main(argv: Sequence[str]) -> int
```

The Dockerfile starts from the pinned base and installs, without recommends: `libpixman-1-0 libsdl2-2.0-0 libslirp0 libglib2.0-0 libgcrypt20 libbsd-dev libusb-1.0-0 build-essential cmake ninja-build git python3 python3-venv ruby ca-certificates`. `docker_argv` runs as the calling user with `--rm --init --name <name> --network none`, the cache read-write and the repository read-only, both at their own paths. The one step that needs the network, creating the ESP-IDF Python environment for the `linux` target, belongs to `setup` and runs without `--network none`.
`setup` checks the versions of `rustc +esp`, `rustc +1.98.0`, `ldproxy`, `espflash` and `docker`. It runs `git clone --recursive --shallow-submodules --depth 1 --branch v5.5.7 https://github.com/espressif/esp-idf.git` into `<cache>/espressif/esp-idf/v5.5.7` and compares the commit. The firmware build reuses this tree, because `ESP_IDF_TOOLS_INSTALL_DIR=custom:<cache>/espressif` points to it. Keep the URL exactly as written: `embuild` deletes and clones again when the remote differs. Every cargo call runs in its crate's folder.

- [ ] **Step 1: Write the failing tests:** `fetch` with a wrong digest raises `ToolError` and leaves neither the target nor a `.part` file; an interrupted read leaves no target; an existing file with the right digest is not fetched again; `check_version` names the tool, both versions and the install command, for each of `rustc +esp`, `rustc +1.98.0`, `ldproxy` and `espflash`; a `Command` carries its folder, environment and limit to `subprocess.run`; a `run` that raises `FileNotFoundError` for `docker`, and one that exits non-zero with a permission message, both make `main(["setup"])` return 2 without a traceback; an unknown command returns 2; `docker_argv` mounts the repository `:ro`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Write downloads to `<name>.part`, verify, then `os.replace`. Create `ble/requirements.txt` with `uv pip compile --universal --python-version 3.11 --generate-hashes` for `bumble==0.0.236`; `setup` makes the environment with `python3 -m venv` and `pip install --require-hashes`.
- [ ] **Step 4: Run the tests,** then `python3 spikes/otp-26/harness.py setup` on an empty cache. Expected: exit 0; a second run downloads nothing.
- [ ] **Step 5: Commit.**

### Task 5: The ESP-IDF `linux` leg (tasks.md 2.3)

**Files:** Create `linux/CMakeLists.txt`, `linux/sdkconfig.defaults` (`CONFIG_ESP_MAIN_TASK_STACK_SIZE=32768`), `linux/main/{CMakeLists.txt,main.c}`, `linux/shim/{Cargo.toml,Cargo.lock,rust-toolchain.toml,src/lib.rs}`, `otp26/legs.py`, `tests/test_legs.py`.

**Interfaces (produces):** `int otp26_spike_run(const char *idf_version)` in the shim, returning 0 only when no vector failed. In `legs.py`: `@dataclass class LegResult: name: str; log: str; verdict: Verdict` and `def run_linux(ctx: Context) -> LegResult`, where `Context` holds `cache`, `repo`, `pins`, `run`, `stream`.

- [ ] **Step 1: Write the failing test:** `run_linux` with a fake runner that returns `good_log()` passes; with a build that exits non-zero it fails and keeps the log.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.** `CMakeLists.txt` sets `COMPONENTS main` and includes `$ENV{IDF_PATH}/tools/cmake/project.cmake`; `main/CMakeLists.txt` links the archive named by the CMake variable `OTP26_SHIM`. `main.c` calls the shim from `app_main`, flushes, and calls `exit`. Build the shim on the host with `--target-dir <cache>/shim`. Run `idf.py --preview -B <cache>/linux-build -D SDKCONFIG=<cache>/linux-build/sdkconfig -D IDF_TARGET=linux -D OTP26_SHIM=<archive> build` in the container, so nothing is written to the repository. Then run the ELF with a 60-second limit.
- [ ] **Step 4: Run the test and** `python3 spikes/otp-26/harness.py linux`. Expected: PASS and exit 0, 13 vectors.
- [ ] **Step 5: Commit.**

### Task 6: The BLE leg (tasks.md 2.4)

**Files:** Create `ble/roundtrip.py`; extend `otp26/legs.py` with `def run_ble(ctx: Context) -> LegResult` and its test.

- [ ] **Step 1: Write the failing test** for `run_ble` with a fake runner: good trace passes, non-zero exit fails.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.** Two Bumble `Controller`s share one `LocalLink`. The server advertises the frozen service `8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51` and offers `8e400001-…` (write without response) and `8e400002-…` (notify). The central scans with a filter on the service UUID, connects to what it found, requests MTU 247, discovers, checks the two characteristics' properties, subscribes, receives a 244-byte notification and writes 244 bytes. Payloads are a fixed synthetic pattern. Each step prints one JSON line `{"step": …}`; `mtu` has `value`; `notified` and `written` have `sent` and `received` as SHA-256 digests with `length`. Bumble's HCI log goes to stderr and is kept in the leg's log. `asyncio.wait_for` bounds every wait at 5 seconds.
- [ ] **Step 4: Run the test and** `python3 spikes/otp-26/harness.py ble`. Expected: PASS, nine steps.
- [ ] **Step 5: Commit.**

### Task 7: Firmware and QEMU (tasks.md 3.1 and 3.2)

**Files:** Create `firmware/{Cargo.toml,Cargo.lock,build.rs,rust-toolchain.toml,sdkconfig.defaults,.cargo/config.toml}`, `firmware/src/{main,central,platform}.rs`; extend `otp26/legs.py` and its tests with `run_firmware(ctx) -> LegResult` and `run_qemu(ctx) -> tuple[LegResult, LegResult]` (judged image, plain image).

Fixed content: `.cargo/config.toml` has target `xtensa-esp32s3-espidf`, linker `ldproxy`, rustflags `--cfg espidf_time64`, `build-std = ["std", "panic_abort"]`, `MCU = "esp32s3"`, `ESP_IDF_VERSION = "v5.5.7"`; the driver sets `ESP_IDF_TOOLS_INSTALL_DIR` and `LIBCLANG_PATH`. `sdkconfig.defaults`:

```text
CONFIG_ESP_MAIN_TASK_STACK_SIZE=32768
CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ_240=y
CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y
CONFIG_PARTITION_TABLE_SINGLE_APP_LARGE=y
CONFIG_ESP_CONSOLE_UART_DEFAULT=y
CONFIG_ESP_TASK_WDT_INIT=n
CONFIG_BT_ENABLED=y
CONFIG_BT_BLE_ENABLED=y
CONFIG_BT_BLUEDROID_ENABLED=n
CONFIG_BT_NIMBLE_ENABLED=y
CONFIG_BT_NIMBLE_HOST_TASK_STACK_SIZE=7000
```

The task watchdog is off because the vectors never yield and its message could cut a result line.

- [ ] **Step 1: Write the failing driver tests** with fakes: a hang (limit reached) stops the container by name, keeps the partial log and fails; `KeyboardInterrupt` stops the container too; a panic after `done` still passes and gives `panic: LoadStorePIFAddrError`; the plain image's result never makes the leg fail.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Write the firmware.** `main`: `link_patches`, `spike_core::run`, `ble-linked` with crate `esp32-nimble 0.14.0`, `done`, `radio-attempt`, then `central::round_trip`, whose first act is `BLEDevice::take()`; print `radio-up` when that returns. `central::round_trip` is `async`, run with `esp_idf_svc::hal::task::block_on`, and performs scan → connect → `set_preferred_mtu(247)` → discover → `subscribe_notify` → `write_value(.., false)` against the frozen UUIDs. `build.rs` calls `embuild::espidf::sysenv::output()` and, when `CARGO_FEATURE_QEMU` is set, prints `cargo:rustc-link-arg-bins=-Wl,--wrap=adc_calc_hw_calibration_code`; the stand-in `__wrap_adc_calc_hw_calibration_code(i32, i32) -> u32` returns 0 under the same feature.
- [ ] **Step 4: Create the lockfile:** `cargo update -p rustix@1.1.7 --precise 1.1.6`, then `cargo update -p libc --precise 0.2.191`. If newer versions exist by then, keep these two and note it.
- [ ] **Step 5: Implement the legs.** Build without and with `--features qemu`, both `--release --locked`; save each image with `espflash save-image --skip-update-check --chip esp32s3 --merge --flash-size 4mb --bootloader … --partition-table …` to `<cache>/images/{plain,qemu}.bin`; keep both build logs in `firmware-build.log`, each followed by its `build` line. Start QEMU on a copy of the image, since it writes to the flash file: `-nographic -no-reboot -machine esp32s3 -drive file=…,if=mtd,format=raw -icount shift=0,align=off,sleep=off`. Read until `Rebooting...`, `radio-up` or the limit: 90 seconds for the judged image, 20 for the plain one. The two QEMU runs are independent; start them together. Then run the `qemu` image once more without `-icount` and keep the median `login` as host wall time. That log must pass `judge_spake2` too; its times enter no estimate and no go/no-go rule.
- [ ] **Step 6: Run the tests,** then `harness.py firmware` and `harness.py qemu`. Expected: exit 0; about 60 million instructions for `login`; the plain image stops after the eFuse calibration line.
- [ ] **Step 7: Commit.**

### Task 8: Evidence and offline check (tasks.md 4.1)

**Files:** Extend `harness.py`; create `otp26/evidence.py`, `tests/test_evidence.py`, `evidence/{linux,ble,firmware-build,qemu,qemu-plain,qemu-wall}.log`, `evidence/summary.json`.

**Interfaces (produces):** `def build_summary(logs: Mapping[str, str], crypto: dict, facts: dict) -> dict`, `def check(folder: Path, crypto: dict) -> list[str]`. `summary.json` has `host`, `tools`, `firmware` (image sizes), `linux`, `ble`, `qemu` (verdict, operations with estimates, memory, radio outcome, plain image outcome, wall time) and `recommendation` (`value`, `failed_rules`). `host`, `tools` and `firmware` are recorded facts: `check` takes them from `summary.json` and recomputes everything else.

- [ ] **Step 1: Write the failing tests:** a recorded folder passes `check`; changing one `ns` value, dropping a vector line, changing a `build` line's `exit`, or editing `recommendation` each gives a problem; a missing log is a problem; a log that contains `/home/` or `/Users/` is a problem.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** `all`, `--record` and `check`. The host legs `linux` and `ble` may run at the same time; the firmware build runs alone.
- [ ] **Step 4: Empty the cache folder that this task's `setup` made, then run** `python3 spikes/otp-26/harness.py all --record`. Expected: exit 0. Then `harness.py check` exits 0; change one digit in `evidence/qemu.log`, expect exit 1, and restore it.
- [ ] **Step 5: Read the evidence for private data and commit it.** The pre-commit secret scan must pass without a new allowlist entry.

### Task 9: README and report (tasks.md 4.2 and 4.3)

**Files:** Create `spikes/otp-26/README.md`, `docs/otp-26-watch-feasibility.md`.

- [ ] **Step 1: Write the README:** what it is (a disposable research artifact), prerequisites (Linux x86_64, Docker, `espup install` with the pinned version, ldproxy, espflash, about 8 GB), the commands, the exit codes, and a table of the layers that are real and emulated.
- [ ] **Step 2: Write the report** with these sections: Recommendation (the rule, the computed result, the conditions left to hardware); Acceptance criteria (each with its evidence file); Measurements (instructions, assumed 1.5 cycles, band, heap, stack, host); Pins; Build friction (`libc` and `rustix`, the ADC calibration hang, `CCOUNT` at 40 MHz, libraries that QEMU needs, the dropped `cdylib` warning, and whatever the run adds); Central-role gaps of `esp32-nimble` 0.14.0, each checked in its source: how to read the negotiated MTU, limits on concurrent clients, notification callbacks, connection timeouts, bonding storage; Board support; Emulation limits; Next steps.
- [ ] **Step 3: Write the board-support table,** one row per part with candidate crate, version, licence, what is missing and an effort estimate in agent tasks. Verify each row against the crate source and the vendor's `t-watch-s3` branch (commit `9884d62113cd2f7aa77cd179c346b9017eb08301`, `src/utilities.h` and `src/LilyGoLib.cpp`). Known starting points:
  - ST7789, 240×240 over SPI (MOSI 13, SCLK 18, CS 12, DC 38, backlight 45, no reset pin): `mipidsi` 0.10.0, MIT, has the model; backlight, sleep and offsets are ours.
  - FT6336 on its own I2C bus (SDA 39, SCL 40, INT 16): `ft6x06-rs` 0.3.0, MIT text in a licence file, last release 2024-10.
  - AXP2101 (SDA 10, SCL 11, INT 21): `axp2101-embedded` 0.3.0, MIT; the rail table is ours (ALDO1 RTC, ALDO2 backlight, ALDO3 touch, ALDO4 radio, BLDO2 haptics, DC3 or BLDO1 by board revision). A wrong rail setting can stop the board, so it needs hardware.
  - Outside the RFC's list but on the board: PCF8563 clock, BMA423 motion sensor, DRV2605 haptics. One line each.
  - UI licence note: `slint` 1.19.1 offers GPL-3.0, a royalty-free and a commercial licence, and none of the three is in `licenses.toml`.
- [ ] **Step 4: Check the claims:** no sentence claims radio behaviour or hardware timing; every number matches `summary.json`.
- [ ] **Step 5: Commit.**

### Task 10: Repository checks (tasks.md 5.1)

**Files:** none expected; fixes only.

The page `docs/dev/specs/watch-feasibility-harness.mdx` and its `docs.json` entry go into the **archive commit**, not here: `docs/checks/check_site.py` rejects an import of a specification that does not exist yet. Copy the form of `docs/dev/specs/project-board.mdx`, title "Watch feasibility harness".

- [ ] **Step 1: Run,** in parallel: `python3 -I verify/complexity/cli.py check`, the four agent-file commands of `docs/agent-guidance.md`, `python3 scripts/components.py check`, the harness unit tests, and `openspec validate otp-26-esp-rs-spike --strict`. Then `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: all pass.
- [ ] **Step 2: Run** `git diff --stat origin/master -- rust protocol android web-extension native-bridge`. Expected: no output.
- [ ] **Step 3: Commit** any fix.

## Order and intermediate states

Tasks 1 and 2 come first: without Task 1 any commit that adds `spikes/` selects every node and fails `changes`. Tasks 5 and 7 need the `core` crate of Task 3 and the `setup` of Task 4; Task 6 needs only Tasks 2 and 4. Task 8 needs all legs. Until Task 8 there is no evidence, and `harness.py check` exits 1. If a judged leg cannot pass, the spike does not stop: record the failure, let the rule give NO-GO, and write the report for that result.
