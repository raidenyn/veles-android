# Apply Receipt

> Generated at the end of the apply phase to mark code-implementation
> complete and provide verify with the state it needs.
> Overwritten on each apply iteration; iteration counter grows.
> Its times are those of the commits that changed it (`git log --follow --format=%cI -- <file>`).

**Change**: `harden-ble-transport`
**Iteration**: `1`
**Executor**: `executing-plans`

---

## Workspace

- **Worktree**: `/home/dev/.t3/worktrees/veles-android/fix-120-otp-06-follow-u-7e5f08d22f08f76c`
- **Branch**: `fix/120-otp-06-follow-up-close-deferred-ble-tran`
- **Session checkout**: `/home/dev/.t3/worktrees/veles-android/fix-120-otp-06-follow-u-7e5f08d22f08f76c`
- **Session branch**: `fix/120-otp-06-follow-up-close-deferred-ble-tran`

---

## Commits

- **Range**: `0ef35e76..c8d5f320` and the commit that adds this receipt
- **Count**: `16`

---

## Tasks

- **Completed**: `20 of 20` checkboxes in tasks.md flipped to `- [x]`
- **Remaining**: `none`

---

## Next step

Produce `verify.md` per `openspec instructions verify --change harden-ble-transport`.

---

## Disposition of #120

Evidence folder: [docs/evidence/otp06-hardening](../../../docs/evidence/otp06-hardening/). M3, M4, M6 and interop were closed by #123.

| Item | Resolution | Evidence | Remains with |
| -- | -- | -- | -- |
| M1 receiver export, Bluetooth-off teardown | Not exported; the server is torn down once the adapter is off, and its advertisement ends with it | `SharingServiceTest`; receiver case and P1 in `adjudication.md` | - |
| M2 ingress cleanup | Waiting copies are erased and their slots freed on close; bound 65,536 bytes | `PendingIngressTest`, `IngressBudgetTest`, `SharingGattServerTest` (21869a38) | - |
| M3 duplicate callbacks | Closed by #123 | #123 evidence linked from #120 | - |
| M4 CCCD/MTU ordering | Closed by #123 | #123 evidence linked from #120 | - |
| M5 late advertising success | Stops that server's own advertisement, publishes nothing | `SharingGattServerTest` (6db5cd28, 5ce53c3f) | stale callbacks on hardware: #102 |
| M6 two centrals | Scoped baseline by #123 | #123 adjudications | protected repeats: #101, #102 |
| M7 release permissions | Exact merged-manifest guard | four negative runs below (d0a47077) | - |
| M8 synthetic-only boundary | Exact reference list between transport and app | `TransportBoundaryTest` (d0a47077) | the protected-delivery task edits the list |
| Native-central interop | Closed by #123 | #123 matrix | #94, #102 |
| Lifecycle: Bluetooth off while connected (P1) | Accepted with limits; the central saw the disconnect only with scan-only mode off | `p1-bluetooth-off/` | the surviving link: #208 |
| Lifecycle: permission loss (P2) | Accepted with limits | `p2-permission-loss/` | repeats under protected load: #102 |
| Lifecycle: stop while starting (P3) | Accepted with limits; late success itself not exercised on hardware | `p3-stop-while-starting/` | #102 |
| Lifecycle: stale callbacks | Not run on hardware | unit tests | #102 |
| Lifecycle: service restoration (P4) | Accepted with limits (`kill -9`) | `p4-restoration/` | #102 |
| Ninth-client refusal under real radio load | Not run | unit test of the refusal | #102, #101 |

## Records the tasks ask for

- Task 1.1: the test for the adapter-off broadcast passed before the change; the receiver-flag test failed first.
- Task 4.2, four temporary manifests, each reverted:
  - `BLUETOOTH_SCAN`: `unexpected permission android.permission.BLUETOOTH_SCAN`
  - `ACCESS_FINE_LOCATION` as `uses-permission-sdk-23`: `unexpected permission android.permission.ACCESS_FINE_LOCATION`
  - exported service: `me.nagaev.veles.sharing.SharingService: exported must be false, not 'true'`
  - foreground type on the listener: `me.nagaev.veles.otp.NotificationListener: only me.nagaev.veles.sharing.SharingService may declare a foregroundServiceType`
- Added during apply: design D8 and task 3.3. The first two-phone run found the advertisement outliving Bluetooth off; `master` has the same code.
- Failed and earlier runs stay in the evidence folder with the first adjudication (`adjudication-1.md`).
