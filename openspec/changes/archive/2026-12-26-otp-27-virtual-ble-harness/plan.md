Planning: detailed

# OTP-27 Virtual BLE Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove on virtual Bluetooth that a simulated watch can enroll with the real Android app, reconnect, pull, receive a push and acknowledge it, and say which gate criteria may use such a run.

**Architecture:** The unmodified debug app runs in an Android emulator in an offline container; netsim is its Bluetooth controller. A Bumble central in the same container carries bytes, a Node client on the host runs the protocol with the existing TypeScript engine, and a stdlib-only Python driver runs the steps and judges the trace.

**Tech Stack:** Python 3.11 or later with `unittest`, Docker, Android emulator 37.3.10, Bumble 0.0.236, Node 22 or later, the Vite and TypeScript of `web-extension/`.

**Spec:** `openspec/changes/otp-27-virtual-ble-harness/design.md` (all contracts), `specs/virtual-ble-harness/spec.md`, and the probe findings in `brainstorm.md`.

## Global Constraints

- No change under `rust/`, `protocol/`, `android/`, `web-extension/`, `native-bridge/`. Generated output there (`rust-wasm/`, `node_modules/`, `build/`) is git-ignored.
- Every function scores at most 15: `python3 -I verify/complexity/cli.py show <files>` before each commit.
- Unit tests neither sleep nor read the wall clock: `run`, `pause` and `clock` are parameters.
- Exit codes: 0 pass, 1 failed check, 2 missing tool or usage error.
- Harness files name no issue number, project or board.
- No log, trace, error text or evidence holds a pairing code, installation id, public key, fingerprint, synthetic code value, user name, host name or home path.
- Never call the host's `adb`: every `adb` call goes through `docker exec` into the harness container.
- Large files go to the cache, never to `/tmp`, which is a small tmpfs on the development host.
- Commit subjects: `chore(watch): …` for the harness, `docs: …` for the report. No `feat` or `fix`: those would cut a release.

## Review Focus

1. The user interrupts a run or a step hangs: the container is stopped, the client ends, no process stays. (Tasks 4 and 7)
2. Two runs at the same time, or a leftover container: names carry the process id, and a run never stops another one's container. (Task 4)
3. The phone shows a dialog, or an element is off screen: the driver scrolls, tries again, and fails with the missing text's name. (Task 4)
4. A download is interrupted or the disk is full: a partial file is never taken for the finished one, and the exit code is 2 with the reason. (Task 3)
5. `npm ci` or `rustWasm` was never run: `run` exits 2 and names `harness.py build`. (Task 6)

Order: Tasks 1 and 2 are pure. Task 3 gives the tools that 4 to 8 need. Task 5 needs the app running from Task 4 for its device check, Task 6 needs 5, Task 7 joins 4 and 6. Task 8 records evidence with the final code, so later edits to `spikes/otp-27/` sources need a new recording. Task 9 reads the evidence.

---

### Task 1: Trace, pins, paths, scrubbing (tasks.md 1.1)

**Files:** Create `spikes/otp-27/pins.json`, `spikes/otp-27/.gitignore` (`__pycache__/`), `spikes/otp-27/otp27/{__init__,paths,pins,normalise,trace}.py`, `spikes/otp-27/tests/{__init__,test_paths,test_pins,test_normalise,test_trace}.py`.

**Interfaces (produces):**

```python
# paths.py
ROOT: Path                                   # spikes/otp-27, from __file__
REPO: Path
def cache_dir(env: Mapping[str, str], home: Path) -> Path   # VELES_OTP27_CACHE must be absolute, else ValueError
# pins.py
@dataclass(frozen=True)
class Archive: name: str; url: str; sha256: str; unpack_to: str; revision: str
@dataclass(frozen=True)
class Pins: archives: tuple[Archive, ...]; container_base: str; bumble: str; api: int
def load(path: Path = ROOT / "pins.json") -> Pins           # ValueError unless every sha256 is 64 hex digits
# normalise.py
def scrub(text, repo, cache, home, user, host) -> str       # longest path first; names as whole words
def redact_probe(text: str) -> str                          # "markers=A,B" -> "markers=<2>", "peer=1a2b3c4d" -> "peer=<peer>"
# trace.py
FIELDS: dict[str, tuple[str, ...]]                          # the trace table of design.md
ORDER: tuple[str, ...]                                      # 13 names, "session" twice
class Trace:
    def __init__(self, write: Callable[[str], None], clock: Callable[[], float]): ...
    def step(self, name: str, **fields) -> None             # ValueError for an unknown step or a wrong field set
    def failed(self, at: str, error: str) -> None
@dataclass(frozen=True)
class Verdict: passed: bool; problems: tuple[str, ...]
def judge_run(text: str) -> Verdict
```

