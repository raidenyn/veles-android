# Native bridge acceptance: ledger

One line for each checkbox of issue #125 and platform. Frozen commit: `e563d26bb1814b8d4f387d6adbe4d0f7f09c479b`; runs of
2026-12-28. Three rows were run again the same day at `7a20d3a3787af340e8bce57b8a41d5201e8cd544` (see "Rows run again").
Run folders are below `e563d26bb1814b8d4f387d6adbe4d0f7f09c479b/`, those of the three rows below `7a20d3a3787af340e8bce57b8a41d5201e8cd544/`; names of installed software are hidden in them,
see `redaction.md`. Results: `PASS`, `PARTIAL` (a run without
the relay, where Chrome hides the bridge's last output), `FAIL`, `EXCEPTION`, `REUSED`, `FIXED`, `RETIRED`, `LINKED`
(belongs to #89 or #103). No result here is a release approval or a gate pass.

## Where it ran

- Windows 11 PC, Chrome, built-in Bluetooth adapter; macOS 26 MacBook, Chrome, the signed test bundle
  `me.nagaev.veles.debug`. Two physical phones (A and B), both with the Android fixture of the frozen commit.
- Binary, app and signer hashes: `products.json`. Source anchor of each platform: `anchor-<platform>.json`.
- macOS permission log of the whole session (from 05:15:10 UTC): 72 request records for the test app; no prompt line and no
  line of a grant written or deleted was found. The raw log stays private.

## Case rows

| Item of the issue | Windows | macOS | Evidence | Not shown |
|---|---|---|---|---|
| `none.ready-hygiene` | `PASS` | `PASS` | `*.none.ready-hygiene/` | H |
| `A.scanning-hygiene` | `PASS` | `PASS` | `*.A.scanning-hygiene/` | H |
| `AB.transfer-boundaries` | `PASS` | `PASS` | `*.AB.transfer-boundaries/` | H |
| `AB.teardown-hygiene` | `PASS` | `PASS` | `*.AB.teardown-hygiene/` | H |
| `AB.lifecycle-port-disconnect` | `PASS` (relay) and `PARTIAL` (direct) | `PASS` (relay) and `PARTIAL` (direct) | `*.AB.lifecycle-port-disconnect/` (relay and direct) | H; A |
| `AB.lifecycle-tab-close` | `PASS` (relay) and `PARTIAL` (direct) | `PASS` (relay) and `PARTIAL` (direct) | `*.AB.lifecycle-tab-close/` (relay and direct) | H; A |
| `AB.lifecycle-pipe-closure` | `PASS` (relay) and `PARTIAL` (direct) | `PASS` (relay) and `PARTIAL` (direct) | `*.AB.lifecycle-pipe-closure/` (relay and direct) | H; A |
| `AB.lifecycle-explicit-shutdown` | `PASS` | `PASS` | `*.AB.lifecycle-explicit-shutdown/` | H; C |
| `AB.per-phone-failure` | `PASS` | `PASS` | `*.AB.per-phone-failure/` | H |
| `A.error-radio-off` | `PASS` | `PASS` | `*.A.error-radio-off/` | H |
| `A.error-no-adapter` | `EXCEPTION` | `EXCEPTION` | owner, 2026-12-27 | the bridge's answer on a computer without an adapter |
| `A.error-service-denial` | `PASS` | `EXCEPTION` | `windows.A.error-service-denial/`; owner, 2026-12-27 | macOS: the answer while another program holds the service |

Results are those of the adjudications (`adjudication.md`, and `adjudication-rerun.md` for the three rows), and the matrix
holds them.

## Rows run again

The first adjudication did not confirm three rows, and they were run again after a fix of the test tool (owner, 2026-12-28):

- `A.scanning-hygiene`, both platforms: the tool had stopped the scan before the window and endpoint checks. It now keeps a
  scan running through them and records that the scan had not ended.
- `A.error-service-denial`, Windows: after the release the tool had only started a scan, which the held service never
  affects. It now connects to the held phone again.

The new frozen commit is `7a20d3a3787af340e8bce57b8a41d5201e8cd544`. Between the two commits, what builds the bridge, the relay and the Android
apps did not change, and `cases.json` is the same, so the other rows keep their runs at the first commit. The apps, the Mac relay
and the unsigned Mac bridge are bit-identical. The signed Mac programs and the Windows bridge and relay are not; for
Windows only the same source is shown. Three earlier attempts at the new commit ended `BLOCKED` by mistakes in the setup
(see `earlier-runs.md`). The unconfirmed runs stay as `chrome-direct-1` in the folder of the first commit.
`c1ad132e` changed the driver after both commits: the write-counter control of `AB.transfer-boundaries` can no longer equal a
1 byte record of the case. The old control could only fail a good run, so the stored runs of that case hold.
The macOS permission log of the rerun holds 3 request records for the test app and no prompt or grant line.

- H, hygiene. Windows: the creation of an empty registry key is not seen (the audit log records no event for it).
  macOS: files and registrations are compared before and after, so a write that was undone in between is not seen, and
  folders that macOS protects are skipped and listed in each capture.
- A, abrupt end: the outcome of each pending request is unknown. `port_closed` made by the page is not a cancellation by
  the host. A direct run does not show the bridge's last output; the relay run does not show Chrome's own pipes.
- C: one Windows run of this case failed before the shutdown, because phone B did not connect (`connect_failed`, stage
  `unreachable`). It is kept as `chrome-direct-1`; `chrome-direct-2` is the measured run. The cause is not explained.

## Lifecycle, transfer and recovery

| Item of the issue | Result | Evidence | Not shown |
|---|---|---|---|
| Ready, scanning, two-phone transfer and teardown; no window, endpoint or side effect | `PASS` | the four rows above | H |
| Four lifecycle triggers, each separately with an active scan and two links | `PASS` / `PARTIAL` | the four lifecycle rows | A |
| Abrupt-end rule: pending outcomes unknown; explicit shutdown and per-phone failure correlated | `PASS` | lifecycle and per-phone rows; rule `AB.*` in `cases.json` | A |
| Stale handles, fresh generations, per-phone queue isolation, cancellation while pending | `PASS` | per-phone row; queue isolation also `native-bridge/host/tests/queues.rs` | isolation under load is shown by the host's tests, not by a physical run |
| Size boundaries 0, minimum, chunk edges, 4096, 4097, 5120; rejected records cause no GATT write | `PASS` | transfer-boundaries row | capacity is the fixture's MTU, not CoreBluetooth's write size |
| Radio off, missing adapter, held service, recovery with new requests | radio off and held service `PASS`; `EXCEPTION` | error rows | see the two exceptions; a privacy-policy denial was not tried |
| Publish the four direct EOF records | `REUSED` | `retained/README.md`; rerun at the frozen commit in `*.none.direct-eof-*/` | the old records show no Chrome or phone behaviour |

## Observation tooling

| Item of the issue | Result | Evidence |
|---|---|---|
| Phone rig, CLI injection, source/APK/signing binding, clocks, capacity and write probes, pending control, last output | `FIXED` | `35cc5b11`, `9576b038`, `b0ca7c2e`, `9baed09c`; `test_rig.py`, `test_relay.py` |
| Windows window census, wrapper and endpoint observations | `FIXED` | `b4036314`; `test_driver.py` |
| macOS window, endpoint, file and LaunchServices observations; no TCC reset or new identity | `FIXED` | `b4036314`, `5eebb8f6`, `b65c882a`; `test_macdiff.py` |
| Lifecycle and error cases execute their hygiene actions | `FIXED` | `601570e9`; `test_all_cases.py` |
| Modern ETW left registry roots unobserved | `RETIRED` | replaced by the Windows audit log (`04cea40a`, `c858325b`, `18a671dc`, `8872923d`) |
| Dual capture: 64 MB cap, 1,250 lost events, 33 lost buffers, no pointer overlap | `RETIRED` | the capture stays a failed one; archive digest below |
| Select an observation method with zero loss; no ProcMon | `FIXED` | audit log with loss checks (events 1101 and 1102 block); ProcMon was not used |
| tracerpt timestamp suffixes were inconsistent | `RETIRED` | finding of the retired tools: their evaluator read the header QPC of the same ETL with its frequency and checked it against kernel UTC. No time of the old captures is normalized here |
| Promote or retire the experimental tracing tools | `RETIRED` | none is in the repository; none is relied on |

## Review findings carried forward

| Item of the issue | Result | Evidence |
|---|---|---|
| Write all bytes; read back the manifest Chrome reads | `FIXED` | `05676472`; `test_files.py` |
| Refuse `--parent-window` outside Windows | `FIXED` | `e2b531d4`; `tests/process.rs`, `host.rs` unit tests |
| Tracing-tool hardening (handle list, sample provenance, publication, documentation) | `RETIRED` | with the tools |

## Evidence and closure

| Item of the issue | Result | Evidence |
|---|---|---|
| Keep all earlier attempts and adjudications | partly `FAIL` | runs of this change: `earlier-runs.md`, `no-monitor` and `chrome-direct-1` folders. Old archives: digests below; they stay where they are, unchanged and unpublished. See "Not shown" below |
| Each new verdict binds source, binaries, identities, context, actions, phones, codes, captures, checksums | `PASS` | each `run.json`, `SHA256SUMS`, the anchors and `products.json` |
| Independent adjudication and the validator with the external anchor | `PASS` | `adjudication.md`, `adjudication-rerun.md`, `adjudication.json` in the run folders |
| Reconcile the matrix and the narrative | `PASS` | `native-bridge/host/acceptance/matrix.json` |
| Revalidate on the installed signed candidate; distribution identity, install and packaging | `LINKED` | #89, #103. Not done here. #103 gets the short repeat on the signed, installed version |
| Ledger and owner decision before #103 closes | accepted by the owner, 2026-12-28 | this file; `matrix.json` (`owner_decision`) |

## Old evidence, cited with its own scope

- Protected transport and drop-in setup: `../otp07-follow-up/`, `../otp-259-drop-in-setup/`. Radio off on the phone side:
  `../otp-257-radio-off/`. None of them is a run of this acceptance, and none fills a row.
- The exploratory exchanges named in the issue (228/228, 114/114, 16 two-link exchanges) keep their own scope. They are
  not repeated here and do not fill a row. Missing replies of the older investigation are not all explained.

`../../gate-c/matrix.json` names issue #125 as the owner of the last output byte and the pipe closure. It is unchanged; the
lifecycle rows above are those results: a relay run shows both, a direct run does not.

## Archive digests of the issue

| Archive | SHA-256 | Exists on 2026-12-28 |
|---|---|---|
| macOS direct EOF | `a279242fa77db350956157d9145bfd4cc337da14c50336f55d29f7af605492a9` | yes, on the Mac; records published in `retained/` |
| Windows corrected direct EOF | `7d1334d170a5fb4ccfd81bd33b3ef8c5d284a188a8cc252d5f9688fc93d793c5` | yes, on the PC; records published in `retained/` |
| Windows modern positive controls | `bd0328ed683ebd4003e66c27760cdd396621ba77658ee16f6526956ce4dc5c71` | yes, on the PC, private |
| Windows dual capability (blocked, lossy) | `aaa1d738ecfca0cd19f6a7c499b00a544b27364d95e41f0661639606f9272a90` | yes, on the PC, private |

The PC's evidence folder also holds the other attempts named in the issue (invalid anchors, newline and hash failures,
observer runs, setup runs). Nothing there was changed or removed.

## Transfer with and without the Windows write monitor

`windows.AB.transfer-boundaries` took 14.7 s in one run and 15.1 s in the other; no slowdown by the monitor is visible.
The run without the monitor stays `BLOCKED`, as expected: it measured no writes.

## Weak points of the test tool that change no result

Named by the adjudication: in the macOS relay runs the bridge's working folder is not compared; the "works before" capture
of the radio-off runs is fixed text; the end of the old scan and link at radio off is checked but not captured; two
captures carry a wrong source or note; the measured results of the hygiene controls are not stored.

## Not shown

- The old failed attempts and adjudications were not reviewed for publication and are not in the repository.
- The ignored workspace of the earlier implementation was not searched for further evidence.
- Nothing above covers a signed or installed release candidate.
