# Independent adjudication of the native bridge acceptance runs

Frozen commit: `e563d26bb1814b8d4f387d6adbe4d0f7f09c479b`. The adjudicator is an AI agent (`agent-independent-adjudicator`)
other than the operator (`agent-operator`). It ran no case and touched no device; it worked only from the stored records,
the source at the frozen commit and the private raw data. Each PASS or PARTIAL is bound to the SHA-256 of the run's
`run.json` in that folder's `adjudication.json`.

## Result

| Verdict | Runs |
|---|---|
| PASS | 22 |
| PARTIAL (Chrome run of an abrupt-end row; the relay run supplies the pipe record) | 6 |
| Not confirmed: no `adjudication.json`, new run needed | 3 |
| FAIL as recorded | 1 |
| BLOCKED as recorded | 1 |
| Total | 33 |

**Three runs marked `MEASURED` are not confirmed:** `A.scanning-hygiene` on both platforms and `A.error-service-denial` on
Windows. No product fault was seen in them. The driver did not carry out what the case describes (D1, D2 below).
A record was not written for them, because `PARTIAL` is not allowed for these cases and `FAIL` would say that the
product failed. The validator therefore keeps them at `BLOCKED` with `adjudication_missing`.

## Verdict per run

The last column is the validator's verdict after the adjudication records were written.

| Case | Run | Adjudication | Validator |
|---|---|---|---|
| `windows.none.direct-eof-clean` | `chrome-direct-1` | PASS | PASS |
| `windows.none.direct-eof-truncated` | `chrome-direct-1` | PASS | PASS |
| `windows.none.ready-hygiene` | `chrome-direct-1` | PASS | PASS |
| `windows.A.scanning-hygiene` | `chrome-direct-1` | not confirmed (D1) | BLOCKED |
| `windows.AB.transfer-boundaries` | `chrome-direct-1` | PASS | PASS |
| `windows.AB.transfer-boundaries` | `chrome-direct-no-monitor` | none: BLOCKED as recorded | BLOCKED |
| `windows.AB.teardown-hygiene` | `chrome-direct-1` | PASS | PASS |
| `windows.AB.lifecycle-explicit-shutdown` | `chrome-direct-1` | none: FAIL as recorded | FAIL |
| `windows.AB.lifecycle-explicit-shutdown` | `chrome-direct-2` | PASS | PASS |
| `windows.AB.lifecycle-port-disconnect` | `chrome-direct-1` | PARTIAL | PARTIAL |
| `windows.AB.lifecycle-port-disconnect` | `relay-1` | PASS | PASS |
| `windows.AB.lifecycle-tab-close` | `chrome-direct-1` | PARTIAL | PARTIAL |
| `windows.AB.lifecycle-tab-close` | `relay-1` | PASS | PASS |
| `windows.AB.lifecycle-pipe-closure` | `chrome-direct-1` | PARTIAL | PARTIAL |
| `windows.AB.lifecycle-pipe-closure` | `relay-1` | PASS | PASS |
| `windows.AB.per-phone-failure` | `chrome-direct-1` | PASS | PASS |
| `windows.A.error-radio-off` | `chrome-direct-1` | PASS, with statement | PASS |
| `windows.A.error-service-denial` | `chrome-direct-1` | not confirmed (D2) | BLOCKED |
| `macos.none.direct-eof-clean` | `chrome-direct-1` | PASS | PASS |
| `macos.none.direct-eof-truncated` | `chrome-direct-1` | PASS | PASS |
| `macos.none.ready-hygiene` | `chrome-direct-1` | PASS | PASS |
| `macos.A.scanning-hygiene` | `chrome-direct-1` | not confirmed (D1) | BLOCKED |
| `macos.AB.transfer-boundaries` | `chrome-direct-1` | PASS | PASS |
| `macos.AB.teardown-hygiene` | `chrome-direct-1` | PASS | PASS |
| `macos.AB.lifecycle-explicit-shutdown` | `chrome-direct-1` | PASS | PASS |
| `macos.AB.lifecycle-port-disconnect` | `chrome-direct-1` | PARTIAL | PARTIAL |
| `macos.AB.lifecycle-port-disconnect` | `relay-1` | PASS | PASS |
| `macos.AB.lifecycle-tab-close` | `chrome-direct-1` | PARTIAL | PARTIAL |
| `macos.AB.lifecycle-tab-close` | `relay-1` | PASS | PASS |
| `macos.AB.lifecycle-pipe-closure` | `chrome-direct-1` | PARTIAL | PARTIAL |
| `macos.AB.lifecycle-pipe-closure` | `relay-1` | PASS | PASS |
| `macos.AB.per-phone-failure` | `chrome-direct-1` | PASS | PASS |
| `macos.A.error-radio-off` | `chrome-direct-1` | PASS, with statement | PASS |

## What was checked

**All runs**

- `SHA256SUMS` holds in all 33 folders, before and after the adjudication. The published folders are byte-equal to the
  private records.