`unpack_to` is `emulator`, `platform-tools` or `system-images/android-36/google_apis/x86_64`: the folder below `sdk/` that the archive's single top folder becomes.

- [ ] **Step 1: Write the failing tests.** `tests/logs.py` gives `good_run(**changes)`: the 13 lines, with the fields of a step replaced by `changes={"pulled": {"count": 4}}` and the second session addressed as `session2`. Then:

```python
def test_good_run_passes(self):
    self.assertEqual(judge_run(good_run()), Verdict(True, ()))

BAD = {
    "booted": {"api": 35}, "connected": {"mtu": 184},
    "wrong-code": [{"failed": False}, {"client_peers": 1}, {"phone_peer": True}],
    "enrolled": [{"client": "active_activation_pending"}, {"phone": "COMMITTED_WAITING_ACK"},
                 {"same_fingerprint": False}, {"ended_by": "timeout"}],
    "session": [{"class": "ACTIVATION_RECOVERY"}, {"mtu": 185}],
    "session2": [{"prefix_changed": False}, {"prefix_changed": None}, {"mtu": 517}],
    "pulled": [{"count": 4}, {"same_events": False}, {"fragments": 1}],
    "pushed": [{"same_event": False}, {"lifetime": 0}, {"lifetime": 601}],
    "acked": {"phone_logged": False}, "revoked": {"phone_logged": False},
    "rejected": [{"frame_type": 7}, {"protected_records": 1}, {"closed": False}],
}   # one subTest each: the verdict fails and names the step

def test_missing_repeated_swapped_and_malformed_lines_fail(self): ...  # drop, double and swap each line; cut one in half
def test_failed_line_fails(self): ...            # good prefix, then {"step": "failed", ...}
def test_falling_ms_fails(self): ...
def test_unknown_field_is_refused(self):
    with self.assertRaises(ValueError):
        Trace(lines.append, clock).step("enrolled", client="active", phone="ACTIVE",
                                        same_fingerprint=True, ended_by="client", code="123456")
```

Values must match by type as well: `True` is not accepted for `1`, nor `1` for `True`.

- [ ] **Step 2: Run** `cd spikes/otp-27 && python3 -m unittest discover -s tests -t .` Expected: import errors.
- [ ] **Step 3: Implement.** Keep the pass rules in a table of predicates per position, so that no function branches per step. `pins.json` holds the values of design.md, "Tools and pins".
- [ ] **Step 4: Run the tests.** Expected: PASS. Run the complexity `show` command.
- [ ] **Step 5: Commit** `chore(watch): judge the trace of a virtual BLE run`.

### Task 2: Reliability, recommendation, evidence (tasks.md 1.2)

**Files:** Create `otp27/reliability.py`, `otp27/evidence.py`, `tests/test_reliability.py`, `tests/test_evidence.py`.

**Interfaces:** Consumes `judge_run`, `Verdict`. Produces:

```python
# reliability.py
def figures(text: str) -> dict     # boots, runs, passed, failed_steps {name: n}, boot_seconds and run_seconds {median, min, max}
def recommend(run_passed: bool, figures: dict) -> str   # "ADOPT" | "ADOPT WITH LIMITS" | "DO NOT ADOPT"
# evidence.py
LOGS = ("run", "link", "phone", "reliability")
FACTS = ("host", "tools", "apk")
class Leak(ValueError): ...
def build_summary(logs: dict[str, str], facts: dict) -> dict
def record(folder: Path, logs: dict[str, str], facts: dict, secrets: Sequence[str]) -> None   # Leak before any write
def check(folder: Path) -> list[str]                    # problems; empty when all is well
```

- [ ] **Step 1: Write the failing tests:**

