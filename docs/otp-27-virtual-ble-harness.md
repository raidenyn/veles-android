# Virtual BLE end-to-end harness: results and adoption

**Recommendation: ADOPT**

Use the harness for watch-side development and for regression checks of the synthetic transport. It
never closes a gate. The rule, written before the recorded run: ADOPT when the judged run passes and
all of at least 15 measured runs over at least 3 boots pass; ADOPT WITH LIMITS when at least 13 of
every 15 do; otherwise DO NOT ADOPT.

The harness is in [`spikes/otp-27/`](../spikes/otp-27/README.md). No product code changed.

## Acceptance criteria

| Criterion | Result | Evidence |
| --- | --- | --- |
| Synthetic enrollment, one push and its acknowledgement cross the emulated link with all protocol checks passing | Met: 13 of 13 steps | [`run.log`](../spikes/otp-27/evidence/run.log), [`link.log`](../spikes/otp-27/evidence/link.log), [`phone.log`](../spikes/otp-27/evidence/phone.log) |
| Setup is documented well enough for a second machine | Documented. The recorded run started from an empty cache folder, on the same host: no second machine has run it | [README](../spikes/otp-27/README.md), [`summary.json`](../spikes/otp-27/evidence/summary.json) |
| The report says which Gate B and C criteria can adopt the harness | Met | The two tables below |

## Figures

Recorded on an AMD Ryzen 7 9800X3D (16 threads, 30 GiB, Ubuntu under WSL2) with emulator 37.3.10, the
API 36 system image and Bumble 0.0.236. [`reliability.log`](../spikes/otp-27/evidence/reliability.log)
holds every run.

| Measure | Value |
| --- | --- |
| Measured runs that passed | 15 of 15, over 3 boots |
| Boot, median (range) | 34.7 s (34.6 to 35.3) |
| Run including the app reset, median (range) | 32.2 s (32.0 to 37.1) |

`python3 spikes/otp-27/harness.py check` computes the verdict, the figures and the recommendation
again from the committed logs.

## What the run does

Sharing is switched on, the watch side connects, a wrong pairing code fails and stores no peer, the
code that the phone shows enrolls both sides with the same fingerprint, two full sessions open with
different prefixes (MTU 517, then 185), five seeded records are pulled (445 bytes in 3 fragments at
MTU 185), one scheduled push arrives and is acknowledged, the phone revokes the peer, and the next
reconnect is rejected with no protected record.

The "fixture code" is the code that the phone generates: the harness reads it from the debug screen.
Injecting a fixed code would need a product change.

## Real and emulated layers

| Layer | State |
| --- | --- |
| Veles app, sharing service, phone-side crypto, Android Bluetooth stack above HCI, GATT server | Real |
| Record and procedure PDUs, fragmentation | Real |
| Watch protocol side | The client's production TypeScript engine, not watch code |
| Watch radio side | A scripted Bumble central |
| Bluetooth controller, radio, timing, power | Emulated: netsim, on the host's clock |
| Watch firmware, its NimBLE stack and on-chip crypto, desktop host, Chrome | Absent |

## Findings

- The emulator runs headless in a container with KVM and no network. The host user need not be in
  the `kvm` group.
- The phone allows 5 pairing attempts in 300 s and 5 fresh points in 60 s, counted in its process.
  Each run starts from cleared app data.
- The phone ends the link itself after a wrong code and after enrollment. An earlier recording,
  made before the app's [link release](otp-06-transport.md#link-release-208), showed the link
  staying up until the watch side disconnected. A client must handle either side ending it.
- The phone sends an unprompted `phone_policy_state` record when a session opens. A client must open
  every record in order.
- A central that dies without disconnecting leaves the link up until the supervision timeout, and a
  reconnect from the same address can fail. Each link process uses a new random address.
- At MTU 517 every record of this run fits one fragment. Fragmentation is covered only because the
  second session asks for 185.

## Limits

- One host, one emulator image, one phone. Other Android versions and vendor Bluetooth stacks are not
  covered.
