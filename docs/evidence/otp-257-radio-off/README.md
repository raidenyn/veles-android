# macOS: Bluetooth off and on with two phones

Issue #257, run on 2026-12-27. All four runs passed: after Bluetooth came back, both phones connected again on the same
native host process, without a click.

## Setup

| Item | Value |
|---|---|
| Mac | MacBookPro18,2, macOS 26.5.2 (25F84) |
| Phones | OnePlus 6T and OnePlus 10 Pro, both Android 15, installed OTP-23 test build of 2026-12-26 (its commit was not recorded) |
| Browser | Chrome for Testing 159.0.8154.112, a new profile |
| Host | built from `0d1b28b`, in the approved test bundle `me.nagaev.veles.debug`; designated requirement equal to the baseline |
| Host executable SHA-256 | before signing `42742e638f66d09ff4e6a489d95f522037fc194388f9d4c0e7f85e3ab97782de`, signed `40548afc3e3d0e2110404637092f2e61c31f4bf5ab4c4a0bc1bdba4462ac8404` |
| Extension | SHA-256 over the sorted `sha256sum` list of `web-extension/dist`: `4ba6bb347ff64297ba0c4a85852d2a9a03fea18f0c96a89c0725649b49a20729` |
| Tool | `npm run device-matrix`; its source hashes are in each `judgement.json` |

The radio was switched with `IOBluetoothPreferenceSetControllerPowerState`, by a small program in the same approved test
bundle, and stayed off for at least 10 s.

## Runs

`links`: both phones connected, radio off, radio on. `search`: the same with a pairing search open. Times are UTC, one per
phone, from `log.jsonl`.

| Run | Link ends at radio off | Connected again | Ports | Judgement |
|---|---|---|---|---|
| `links-1` | 03:41:27.241, 03:41:27.306 | 03:42:03.717, 03:42:03.768 | 1 | clean |
| `links-2` | 03:42:41.457, 03:42:42.328 | 03:43:17.751, 03:43:18.177 | 1 | clean |
| `search-1` | 03:43:40.948, 03:43:40.982 | 03:44:02.032, 03:44:02.576 | 1 | clean |
| `search-2` | 03:44:27.958, 03:44:28.053 | 03:44:49.222, 03:44:49.616 | 1 | clean |

- Both rows showed "Connected" about 5 s after the radio was read as on again.
- No `connect` was answered with `busy` or `already_connected`.
- While the radio was off, `connect` ended in `connect_failed` at `device_lookup`, and a search in `scan_failed` at
  `radio_off`. The first `connect` of each phone on a new page ends in the same `device_lookup` error before the radio is
  touched, and the next one succeeds.

The cases are in `cases/`. They take no picture: the tool refuses one while a phone is stored under the name "Phone",
because the headings of the page hold that word. `log.jsonl` records what the page showed.

## Runs that do not count

The driver failed in these, not the product. Their logs are in `invalid/`.

- `radio-switch-hung`: the first switch program ran outside the test bundle, so macOS asked for a Bluetooth permission for it
  and it hung. The radio stayed on.
- `second-tab`: a connector tab was still open, so the tool's new tab did not become ready.
- `picture-refused`: the picture step described above. The radio was turned on again by hand.

## Permission log

The `tccd` log from before the host started to the end of the runs holds the subject `me.nagaev.veles.debug` with its
access requests, no permission prompt for it and no grant written or removed. It holds one prompt, at 10:36:17 local time,
for the switch program that ran outside the bundle (`radio-switch-hung`).

## Measurements before the change

A probe on the same Mac with the same phones, before the code was written. Its raw logs were lost, except the last
one, so the table holds the lines read during that session:

| Case | Cycles | Observed |
|---|---|---|
| Two links up, power off | 2 | `didDisconnect` for one phone after 33 to 36 ms; 40 to 43 ms later the callback `poweredOff`, both peripherals `disconnected`; never a `didDisconnect` for the other phone |
| Connect pending to an absent device, power off | 2 | only the callback `poweredOff`; the peripheral then `disconnected`, also after power on |
| Connect to two present phones, power off about 60 ms later | 2 | one `didConnect`, then `poweredOff`; no `didDisconnect` for either; no `didConnect` by itself in 8 s after power on |
| `cancelPeripheralConnection` after power on, for what the power-off had ended | 5 | no callback in 4 to 5 s |
| `cancelPeripheralConnection` with the radio on | 5 | `didDisconnect` within 5 ms |

## Not measured

- Central states below powered-on other than `poweredOff`: resetting, unauthorized, unsupported and unknown.
- A phone that ends the link during service discovery.
- Radio off while a connect of this host is pending, with the final code. The probe above covers what CoreBluetooth does.
- A link with no observed release staying refused: shown by the unit tests, not on the Mac.