```python
def test_recommendations(self):
    for passed, total, boots, run_ok, expected in (
        (15, 15, 3, True, "ADOPT"), (14, 15, 3, True, "ADOPT WITH LIMITS"), (13, 15, 3, True, "ADOPT WITH LIMITS"),
        (12, 15, 3, True, "DO NOT ADOPT"), (15, 15, 3, False, "DO NOT ADOPT"),
        (10, 10, 2, True, "DO NOT ADOPT"), (15, 15, 2, True, "DO NOT ADOPT")): ...

def test_failed_boot_counts_all_its_runs(self): ...     # 3 boots, one "ok": false with 5 runs failed at "booted" -> 10 of 15
def test_check_accepts_what_record_wrote(self): ...
def test_check_reports_a_changed_log(self): ...         # for each of the four logs
def test_check_reports_a_missing_file_and_a_home_path(self): ...
def test_record_refuses_a_secret_and_writes_nothing(self): ...   # code in link, id in phone, fingerprint in run
```

Fewer than 15 runs or 3 boots is `DO NOT ADOPT`, because the measurement is incomplete. The `ADOPT WITH LIMITS` ratio is `passed * 15 >= 13 * runs`.

- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run, see them pass; complexity.**
- [ ] **Step 5: Commit** `chore(watch): compute the adoption recommendation from the logs`.

### Task 3: Setup and build (tasks.md 2.1)

**Files:** Create `harness.py`, `otp27/tools.py`, `container/Dockerfile`, `link/requirements.in` (`bumble[android]==0.0.236`), `link/requirements.txt`, `tests/test_tools.py`, `tests/test_cli.py`.

**Interfaces (produces):**

```python
# tools.py
class ToolError(Exception): ...            # harness.py prints it and exits 2
def run(argv, **kwargs) -> subprocess.CompletedProcess    # the default for every `run` parameter
def fetch(archive: Archive, folder: Path, opener) -> Path  # .part, digest, rename; ToolError on mismatch or OSError
def setup(pins, cache, accepted: bool, run, opener) -> None
def require_ready(pins, cache, run) -> None                # ToolError naming `harness.py setup`
def build(repo, cache, run) -> None
def require_built(repo) -> Path                            # the APK; ToolError naming `harness.py build`
def image_tag(pins) -> str      # "veles-otp27:" + 12 hex digits of the SHA-256 of Dockerfile and requirements.txt
def kvm_group() -> int          # group id of /dev/kvm; ToolError when it is missing
# harness.py
def main(argv, run=tools.run) -> int       # commands setup, build, run, reliability, all, check
```

`Dockerfile`: the pinned base, then this package list, which the probe proved sufficient: `ca-certificates libasound2t64 libdbus-1-3 libfontconfig1 libgl1 libnss3 libpulse0 libx11-6 libx11-xcb1 libxcb-cursor0 libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 libxi6 libxkbfile1 libxrandr2 libxrender1 libxtst6 libice6 libsm6 libxkbcommon-x11-0 libxcb-icccm4 libxcb-image0 libxcb-keysyms1 libxcb-render-util0 libxcb-xinerama0 libxshmfence1 libdrm2 libgbm1 python3 python3-venv`; then a venv in `/opt/link` with `pip install --require-hashes -r requirements.txt`. The build context is a folder in the cache that holds only the Dockerfile and `requirements.txt`.

Generate the requirements with `uv pip compile --generate-hashes --python-version 3.12 --python-platform x86_64-manylinux_2_28 link/requirements.in -o link/requirements.txt`.

