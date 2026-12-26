## 1. The link ends with the transport

- [x] 1.1 The GATT server holds the link of an admitted central from its first Veles CCCD write, ends the link of a central that was turned away when that central writes the CCCD, and never holds any other link; `SharingGattServerTest` proves each case. (evidence: `SharingGattServerTest`, 72 tests, at 4397c38)
- [x] 1.2 `SharingLifecyclePhysicalTest` can fill the slots of the peripheral, and has one central case that passes only when a refused central is disconnected at setup and one that passes only when a central without Veles use stays connected; the instrumented test APK builds. (evidence: `assembleDebugAndroidTest`, at 425b361)

## 2. The card's refresh is guarded

- [x] 2.1 `RecheckEffectTest` fails when the effect stops checking on return, on an adapter change, or stops unregistering; it passes on a real phone. (evidence: `RecheckEffectTest`, 3 tests on a OnePlus 6T, each shown to fail, at f9c01af)

## 3. Proof and document

- [x] 3.1 Two-phone runs of the final code record the central's side of Stop, of Bluetooth off in `BLE_ON`, of a refusal and of a central without Veles use, and the card texts, in `docs/evidence/ble-link-release/`. (evidence: 8 two-phone runs PASS and `card.txt` in `docs/evidence/ble-link-release/f9c01af/`; one run of each case again in `../09498b3/`)
- [x] 3.2 A computer running Chrome is connected to a phone with the final code: Stop shows as a lost connection, a new connect works, and a removal completes on both sides, once started in Chrome (the phone sends the last record) and once on the phone. Results are in the same evidence folder. (evidence: `desktop.md`, Windows, all rows pass, at f9c01af)
- [x] 3.3 `docs/otp-06-transport.md` states the cause, what Disable guarantees, its limits and the evidence; no open pointer to #208 remains in it. (evidence: verify gate turn-end PASS, at 2e456e2)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
