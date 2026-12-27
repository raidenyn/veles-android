# macOS: the phone ends the link while the host sets it up

Issue #259, measured on 2026-12-27. Before the change, a phone that ended the link during setup stayed refused as
`already_connected` until the host restarted, and the host exited with 1. After the change the next `connect` reaches the
phone again and the host exits with 0.

## Setup

| Item | Value |
|---|---|
| Mac | MacBookPro18,2, macOS 26.5.2 (25F84) |
| Phone | OnePlus 6T, Android 15 (LineageOS) |
| Host | built from `b6a78a6`, in the approved test bundle `me.nagaev.veles.debug`; designated requirement equal to the baseline, the earlier Bluetooth grant was used |
| Phone app | a throwaway peripheral with the Veles service, `tools/Main.java`, removed after the runs |
| Driver | `tools/host-driver.swift` starts the real host and speaks its Native Messaging protocol; no browser |

`traced` runs use the same host with print lines at the CoreBluetooth callbacks and the release (`tools/trace.diff`).
`callback-probe.swift` is a small central without the host. The first column of each log is time: seconds in `before/host`,
milliseconds in `before/callbacks`.

## The real host, before the change

| Log | Host | How the phone ended the link | First `connect` | Next `connect` | Exit |
|---|---|---|---|---|---|
| `crash1` | traced | its Bluetooth process crashed during characteristic discovery | `gatt_profile` | `busy`, `already_connected` | 1 |
| `sub1` | unchanged | server cancelled the link while the subscribe request had no answer | `subscribe` | `busy`, `already_connected`, 3 of 3 | 1 |
| `sub2` | unchanged | the same | `subscribe` | `busy`, `already_connected` | 1 |
| `tsub1` | traced | the same | `subscribe` | not tried | 1 |
| `disc1`, `disc2` | unchanged | Bluetooth switched off during characteristic discovery | `gatt_profile` | connected | 0 |
| `tdisc1` | traced | the same | `gatt_profile` | not tried | 0 |

- **Refused (`crash1`, `tsub1`):** `didDisconnectPeripheral` comes with an error (`CBErrorDomain` 6 or 7). It fails the step, and
  the release starts after it. The release asks for a disconnect, macOS does not answer, and after 3 s the release counts as
  not observed.
- **Not refused (`tdisc1`):** the phone removes its services first. `didModifyServices` fails the step while the link still
  stands, the host's own disconnect is answered within 10 ms, and the release is observed. The phone's log gave
  the reason `0x13` (ended by the other side) in `disc2` and `tdisc1`, and `0x16` (ended by the phone) in `tsub1`. These lines
  were read during the session; the phone's log was not kept.

`crash2` does not count: Android ignored the second crash request, and the phone connected.

## The callbacks alone

| Log | Cycles | Observed |
|---|---|---|
| `drop300`, `during`, `during2` | 4, 3, 3 | the phone ends an idle link: one `didDisconnectPeripheral` with `CBErrorDomain` 7; a cancel after it gets no callback in 3.2 to 4 s |
| `btoff1` | 1 | the phone ends the link during characteristic discovery: `didDisconnectPeripheral` with error 7 and no `didDiscoverCharacteristics`; a cancel after it gets no callback in 3.2 s |
| `double` | 3 | two cancels in a row on a link: exactly one `didDisconnectPeripheral`, without error, within 3 ms |
| `pending` | 3 | the same on a pending connect: exactly one, within 5 ms |

## After the change

The same Mac and phone. Host built from `138b64f`, in the same approved test bundle with a designated requirement equal
to the baseline.

| Host runs | Host executable SHA-256, before signing |
|---|---|
| Driver (`sub1`, `sub2`, `crash1`) | `d799300f006a55aff91d59d8bd4392a6cc8c099368ebca6b932018f81db33514` |
| Chrome | `7b803d0f36f10d6da3e1bbfa77a8dd402c6495301baffec2522f399ad9bea5db` |

| Log | Host | How the phone ended the link | First `connect` | Next `connect` | Exit |
|---|---|---|---|---|---|
| `after/sub1` | unchanged | server cancelled the link while the subscribe request had no answer | `subscribe` | connected | 0 |
| `after/sub2` | unchanged | the same | `subscribe` | connected | 0 |
| `after/crash1` | unchanged | its Bluetooth process crashed during characteristic discovery | `gatt_profile` | accepted, then `setup_timeout` | 0 |

In `crash1` the second `connect` was accepted and ran for the full 20 s. The likely reason is that the phone came back
under a new address; this was not checked.

### In Chrome

The unmodified extension, built from the same commit (SHA-256 over the sorted `sha256sum` list of `web-extension/dist`:
`7d76a35294473689aa9e2557e3d2dbc755f71e6e28510cb03907becad0e7b44d`), in a new Chrome for Testing 159.0.8154.112 profile,
paired with the installed OTP-23 test build of 2026-12-26 on the OnePlus 6T. The case is `after/chrome/case.json`, run with
`npm run device-matrix`; `after/chrome/driver.log` holds the times at which sharing was switched in the app. Times are UTC.

| Time | Event |
|---|---|
| 06:49:32.8 | `connected` |
| 06:49:35 | sharing turned off in the app |
| 06:49:37.5 | `disconnected` |
| 06:49:52 | sharing turned on again |
| 06:49:58 to 06:50:44 | three `connect` requests end in `connect_failed` at `setup_timeout`, two of them sent after sharing was on again |
| 06:50:46.1 | `connected`, without a click |

One port, no `already_connected`, judgement clean.

What this run does and does not show (`after/chrome/log.jsonl`):

- The phone came back under a new address. The three timed-out requests went to the old one (`address-1`); the successful
  one followed a new scan and went to the new one (`address-2`). So the run shows that sharing off and on needs no click,
  not a second connect to the same reserved address.
- The link was in use when it dropped, so the run does not exercise the setup case; `sub1` and `sub2` do.
- The first `connect` after the page opened ended in `connect_failed` at `device_lookup`, and the next one succeeded. The
  Mac runs of #257 show the same.

## Not measured

- A phone that ends the link during service discovery, before the characteristics. It takes the same path in the host.
- A `didFailToConnectPeripheral` that arrives while the host gives the connect up.