- Both anchors: all 6123 file hashes and the tree hash equal the frozen commit. The stored `cases.json` is the frozen one.
- The bridge binary hash before and after each run, the relay hash and the phone app hash equal `products.json`.
- The anchors were committed before the first run.

**Order and times** (clock offsets applied)

| Claim | Found |
|---|---|
| Bytes proven before the trigger | 2.4 to 8.6 s before it; clock uncertainty at most 60 ms |
| Links released within 30 s after the trigger | Windows 3.12 to 3.31 s; macOS 7 to 127 ms |
| Output closed after the trigger (relay runs) | Windows 13 to 34 ms; macOS 2 to 19 ms |
| Bridge process gone | Windows within 356 to 481 ms; macOS within 78 to 190 ms |
| Relay runs: exit and output | exit code 0, 14 whole frames, no left-over byte, last frame `message` |

**By case**

- Explicit shutdown: two 4096-byte sends and the shutdown were posted in one page step. The pending request got
  `internal`/`shutdown` from the host before `shutdown_complete`.
- Per-phone failure: phone A's link was ended while a request to it was pending. That request ended with `link_lost` from the
  host. Phone B stayed connected and received new bytes.
- Port disconnect: after the port was opened again, the old scan, connection and device handles were refused with
  `unknown_handle`.
- Transfers: 1, 507, 508, 509, 1016, 4095 and 4096 bytes arrived on both phones with equal digests. 0 bytes and more than 4096
  bytes were refused with no write.
- Radio off: `scan_failed`, class `radio_off`, retryable; the operating system reported the radio as off at that time. A new
  scan worked after the radio was on again. A scan is what had failed, so this is a valid test of recovery.
- Service held (Windows): `connect_failed`, class `access_denied`, fatal, while another process held the service. This part
  is confirmed.
- Direct end of input: exit code 0 for a clean end and 2 for a truncated one, on both platforms.
- Statement for the two radio-off runs: they say nothing about the cause of any earlier `AccessDenied` result.
- macOS permission log: 72 request records for the test app; no line that shows a prompt, an access update or a deletion.

## Claims that are not confirmed

Line numbers of code are those of the frozen commit, those of documents are of
`b1cdee71`. `rig.py`, `lifecycle.py`, `macdiff.py` and `runner.py` are in `native-bridge/host/scripts/accdrv/`.

### Need a new run, and a lower result until then

**D1. `scanning-hygiene`, both platforms: no scan was active during the hygiene check.** The case says "hygiene observations
while scanning" and `active_scans: true`. `_control_scans` (`rig.py:774`) stops the case's scan, and `_scan_for`
(`rig.py:757`) stops each control scan, the Veles scan included. Nothing starts a scan again before `observe_live_hygiene`
(`lifecycle.py:191`). So windows and network endpoints were sampled on an idle bridge. The captures do not say this. The
observation of file and registry writes does cover the time of the scans. The teardown, lifecycle and radio-off runs
sampled a bridge with an active scan and found nothing, but they are other cases.
Fix: leave a scan running, or start one after the control, record its state, and run both cases again.

**D2. `windows.A.error-service-denial`: recovery is not shown.** What failed was a connection. After the service was released,
`fresh_request_after_restore` (`rig.py:1389`) only starts a new scan. A scan does not use the held service and was not
tried while the service was held, so its success proves nothing about recovery. The control
`condition_restored_verified` shows only that the holding process ended.
Fix: connect to phone A again after the release, best with a byte proof, and run the case again.

### Lower the ledger, no other run needed

- `ledger.md:21` (scanning, both platforms) and `ledger.md:31` (service held, Windows) say `R`. They are open until the new
  runs. `ledger.md:47` and `ledger.md:52` rely on them and are open for the same parts.
- `ledger.md:13` gives 05:15:02 UTC as the start of the permission log. The first record in the stored log is 05:15:10, so
  the first 8 seconds are not shown. The log also has no result lines: "no prompt" means that no prompt line was found.
- The design asks the ledger to name any difference between the transfer case with and without the write monitor. The ledger
  gives no result. The records show 14.7 s with and 15.1 s without, so no slowdown is visible.

### Corrections of text

- `retained/README.md:19` and `:20`: both Windows hashes have 63 characters; the last one is missing. Correct:
  `34b53c652039ee21f67e487bb45caad3376f1d5eb0f80a7905942b9bfbcc34d5` (clean) and
  `691632db1da48e276d87452db8b43a8ddc89a176d1302955c3843307fdd4eb58` (truncated).
- `earlier-runs.md:3` also announces the runs of the superseded frozen commit, but every row is in the group `trial`. The
  private folder of that commit is an identical copy of the trial records, so no run is missing; the text should say so.

### Weak points of the driver that change no verdict

- `macdiff.py:173`: the relay folder is watched only if it exists, but `runner.py:286` starts the watch before
  `runner.py:288` makes the folder. In the macOS relay runs the bridge's working folder was therefore not compared. It is
  inside the test folder, so the claim about writes outside the test folders stands.