- [ ] **Step 1: Write the failing tests:** licence missing exits 2 and `opener` is never called; accepted once, `setup` without the option passes; wrong digest gives `ToolError`, no final file and no `.part`; an `OSError` in the middle of a download leaves no final file; an archive already unpacked at the pinned revision is not fetched again; missing Docker (`FileNotFoundError`) and a refused daemon (non-zero `docker info`) each give a reason; missing `/dev/kvm`; `require_built` names `build` when the APK, `web-extension/rust-wasm/pkg` or `web-extension/node_modules/vite` is missing; an unknown command exits 2; `--record` belongs to `all`.
- [ ] **Step 2: Run, see them fail. Step 3: Implement.** Unpack with `unzip` semantics that keep the executable bits (`zipfile` drops them: apply `external_attr >> 16`), into a temporary folder that is renamed. `build` runs `./gradlew assembleDebug` in `android/`, then `./gradlew rustWasm` in the root and `npm ci` in `web-extension/`, with `TMPDIR` in the cache.
- [ ] **Step 4: Run the tests, then** `python3 spikes/otp-27/harness.py setup` (expected: exit 2, names the licence) **and** `… setup --accept-android-sdk-license` from an empty cache (expected: `ready`), **and** `… build` (expected: the path and SHA-256 of `android/app/build/outputs/apk/debug/app-debug.apk`).
- [ ] **Step 5: Commit** `chore(watch): set up the pinned emulator and link environment`.

### Task 4: Emulator and phone control (tasks.md 2.2)

**Files:** Create `otp27/emulator.py`, `otp27/phone.py`, `tests/test_emulator.py`, `tests/test_phone.py`, `tests/fixtures/*.xml` (UI dumps from the emulator: home, home scrolled, connections off and on, debug screen closed, open, with a peer, and scrolled so that neither a peer nor the empty text shows; replace the code with `000000`, and ids and fingerprints with zeros).

**Interfaces (produces):**

```python
# emulator.py
@dataclass
class Emulator:
    name: str; folder: Path; run: Callable
    def exec(self, *argv: str, **kwargs)       # docker exec with HOME, TMPDIR, XDG_RUNTIME_DIR
    def adb(self, *argv: str) -> str           # ToolError on a non-zero exit
    def link_argv(self) -> list[str]           # docker exec -i … /opt/link/bin/python /link/link.py
@contextmanager
def booted(cache, pins, kvm_gid, run, pause, clock) -> Iterator[Emulator]   # always stops its container
# phone.py
class Missing(Exception): ...                  # names the text that was not found
@dataclass(frozen=True)
class Node: text: str; checked: bool; bounds: tuple[int, int, int, int]
def nodes(dump: str) -> list[Node]
class Phone:
    def __init__(self, adb: Callable[..., str], pause: Callable[[float], None]): ...
    def install(self, apk: str) -> None        # install -r -g; svc power stayon true
    def fresh_with_sharing(self) -> None
    def open_window(self) -> str               # the six digits
    def peer_state(self) -> str | None         # "ACTIVE" from "Watch · ACTIVE · Peer disconnected"; None only when "No trusted peers" shows, else Missing
    def fingerprint(self) -> str | None
    def seed(self) -> list[str]                # event ids of the new `seeded` line
    def schedule_push(self) -> None
    def acknowledged(self, event: str) -> bool
    def revoke(self, installation_id: str) -> bool
    def probe_log(self) -> str
```

Facts the probe settled:

- `config.ini` of the AVD: `abi.type=x86_64`, `hw.cpu.arch=x86_64`, `hw.cpu.ncore=4`, `hw.ramSize=3072`, `hw.lcd.width=720`, `hw.lcd.height=1280`, `hw.lcd.density=320`, `disk.dataPartition.size=4G`, `image.sysdir.1=system-images/android-36/google_apis/x86_64/`, `tag.id=google_apis`, `hw.gpu.enabled=yes`, `hw.gpu.mode=swiftshader_indirect`, `hw.keyboard=yes`; `veles.ini` holds `path=` and `target=android-36`. Set `ANDROID_SDK_ROOT`, `ANDROID_HOME`, `ANDROID_AVD_HOME` and `ANDROID_EMULATOR_HOME`.
- Ready means `getprop sys.boot_completed` is `1`. It took 37 s; give up after 180 polls of one second.
- Launch with `monkey -p me.nagaev.veles.debug 1`. The debug screen is `me.nagaev.veles.debug/me.nagaev.veles.debugpairing.PairingDebugScreen`; the receivers are `…debugpairing.PairingDebugReceiver` and `…debugprobe.ProbeReceiver` (actions in design.md).
- Read a dump with `uiautomator dump /sdcard/u.xml >/dev/null; cat /sdcard/u.xml`. Tap the centre of the bounds. From the third attempt on, scroll with `input swipe 360 1000 360 300 200` before looking again; six attempts in all.
- After each broadcast read `logcat -d -v time -s VelesProbe`; look only at lines after the ones seen before it.

