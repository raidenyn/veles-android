# Independent adjudication of the three rows that were run again

Frozen commit: `7a20d3a3787af340e8bce57b8a41d5201e8cd544`. The adjudicator is an AI agent (`agent-independent-adjudicator`)
other than the operator (`agent-operator`). It ran no case and touched no device; it worked from the stored records, the
source at the frozen commit and the private raw data. Run folders are below the folder of that commit. `adjudication.md`
covers the other rows; its faults D1 and D2 are the reason for these runs.

## Result

| Case | Run | Adjudication | Validator before | Validator after |
|---|---|---|---|---|
| `windows.A.scanning-hygiene` | `chrome-direct-2` | PASS | BLOCKED (adjudication missing) | PASS |
| `macos.A.scanning-hygiene` | `chrome-direct-2` | PASS | BLOCKED (adjudication missing) | PASS |
| `windows.A.error-service-denial` | `chrome-direct-2` | PASS, with statement | BLOCKED (adjudication and statement missing) | PASS |

D1 and D2 are gone in these records. The PASS of the validator covers form and consistency only. This is no release
approval and no gate pass.

## Common checks

- **Anchors.** Both have the expected SHA-256 (`50197932…`, `cb49d226…`). All 6884 file hashes equal the files of the frozen
  commit, no file is missing or extra, and the tree hash follows from them. The stored `cases.json` is the frozen one.
  The anchors were committed at 06:15:24 UTC, before the first attempt started (06:16:51 UTC).
- **Records.** `SHA256SUMS` holds in all three folders and in the private originals.
- **Redaction.** The published folders differ from the private originals in one capture each (the name list, replaced by its
  count and hash, both checked) and in the hashes and sizes that follow from it. Nothing else differs. The hashes of the
  originals in `redaction.md` are right.
- **Products.** The bridge hash before and after each run and the phone app hash equal `products.json`.
- **Tool tests.** The four test files that the tool change touched pass here (639 tests).

## What changed since `e563d26b`

`git diff` shows changes only in the test tool (`accdrv/lifecycle.py`, `accdrv/rig.py`, `physical-matrix.py`), its tests,
`matrix.json`, the evidence folder and two documents of the change. No source or build file of the bridge, the relay or the
Android apps changed, and `cases.json` is byte-equal.

| Product | Compared with `e563d26b` |
|---|---|
| Android app and test app | bit-identical |
| macOS bridge and radio program, before signing | bit-identical |
| macOS relay | bit-identical |
| macOS bridge and radio program, after signing | different; the unsigned inputs are equal, so signing made the difference |
| Windows bridge | **different hash**, same size (867840 bytes) |
| Windows relay | **different hash**; not used in these runs |

So "same source" is shown for Windows, "same binary" is not. A build stamp is a likely cause, but the binaries were not
available here to confirm it. The older Windows rows stay bound to the older binary.

## Scanning hygiene, Windows and macOS

**Was a scan alive during the checks? Yes.**

- The control scans ended first. Then a new Veles scan was started (`scan-4`, the host answered `started`), and it was not
  stopped before the checks. The order of the captures is `scan-during-hygiene`, `live-hygiene`, `scan-alive-after-hygiene`.
- After both samples no end of `scan-4` had been reported, and the host answered `stopped` to the stop request. That answer is
  decisive: the host gives it only for a scan that is started and not ended (`core.rs:752` and `core.rs:759`); for an ended
  scan it answers `unknown_handle`. On both platforms the bridge reports a scan that ends by itself.
- The checks took 6.0 s on Windows and 1.7 s on macOS, far below the 300 s limit of a scan.

**Are the observations real?**

- Two samples of the living bridge, 1 s apart: no window of any kind and no network endpoint. On Windows the process
  between Chrome and the bridge has one hidden console window, never a visible one, as the case allows.
- The endpoint query had to find a listening socket of the driver first, and the window query a known window of Chrome (on
  Windows also a hidden and a message-only one). A failed control blocks the run in the code.
- Windows files and registry: no write by the bridge's image, whose hash is that of `products.json`. macOS: nothing left in the
  compared places, no new or changed app registration.
- The phone was found by the Veles scan (one device). The unrelated advertiser was found by its own service and not by the
  Veles scan.

**Not shown**