- `rig.py:1284`: in the radio-off runs the "works before" capture is a fixed text taken from the driver's state, not a new
  measurement. The earlier scan reply and byte proof support it. The end of the old scan and link at radio off is checked in
  code (`rig.py:1308`) but not captured.
- `rig.py:1216`: the capture of the per-phone runs names the wrong source for phone A's link end; Android's own link record
  was used.
- `rig.py:635`: in the service-held run the note says that the link was closed "after binding failed". The driver closed it
  on purpose.
- The positive controls of the window, endpoint, write and advertiser checks block a run when they fail, and trial runs show
  that this works. Their measured values are not in the captures, so here they rest on the code.

## What is not shown

- **Outcome of requests at an abrupt end.** For port disconnect, tab close and pipe closure the state of the pending request
  stays unknown, as the design says. That the scan was still active in the Chrome runs is inferred: no stop was sent.
- **Exact order on macOS.** Some links ended so soon after the trigger that the gap is within the clock uncertainty, for example
  7 ± 55 ms. The phones still held the link in the last sample before the trigger.
- **Registry (Windows).** The creation of an empty key is not seen (accepted by the owner).
- **Files and LaunchServices (macOS).** Only a comparison before and after, so a write that was undone in between is not seen
  (accepted by the owner). Each run lists 18 to 88 differences that are not attributed to a process.
- **Requested but not written.** The complete Windows Chrome runs, except ready, count three such entries
  without naming them, and show the same total for files and for the registry.
- **Refused sizes** were tried on phone A only.
- **Same phones on both platforms.** The identity hashes use a different private key on each platform, so the records cannot
  prove it.
- **The failed explicit-shutdown run.** Phone B could not be connected (`connect_failed`, `unreachable`) before the shutdown
  began. The cause is unknown. The second run does not explain it.
- **Not checkable from here:** that the old archives on the PC and the Mac are unchanged and in place.

## Proposed matrix

| Row | Status | Runs or reason |
|---|---|---|
| `windows.none.direct-eof-clean` | PASS | `chrome-direct-1` |
| `windows.none.direct-eof-truncated` | PASS | `chrome-direct-1` |
| `windows.none.ready-hygiene` | PASS | `chrome-direct-1` |
| `windows.A.scanning-hygiene` | **BLOCKED** | D1: windows and endpoints were not checked during a scan; new run needed |
| `windows.AB.transfer-boundaries` | PASS | `chrome-direct-1` |
| `windows.AB.teardown-hygiene` | PASS | `chrome-direct-1` |
| `windows.AB.lifecycle-explicit-shutdown` | PASS | `chrome-direct-2`; name the failed `chrome-direct-1` beside it |
| `windows.AB.lifecycle-port-disconnect` | PASS | `relay-1` with `chrome-direct-1` (PARTIAL) |
| `windows.AB.lifecycle-tab-close` | PASS | `relay-1` with `chrome-direct-1` (PARTIAL) |
| `windows.AB.lifecycle-pipe-closure` | PASS | `relay-1` with `chrome-direct-1` (PARTIAL) |
| `windows.AB.per-phone-failure` | PASS | `chrome-direct-1` |
| `windows.A.error-radio-off` | PASS | `chrome-direct-1` |
| `windows.A.error-no-adapter` | EXCEPTION | owner; no run |
| `windows.A.error-service-denial` | **BLOCKED** | D2: recovery was not tested with a new connection; new run needed |
| `macos.none.direct-eof-clean` | PASS | `chrome-direct-1` |
| `macos.none.direct-eof-truncated` | PASS | `chrome-direct-1` |
| `macos.none.ready-hygiene` | PASS | `chrome-direct-1` |
| `macos.A.scanning-hygiene` | **BLOCKED** | D1: windows and endpoints were not checked during a scan; new run needed |
| `macos.AB.transfer-boundaries` | PASS | `chrome-direct-1` |
| `macos.AB.teardown-hygiene` | PASS | `chrome-direct-1` |
| `macos.AB.lifecycle-explicit-shutdown` | PASS | `chrome-direct-1` |
| `macos.AB.lifecycle-port-disconnect` | PASS | `relay-1` with `chrome-direct-1` (PARTIAL) |
| `macos.AB.lifecycle-tab-close` | PASS | `relay-1` with `chrome-direct-1` (PARTIAL) |
| `macos.AB.lifecycle-pipe-closure` | PASS | `relay-1` with `chrome-direct-1` (PARTIAL) |
| `macos.AB.per-phone-failure` | PASS | `chrome-direct-1` |
| `macos.A.error-radio-off` | PASS | `chrome-direct-1` |
| `macos.A.error-no-adapter` | EXCEPTION | owner; no run |
| `macos.A.error-service-denial` | EXCEPTION | owner; no run |

`not_shown` of the Windows Chrome rows must name `audit_log_without_key_creation`; that of the macOS Chrome rows must name
`before_after_comparison`. While rows are `BLOCKED`, the acceptance as a whole stays open.
