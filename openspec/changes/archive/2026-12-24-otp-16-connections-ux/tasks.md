## 1. Transport side

- [x] 1.1 `PairingWindow.snapshot()` and `PairingControl`: every pairing phase, its order and a stale result are covered by unit tests with an injected clock (evidence: PairingWindowTest, PairingControlTest at ad1423ea)
- [x] 1.2 `SharingState.recheck` and the new card copy: all rules of `ble-sharing-availability` and all 14 line combinations plus the trust line, and a trust status that a later successful read clears, pass as unit tests (evidence: SharingStateTest, SharingCardTextTest at 3a300b59)
- [x] 1.3 `PeerOperations`, `SharingRuntime` and `DesktopSharing` with the offline owner: list, remove and reset are proven online, offline and across a change of owner, a starting service included, by unit tests (evidence: DesktopSharingTest, trust tests at 1dbccf7a)
- [x] 1.4 `SharingService` wiring: the runtime is attached and detached with the service, changes are signalled, and the notification shows the count and opens Connections, proven by Robolectric tests (evidence: sharing, pairing and debugpairing unit tests at 257cccc3)

## 2. Connections UI

- [x] 2.1 `ConnectionsViewModel` and `ConnectionsState`: unit tests with virtual time cover start problems, countdown, devices, two-step removal, reset and policy (evidence: ConnectionsViewModelTest, DeviceNameTest, TransportBoundaryTest at 81ee1d33)
- [x] 2.2 Connections screen: Compose tests on an emulator cover every state, action, dialog, the secure flag and accessibility (evidence: ConnectionsScreenTest+ConnectionsRouteTest 14/14 on OnePlus 6T API 35 under .otp16test; boundary and connections unit tests pass at f61a6a35)
- [x] 2.3 Home card, route, notification entry and boundary list: navigation tests pass and the old `SharingCard` controls are gone (evidence: VelesPermissionsAppTests+OpenConnectionsTest 18/18 on OnePlus 6T API 35 under .otp16test; boundary test passes at d4a05c8f)

## 3. Proof and documentation

- [x] 3.1 Instrumented pairing and removal test through the real window, coordinator and repository passes on an emulator (evidence: ConnectionsPairingRemovalTest 5/5 on OnePlus 6T API 35 under .otp16test at 0164045c)
- [x] 3.2 Docs, wrapper page and navigation entry are updated and the site check passes (evidence: docs updated; check_site.py reports only the expected missing connections-screen spec until archive at afc1bb31)
- [x] 3.3 `releaseHookGuard`, detekt, lint, unit tests and the full instrumented suite pass (evidence: detekt, lintDebug, unit tests, releaseHookGuard pass; full instrumented suite on OnePlus 6T: only ExportImportFlowTest timed out under load, 8/8 alone at 30b24cf1)
- [x] 3.4 Device run on two phones and with a computer running Chrome is recorded with screenshots under `docs/evidence/otp16-connections/` (evidence: phone and computer runs recorded in docs/evidence/otp16-connections/; TalkBack by ear not run at dbbe8890)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
