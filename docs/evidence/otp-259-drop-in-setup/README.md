# macOS: the phone ends the link while the host sets it up

Issue #259. Measured on 2026-12-27, before the change: when the phone ends the link during setup, the phone stays refused
as `already_connected` until the host restarts, and the host exits with 1.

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

## Not measured

- A phone that ends the link during service discovery, before the characteristics. It takes the same path in the host.
- A `didFailToConnectPeripheral` that arrives while the host gives the connect up.
