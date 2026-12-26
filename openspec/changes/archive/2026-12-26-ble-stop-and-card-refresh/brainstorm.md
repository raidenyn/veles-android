## Design Summary

Issue #208 has two points, both found by the two-phone runs of #120.

1. **The central's link survives Stop.** The cause is known now. Android counts which apps use a Bluetooth LE link. For a
   link that the central opened, our GATT server is never counted, so `BluetoothGattServer.cancelConnection` and `close`
   report success and do nothing. A server that calls `connect(device, false)` on the open link is counted, and both
   calls then end the link. The phone will do that when a central turns on Veles notifications, the first step that only
   a Veles central takes.
2. **The sharing card keeps old text.** #211 already fixed this after the evidence was taken: the screen checks again when it
   returns to the front and when the adapter changes. Both cases were repeated on a phone and pass. What is missing is
   a test of that wiring; no product code changes.

The same silent no-op affects every disconnect that the phone starts: Stop, Bluetooth off with scanning left on, the
refused ninth client, a stalled or offending peer, and the end of a session after a removal or a reject.

Android reports every Bluetooth LE link of the phone to every GATT server. So the server also sees centrals of other apps, puts
them in a slot and drops them after 5 seconds. Today that drop does nothing to their link, and it must stay so.

## Outcome

Outcome: ready
Authority: the start instruction of the conductor run says that the task of issue #208 is the design approval; the issue asks
to "find the cause, then end the link or state what Disable guarantees". This change does both.
Assumptions:
- A server that did not open the link has no hold on it, so its disconnect is a no-op — AOSP `android15-release`,
  `system/stack/gatt/gatt_api.cc` (`GATT_Disconnect`, `GATT_Deregister`) and `gatt_main.cc`
  (`gatt_update_app_use_link_flag` returns early when the app is not in `app_hold_link`; `gatt_le_connect_cback` adds
  no app), read 2026-12-26. Confirmed on hardware, see the probe table.
- `connect(device, false)` on the open link adds the hold — `GATT_Connect` and `gatt_connect`, same source; probe.
- Android tells our server about links of other apps too, and an app that serves such a link has no hold on it either — `gatt_send_conn_cback`,
  same source, found by the planning review; `docs/otp-19-multi-peer.md` already names foreign devices in a slot. So a hold taken for every
  link would cut them: probe row 10.
- A hold taken at the write of the Veles CCCD works as well as one taken at the connect, also for a refused central — probe rows 11 to 14.
- That call causes no second connected callback — same source; the probe logged one connected callback per link.
- After the hold is released by `cancelConnection` alone, the stack ends the link after about 1 s idle time, so a last
  record that was just sent still arrives — `GATT_LINK_IDLE_TIMEOUT_WHEN_NO_APP` branch, same source; probe row 7.
- The card refreshes in both reported cases on the current code — probe rows 8 and 9.
Constraints:
- All platform calls of the GATT server run on the main looper — class comment of `SharingGattServer`.
- No new permission in the release manifest — `openspec/specs/ble-transport-hardening/spec.md`. `connect` needs only
  `BLUETOOTH_CONNECT`, which is there. `BLUETOOTH_SCAN` stays out of the repository's manifests.
- No new dependency — `openspec/decision-policy.md`. So the test of the recheck wiring is an instrumented one: Compose
  test libraries are not on the JVM test classpath.
- No sleeping unit test — `.agents/rules/repo-no-time-based-tests.md`.
- New functions score at most 15 — `.agents/rules/repo-cognitive-complexity.md`; `holdCentralLink` is at 15 and must not grow.
- Signing identity is reused, certificates are compared before an install, no uninstall and no data clear —
  `android/AGENTS.md`, `.agents/rules/repo-signing-keys.md`.
- A real-device run before done — `.agents/hooked-rules/repo-real-device-testing.md`, and the issue asks for two phones.

### Probe, 2026-12-26

Throwaway builds on commit `64c3aab`, removed afterwards. Peripheral OnePlus 6T (LineageOS 22, Android 15), central OnePlus 10 Pro
(Android 15), fixture package `me.nagaev.veles.otp23`. "Hold" is the added `connect(device, false)`. One run per row, except row 7.

| # | Case | Without hold | With hold |
| --- | --- | --- | --- |
| 1, 2 | Stop | no disconnect in 57 s (test deadline) | disconnect, status 19, at once |
| 3, 4 | Bluetooth off, adapter in `BLE_ON` | no disconnect in 20 s (earlier evidence: 162 s) | disconnect, status 19, under 1 s after the command |
| 5, 6 | Client refused at the limit | stays connected, no answer to its subscription for 10 s | disconnect, status 19, about 2 s after it connected |
| 7 | `close(gen)` right after a last record | not run | 7 of 7 links: the whole record (8 or 4,140 bytes with headers), then a disconnect about 1 s later |