- [ ] **Step 1: Write the failing tests:** container arguments hold `--network none`, `--device /dev/kvm`, `--group-add <gid>`, a read-only SDK mount, and a name with the process id; the container is stopped when the body raises, on `KeyboardInterrupt`, and when the boot times out; only the own name is stopped; every phone read against the fixtures; `peer_state` raises `Missing` when neither a row nor `No trusted peers` is found, also with `Peers unavailable`; `open_window` raises when the broadcast answers `pairing window unavailable`; a missing element raises `Missing` with its text after six attempts; an old `ack event=` line is not taken for a new one; no exception text contains the code.
- [ ] **Step 2: Run, see them fail. Step 3: Implement. Step 4: Run, see them pass; complexity.**
- [ ] **Step 5: Device check.** The probe's SDK was laid out by `sdkmanager`; this is the first boot from the unpacked archives. If the emulator does not find the image, compare with `source.properties` in the image folder and add what is missing in `setup`, with a test. Boot, `fresh_with_sharing`, `open_window` from a short script in the scratch folder. Expected: a six-digit code twice in a row, with a fresh state between, and no `veles-otp27-*` container afterwards.
- [ ] **Step 6: Commit** `chore(watch): drive the app in an emulated phone`.

### Task 5: Bumble link (tasks.md 3.1)

**Files:** Create `link/fragments.py`, `link/link.py`, `tests/test_fragments.py`.

**Interfaces (produces):**

```python
# fragments.py, no Bumble import
class BadFragment(ValueError): ...
def budget(mtu: int) -> int                             # min(mtu - 3, 512) - 4; ValueError outside 185..517
def split(record: bytes, transaction: int, mtu: int) -> list[bytes]
class Reassembly:
    def __init__(self, mtu: int): ...
    def feed(self, fragment: bytes) -> tuple[bytes, int] | None   # the record and its fragment count
```

- [ ] **Step 1: Write the failing tests:** `budget` is 178, 508 and 508 for 185, 515 and 517; 184 and 518 raise. A 445-byte record at 185 gives 3 fragments and comes back unchanged; so do lengths 1, 178, 179 and 4096. The first header is `00 tt hh ll`, the last has bit 7 set, later ones have zero reserved bytes. Rejected: index gap, other transaction id, id 0, non-zero reserved bytes, short non-final fragment, total length 0 or above 4096, final length that does not match. From `protocol/v1/fixtures/fragmentation.json`, compare `split` with the canonical accepted single-transaction fixtures only. `Reassembly` must also accept the ones with an empty final fragment (`frag-mtu185-final-zero-payload`, `frag-r2-mtu517-len1016-empty-final`, `frag-r2-mtu516-len508-empty-final`), which `split` never sends. Leave out the concurrent ones (`frag-two-concurrent-incomplete`) by name.
- [ ] **Step 2: Run, see them fail. Step 3: Implement `fragments.py`; run, see them pass.**
- [ ] **Step 4: Write `link.py`** to the link protocol of design.md: `open_transport("android-netsim")`, `Device.with_hci` with a new random static address, active scan for the service UUID in the complete 128-bit list, `connect`, `request_mtu(n)` once, discovery, subscription. Writes use `with_response=False`, one record at a time. Time limits: scan 20 s, connect 15 s, each GATT step 10 s. End of input, `SIGTERM` and errors disconnect first. Print no address.
- [ ] **Step 5: Device check** with the app of Task 4: `connect` at 517 and at 185, then `disconnect`, three times. Expected: `connected` with those MTUs, and no failure on the repeated connections.
- [ ] **Step 6: Commit** `chore(watch): carry Veles records over a virtual BLE link`.

### Task 6: Protocol client (tasks.md 3.2)

**Files:** Create `client/run.mjs`, `client/watch.ts`, `client/link.ts`, `client/tsconfig.json`, `otp27/watch.py`, `tests/test_watch.py`.

**Interfaces (produces):**

```python
# watch.py
class WatchError(Exception): ...
class Watch:                                   # context manager; ends the process group on exit
    def __init__(self, argv: list[str], link_argv: list[str], spawn=subprocess.Popen, limit: float = 45.0): ...
    def ask(self, do: str, **fields) -> dict   # WatchError for ok=false, a closed process, or the time limit
    def link_events(self) -> str               # link.log lines without record bytes
```