- The captures have no times for the start and stop of `scan-4`. The order rests on the capture list and the code.
- That `scan-4` itself received an advertisement is not recorded. The scan with the same filter just before it did.
- The last window and endpoint check, in `observe_hygiene`, ran after the scan was stopped. The proof is the two samples.
- The measured values of the controls are not in the captures.
- Windows: the creation of an empty registry key is not seen. Three entries were requested but not written; they are not
  named, and files and registry show the same number.
- macOS: files are only compared before and after. 41 differences are not attributed to a process, and 277 protected folders
  were not compared; none of them is named after the bridge.

## Service held by another program, Windows

**Was the refusal real? Yes.** Phone A was connected and proven by bytes (`bind-2`), then let go. While another process held
its service, a connect by A's hint ended with `connect_failed`, class `access_denied`, `fatal`. A separate process got
`SharingViolation` for the same service after the bridge's error; the code demands the same value before it.

**Was recovery a connect to the held phone after the release? Yes.**

- The holder had ended at 06:20:25.47 UTC. The next action, up to 06:20:26.29, sent the same request with the same hint, and
  the host answered `connected`. The bridge process was the same one.
- `connected` means more than a radio link: the Windows bridge sends it only after it found the service, found both
  characteristics and switched notifications on (`winrt.rs`, `set_up_link`). A held service refuses this.

**Hygiene** is measured as above: no window, endpoint or write. The live samples were taken before the condition, as the case
orders. The bridge still lived at the end, so windows and endpoints were checked once more then.

**Statement.** The run shows how a deliberate hold is classified. It says nothing about the cause of any earlier
`AccessDenied` result.

**Not shown**

- No bytes were sent over the recovered connection, and the capture does not hold the identity of the phone. That it was phone
  A rests on the hint, which is A's Bluetooth address, and on the code.
- The first of the two native code reads is not stored; the code blocks the run when they differ.
- Phone B was connected first and stayed connected during the condition. The case neither needs nor forbids it.
- The host calls the error `fatal`, although the same request works after the release. The case asks only that the value is
  recorded.

## Earlier attempts at this commit

Each case had one attempt before, `BLOCKED` for a setup reason. None shows a product fault, so no bad result was replaced.

| Attempt | Recorded (UTC) | Reason |
|---|---|---|
| `windows.A.scanning-hygiene`, first | 06:17:15 | the write monitor was not connected; the scan and live checks gave the same result |
| `windows.A.error-service-denial`, first | 06:19:02 | the phone fixture's telemetry file was missing, before the condition |
| `macos.A.scanning-hygiene`, first | 06:21:35 | the phone fixture was not ready |

## Defects found

None changes a verdict.

- **Records.** The three blocked attempts are listed nowhere else in the repository; the design (D14) wants all runs listed.
  Add them to `earlier-runs.md` or the ledger.
- **`rig.py:635`.** The capture `unbound-connection-closed` of the service run again says "closed after binding failed". Binding
  had worked; the driver closed the link on purpose. `adjudication.md` already named this.
- **`rig.py:1304`.** `baseline-works` in the service run is a scan, which a held service does not affect. The real baseline is the
  connection with byte proof.
- **`rig.py:791` and `rig.py:1422`.** The captures would prove more with the times of the scan's start and stop, and with the
  redacted hint of the recovered connection.
- **Outdated text.** `matrix.json:94`, `:381` and `:414` and the ledger (`:22`, `:32` to `:42`, `:56`, `:61`) still say that the rows
  are open and are not run again. `matrix.json:8` still counts three open rows. The folder-wide `SHA256SUMS` does not list
  the new run folders yet.

## Proposed matrix

| Row | Status | Run | `not_shown` must name |
|---|---|---|---|
| `windows.A.scanning-hygiene` | PASS | `chrome-direct-2` | `audit_log_without_key_creation` |
| `windows.A.error-service-denial` | PASS | `chrome-direct-2` | `audit_log_without_key_creation`; no byte proof after the recovery |
| `macos.A.scanning-hygiene` | PASS | `chrome-direct-2` | `before_after_comparison` |

Each row needs its own `frozen_commit` (`7a20d3a3787af340e8bce57b8a41d5201e8cd544`), the anchor and `cases.json` of that folder,
and `adjudication-rerun.md` as its adjudication. The unconfirmed `chrome-direct-1` runs should stay named in the ledger.