Row 7 had ten rounds; in three of them the central found no peripheral and opened no link. Android limits an app to five scan starts in
30 s, which fits, but it was not checked.

| # | Card on Home, sharing enabled | Result |
| --- | --- | --- |
| 8 | Bluetooth off, then on, Home visible all the time | "Bluetooth is off." and then the stopped line |
| 9 | Permission revoked, granted, screen left and opened again | "The Nearby devices permission is missing." and then the stopped line |

A grant by `pm` while the screen stays in front does not refresh the text. A user cannot do that: the system dialog and the settings
both leave the screen, and it checks again on return.

Rows 2, 4, 6 and 7 took the hold at the connect. The planning review then found the effect on other centrals, so a second build compared the moment
of the hold. The other central only connected and negotiated the MTU, like a client of another app.

| # | Case | Hold at connect | Hold at the CCCD write |
| --- | --- | --- | --- |
| 10, 11 | Other central, Veles sharing on | cut off after 6.3 s | still connected when the run ended, 15 s |
| 12 | Stop | see row 2 | disconnect, status 19, at once |
| 13 | Bluetooth off, adapter in `BLE_ON` | see row 4 | disconnect, status 19, under 1 s after the command |
| 14 | Client refused at the limit | see row 6 | disconnect, status 19, about 1 s after its CCCD write |

## Approach and alternatives

Chosen: take the hold when an admitted central writes the CCCD of the Veles notify characteristic. A central that was turned away without
a hold (refused at the limit, or dropped by the setup deadline) gets the hold and the disconnect when it writes that CCCD.
Every path that already calls `cancelConnection` or `close` for a Veles central then works.

- **Take the hold when a link arrives** — rejected after the planning review: it cuts centrals of other apps (row 10).
- **Take it at the MTU exchange** — rejected: Android reports the MTU of a link to every server, so it does not show Veles use.

- **Only state in the document that Disable does not end the link** — rejected: the cause is known and the fix is one call.
- **Take the hold just before each disconnect** — rejected: several call sites, and a link whose process is killed would stay.
  With the hold taken at setup, the system's own cleanup of a dead app ends the link too.
- **Turn the adapter off or end the bond** — not available to an app, and it would hit other devices.

## Key Decisions

- The hold is taken on the main looper, once per link, for an admitted central only.
- A central that never writes the CCCD keeps its link as today, whoever it is. That is the price for leaving other apps alone. No Veles
  data can pass on such a link.
- The result of `connect` is not used: a link without a hold works as it does today.
- A central that was turned away is remembered by address until its link ends or it is admitted. Its first CCCD write ends the link; until
  now it got no answer at all. One entry allows one such action, so a flood of writes stays cheap.
- No delay before the disconnect: the stack's own idle time lets the last record out (row 7). Stop closes the server at once
  and drops what is queued, as before.
- What Disable guarantees is written down: the phone gives up its own use of the link. The radio link ends unless another app
  on the phone has registered its own use of it; even then no Veles service is left on it.
- The card gets no product change. The regression test drives the receiver that `RecheckEffect` registers.
- A desktop check is part of the device run, because a phone-started disconnect now really reaches the computer.

## Work decisions

Design: detailed — which links are held, and when, could be decided incompatibly from the issue text; the planning review showed it.
Planning: detailed — the opt-in for tasks-only planning is absent from the decision policy.
Execution: direct — the code change is small and in one class, and the device runs need the finished build, so nothing can run side by side.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the probes settled the choice that later work depends on.
- Reversible: holds — nothing is removed or renamed, no stored data and no contract changes.
- No staged review required: holds — no Ask or Stop row of the policy applies to the planned work.
- Re-check: holds
- Batched review: 4 rounds, clean

## Decided without you

- Review mode: batch, by the criteria.
- Re-check: holds
- Batched review: 4 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The second point of the issue was already fixed by #211. This change adds only the missing test and the evidence.
- The planning review found that a hold on every link would cut centrals of other apps. The design was changed and probed again.
- The issue has no Start section, so there was no reconcile step to follow.
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: round 1 had 5 low findings, all fixed; round 2 had none. The write that arrives before its refusal was first deferred, then fixed, because it broke a requirement; round 3 had none.
- The planned unit test of the queued re-check let the write run first; it now runs the overdue sweep alone before the write.
- The phones still held the planning probe, which had a higher version code; the builds were installed with `adb install -r -d`, which keeps the app data.
- Head review: no critical or high finding. All three low findings were fixed: a first write before the admission or over the ingress limit now holds the link, the output of the card test is kept, and two links in `verify.md` work from the archive.
- On Windows the page did not reconnect by itself after sharing restarted; the phone had to be picked from the list again (#241). No run of the same steps without this change exists.

## Open Questions

None.