- The virtual link has no loss, interference or range.
- The pull does not acknowledge the pulled records or pull twice, the seeded lifetimes are all 600 s,
  and no malformed record is sent.
- A later change to the extension's scripted client or to the debug screen's texts breaks the harness
  at its next run, not before: CI does not run it.

## Gate B

The classes are **yes** (observed here, or in the same code path), **in part** (what is left is named)
and **physical**. The harness fills no row of [`gate-b/matrix.json`](gate-b/matrix.json): those rows
are physical ([runbook](otp-12-gate-b-runbook.md)). Every desktop row also needs the real host and
Chrome, so none reads yes.

| Journey | Harness | Observed here, or left |
| --- | --- | --- |
| `host-missing-recovery` | physical | There is no desktop host |
| `host-incompatible-recovery` | physical | There is no desktop host |
| `extension-search` | physical | There is no extension |
| `spake2-pairing` | in part | Phone and engine reach `active` with the same fingerprint. Left: Chrome, the transcript prefixes and the session classes of enrollment |
| `hint-reconnect-fresh-keys` | in part | A full reconnect with a new session prefix. Left: the platform hint, the phone restart, the desktop |
| `protected-pull` | in part | Five seeded records decoded with the same ids. Left: staggered lifetimes, acknowledgements and a second pull, the malformed record, the desktop |
| `push` | in part | Scheduled push received and acknowledged. Left: the eviction rule, the connector, the desktop |
| `background-delivery` | physical | Needs the real browser in the background |
| `offscreen-copy` | physical | Needs the real browser and clipboard |
| `forced-freeze` | physical | Needs the real browser |
| `forced-discard` | physical | Needs the real browser |
| `connector-closure` | physical | There is no connector |
| `connector-restart` | physical | There is no connector |
| `host-closure` | physical | There is no desktop host |
| `host-restart` | physical | There is no desktop host |
| `revocation` | in part | The revoked peer's reconnect is rejected. Left: an open session ending, the second peer, the desktop's offline record |
| `bluetooth-interruption` | physical | Not run here; the radio's behaviour is the point |
| `two-phone-lifecycle` | physical | One phone only |
| `locked-phone-20min` | physical | Lock, task removal and power management on a real phone |
| `fixture-retention-expiry` | in part | A seed and a pull of five records. Left: the lifetimes, the second pull after 150 s, the client eviction, the refused seed with the service stopped, the process restart |

## Gate C

| RFC criterion | Harness | Observed here, or left |
| --- | --- | --- |
| Buffer capacity, expiry, deduplication and delivery policies | in part | Five seeded records and one push. Left: capacity, expiry, deduplication, the policies |
| The locked-phone scenario with the event at minute 20 | physical | Lock state and power management of a real phone |
| Protected pull, push, acknowledgement and reconnect | yes | For the automated part, with the limits above; the physical tests remain |
| Multiple phones and computers with independent failures | physical | One phone, one client |
| Process lifecycle, Bluetooth interruption, permission loss, host failures, stale hints, revocation, storage loss | in part | Revocation by the phone. Left: everything else |
| Manual and automatic copy semantics and visible failures | physical | No browser |
| Fuzzing and property tests of decoder, fragmentation, state machine, JNI and WASM | physical | Not this harness's job; host tests of these need no device |
| Proof that no sensitive value enters logs, storage, backups, sync, content scripts or artifacts | physical | Only the harness's own evidence is checked |

## What a CI job would need

A runner with KVM and Docker, the Android build tools, about 12 GB of disk with the downloads cached
under the pinned SHA-256s, and a recorded acceptance of the Android SDK licence by the owner. After
the first download one job takes the build plus about two minutes for `run`.

## Next steps

- Use `run` while the watch firmware is written: replace the scripted watch side with the firmware's
  protocol code behind the same step protocol.
- Extend the pull with acknowledgements, staggered lifetimes and a malformed record, and add a
  Bluetooth off and on step, before counting any of these as covered.
- Decide separately whether CI runs the harness.