`run.mjs` takes the repository path, the cache path and the link's argument list as JSON. Its loader:

```js
const server = await createServer({
    configFile: false, root: webExtension, cacheDir, appType: 'custom', logLevel: 'error',
    server: { middlewareMode: true, ws: false, hmr: false, watch: null, fs: { strict: false } }, optimizeDeps: { noDiscovery: true },
});
const { serve } = await server.ssrLoadModule(watchPath);
```

`watch.ts` exports `serve(options): Promise<void>` and implements the step protocol of design.md. Call `initPairingCore` with the bytes of `web-extension/rust-wasm/pkg/veles_crypto_bg.wasm`. The enrollment loop is the one of `web-extension/test/gate-b/enrollment-journey.test.ts`, `#enroll`: commit once at `verified_prepare_ready`, stop when `machine.closed`. The label is `Watch`. `rejected` starts an engine for the revoked peer, sends its hello and counts protected records until the engine closes.

- [ ] **Step 1: Write the failing tests** for `watch.py` with a small Python stand-in for Node: a reply is returned; `ok: false` raises with its error; a process that ends early raises; a silent process raises at the limit (the limit is injected through the reader's queue, no sleeping); the code never appears in an exception or in `link_events()`.
- [ ] **Step 2: Run, see them fail. Step 3: Implement both sides. Step 4: Run, see them pass; complexity for the TypeScript files as well.**
- [ ] **Step 5: Type-check:** `web-extension/node_modules/.bin/tsc --noEmit -p spikes/otp-27/client/tsconfig.json`. It extends `web-extension/tsconfig.json`, sets `typeRoots` to `../../../web-extension/node_modules/@types`, because they resolve from the extending folder, and has its own `include`. Expected: no error.
- [ ] **Step 6: Device check** of every request in the order of the trace table. Expected: the values of the table.
- [ ] **Step 7: Commit** `chore(watch): run the watch side of the protocol from the scripted client`.

### Task 7: Scenario and `run` (tasks.md 4.1)

**Files:** Create `otp27/scenario.py`, `tests/test_scenario.py`; modify `harness.py`.

**Interfaces:** Consumes `Phone`, `Watch.ask`, `Trace`. Produces:

```python
@dataclass(frozen=True)
class Outcome: passed: bool; failed_step: str | None; secrets: tuple[str, ...]
def play(phone, watch, trace) -> Outcome       # steps 2 to 13; a failure ends in trace.failed, never in an exception
```

Order of actions: fresh state; `hello`; window and code; `connect` 517; `enroll` with a code that differs from the shown one in its last digit; peer row absent; `disconnect`; `connect` 517; `enroll` with the code; peer `ACTIVE`, fingerprints equal; `connect` 517, `session`, `disconnect`; `connect` 185, `session`; `seed`, `pull`; `schedule_push`, `push`, `ack`, wait for the phone's line; `disconnect`; `revoke`; `connect` 517, `rejected`; `disconnect`.

- [ ] **Step 1: Write the failing tests** with fakes for `phone` and `watch`: the good run gives a trace that `judge_run` accepts (with a `booted` line in front); for each step a fake that raises or returns a wrong value gives `failed_step` with that step's name and no later step; the secrets hold code, id and fingerprint; none of them is in the trace; `KeyboardInterrupt` passes through.
- [ ] **Step 2: Run, see them fail. Step 3: Implement** the steps as a table of small functions. **Step 4: Run, see them pass; complexity.**
- [ ] **Step 5: Emulator run:** `python3 spikes/otp-27/harness.py run`. Expected: 13 steps, `run: PASS`, exit 0, no container left. Then stop the app's sharing in the middle (`adb shell am force-stop` after the first session). Expected: `run: FAIL` with the step's name, exit 1, no container left. Interrupt a third run with Ctrl-C. Expected: no container and no Node process left.
- [ ] **Step 6: Commit** `chore(watch): run enrollment, push and acknowledgement end to end`.

### Task 8: Reliability and evidence (tasks.md 4.2)

**Files:** Modify `harness.py`, `otp27/reliability.py`; create `otp27/facts.py`, `tests/test_facts.py`, `evidence/*`.

**Interfaces (produces):** `measure(boots: int, runs: int, boot, play, write, clock) -> None` in `reliability.py`; `host() -> dict`, `tools(run) -> dict` and `apk(repo, path, run) -> dict` in `facts.py` (commit, `dirty` with the scope of design.md, SHA-256).

- [ ] **Step 1: Write the failing tests** for `measure`: 3 × 5 lines for good fakes; a failed run is recorded once and the next one starts; a failed boot writes its runs as failed at `booted`; the durations come from the injected clock.
- [ ] **Step 2: Run, see them fail. Step 3: Implement; `all` is `setup`, `build`, the judged run and `measure(3, 5)`. Step 4: Run, see them pass.**
- [ ] **Step 5: Commit the sources** `chore(watch): measure the reliability of the virtual setup`, so that the recorded commit exists.
- [ ] **Step 6: Record** from an empty cache folder: `python3 spikes/otp-27/harness.py all --accept-android-sdk-license --record`, as a background command (about 10 minutes after the downloads). Expected: `recorded`, `dirty` false. Then `… check`: PASS. Change one digit in `evidence/run.log`: `check` exits 1; restore it.
- [ ] **Step 7: Read every evidence file** for ids, codes, names and paths, then **commit** `chore(watch): record the virtual BLE evidence`.

A failed run in the measurement stays in the evidence. When its cause is a fault of the harness, fix that, commit, and record everything again; say so in the report.

### Task 9: README and report (tasks.md 5.1, 5.2)

**Files:** Create `spikes/otp-27/README.md`, `docs/otp-27-virtual-ble-harness.md`, `tests/test_report.py`.

- [ ] **Step 1: Write the failing test:** the set of journey names of `docs/gate-b/matrix.json` (row id after the second dot) equals the first column of the report's Gate B table, each with `yes`, `in part` or `physical`; the report's recommendation equals `summary.json`.
- [ ] **Step 2: Write the README:** prerequisites (Linux x86_64, KVM, Docker, Python 3.11, Node 22, the Android build tools of `BUILD.md`, 12 GB), the commands, the exit codes, the unit tests, the table of real and emulated layers, and what to do when `/dev/kvm`, Docker or an archive is missing.
- [ ] **Step 3: Write the report:** the recommendation and its rule; the acceptance criteria with links to evidence; the figures; the layers (real: app, Android stack above HCI, GATT, record and procedure PDUs, phone crypto, the client's production TypeScript engine; emulated: controller, radio, timing, power; absent: watch firmware, NimBLE, desktop host, Chrome); the findings of `brainstorm.md`; the limits; the Gate B table and the Gate C table; what a CI job would need; next steps.

  Starting point for Gate B, to be checked against the runbook's steps: `spake2-pairing`, `protected-pull`, `push`, `revocation` in part (phone side only; the rows name desktop systems); `fixture-retention-expiry` in part (left: the second pull after 150 s, the client eviction, the refused seed with the service stopped, the process restart); `hint-reconnect-fresh-keys` in part (fresh keys yes, platform hint no); `bluetooth-interruption` and `two-phone-lifecycle` physical, unless a run shows more; `locked-phone-20min` physical; all host, extension, connector, freeze, discard, offscreen and background rows physical. No row may read **yes** while its text demands a desktop.
- [ ] **Step 4: Follow the README** on a second cache folder up to a passing `run`. Expected: PASS.
- [ ] **Step 5: Run the unit tests** and `python3 spikes/otp-27/harness.py check`. **Commit** `docs: report the virtual BLE harness and its adoption`.

### Task 10: Repository checks (tasks.md 6.1)

- [ ] **Step 1:** `node .agents/harness/verify-gate/cli.mjs run turn-end`. Expected: PASS.
- [ ] **Step 2:** `git diff origin/master --stat -- rust protocol android web-extension native-bridge`. Expected: empty.
- [ ] **Step 3:** `python3 -m unittest scripts.tests.test_components` and `python3 scripts/components.py check`. Expected: PASS; `spikes/otp-27/` selects only `complexity`.
- [ ] **Step 4:** Run the harness unit tests, the client's type check and `harness.py check` once more. Expected: PASS.
