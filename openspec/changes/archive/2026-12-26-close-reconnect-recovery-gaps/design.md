## Context

`ConnectorApp` (`web-extension/src/connector.ts`) owns the connects, the searches and the pairing of the page. `PhoneConnects` keeps one connect in flight per phone,
`ReconnectPolicy` the three automatic attempts, `PhoneStates` the row facts. The decisions and their evidence are in `brainstorm.md`; the behaviour is in
`specs/chrome-connector-page/spec.md`. This file fixes how the parts work together.

Facts that shape the design:

- A native connect cannot be cancelled. A wrong device costs up to about 25 s (host limits: 10 s precheck, 20 s setup).
- `PhoneConnects.run` joins a connect in flight and ignores the new target.
- A scan ends in the snapshot only when the host reports `scan_state: stopped` or the stop is confirmed.
- On Windows a connect with the radio off fails like a phone that does not answer. Only `start_scan` tells.
- `connector.ts` has functions at 13 to 15 on cognitive complexity, so new logic goes into small modules with ports.

## Goals / Non-Goals

**Goals:** the four gaps of #241, with the user's step documented where a limit stays.

**Non-Goals:** the 180 s idle limit on Windows; a change of the host, the protocol or the phone; automatic choice at the first pairing; a page that scans without end.

## Decisions

### D1. The wait after a closed link (`link-releases.ts`)

`LinkReleases` knows for each address whether this side is closing a link to it now, and when such a link last ended. `free(address)` settles when no link to the address is closing and
`RELEASE_DELAY_MS` have passed since the last one ended.

- `handleChange` gives it the addresses of all links whose status is `disconnecting`; only this side sets that status. An address that is no longer among them ended now. The address of a link is
  its `platformHint`, else the hint of its `connectionPeerTargets` entry; an empty one is ignored. `handleChange` does this before it deletes those entries. A port end empties the snapshot, so its closing links end then.
- A closing link has to count, not only one that is gone: `SessionManager` reports a failed authentication before it asks the host to disconnect, so the next try would else go out at once and be refused.
- Every native connect of the page to a known address goes through it: every attempt of a run in `connectAt`, also the ones after an occupied link, and the enrollment in `submitPairingCode`. A target given by device
  handle uses the device's `platformHint` from the snapshot. The first attempt also keeps the caller's own wait (`afterMs`), before the other.
- After the wait the port, the session and, for an enrollment, the pairing run are checked again; port loss or page end makes the attempt stale. Meanwhile the row reads "Connecting…" and the panel "Pairing…".
- The record survives a port change. An end that is older than `RELEASE_DELAY_MS` is dropped.

### D2. The Bluetooth watch (`bluetooth-watch.ts`)

`BluetoothWatch` owns one timer and at most one check in flight. Delays: 5, 10, 20, then 30 s each. `isRadioFailure` in `failure-scope.ts` names what starts it: `connect_failed` or `scan_failed` with
`radio_off`, `radio_disabled`, `radio_unknown`, `no_adapter` or `adapter_unavailable`.

- **Start:** `applyFailure` with a radio failure. A second start changes nothing. A later failure of another kind does not stop it.
- **Check:** skipped and armed again when a scan runs, or when a scan start or stop of the page waits for its answer. Else `controller.startScan()`:
  - started: when a search has a target and the user did not press Stop search, that search keeps the scan. When a pairing waits in step `choose`, the pairing becomes the target and keeps it. Else the scan is stopped with `controller.stopScan`, not `runStopScan`, which does nothing after a failure that is not retryable; a refused stop is ignored and the scan ends at its limit. Then `markReady` when the page still shows a Bluetooth failure, else only the resume below;
  - a radio failure: arm again, change nothing on the page;
  - another Bluetooth failure (a permission): show it and stop the watch;
  - anything else: arm again.
- **Stop:** `markReady`, a port close, shutdown, dispose. A check that ends after a stop, a port change or a new session does nothing, except that it stops a scan it started on the same port that nobody uses.
- **Resume:** when `markReady` stops an active watch, from the check or from any connect or scan that worked, exhausted `peer:` cycles are discarded and `connectRemembered()` runs. It reads the store first, so until it ended `offerWaiting` (D5) does nothing, and it runs once afterwards: a waiting phone with an address must get its new attempts and not a search. It already leaves out
  held-back and connected phones. `scheduleRemembered` also leaves out the phone that is searched for, and lifts "choose Connect" of a phone it schedules.
- `openSearch` always waits until the scans are settled before it looks for a running one: no check is in flight, also none of a watch that was stopped meanwhile, no scan start or stop of the page waits for its answer, and no scan in the snapshot is `stopping`, also not because it ran out. So it neither joins a scan that ends nor starts a second one. It goes on only when its target is still the current one. The snapshot does not show a scan that is being started, so all starts and stops go through two methods that remember them until they are answered. A start whose search was closed meanwhile stops its scan. `runScan` and `recoverBySearch` wait in the same way, and then use a scan in state `started` when there is one instead of starting a second.
- The check gives its scan to a waiting pairing by setting `searchTarget` and `searchByUser` itself. It never awaits `openSearch`, which waits for the check.
- `offerSearch` does nothing for the phone that is searched for already. The resume would else mark it with "choose Connect" while its row reads "Searching…".
- The message becomes "Turn Bluetooth on. This page notices it and connects again."

### D3. Which devices a search has (`search-devices.ts`)

The state's device cache stays as it is: a chosen device of an earlier scan must still resolve. `ConnectorApp` holds `listScan`, the handle of the scan that its list shows. It is set when a search, a pairing or Search again starts a scan, joins a running one or takes over the scan of a check. A new target and Search again keep it while that scan is in state
`started` and clear it before they wait for anything otherwise: the page tells of a started scan before the start is answered to the caller, and the tries must not meet the old list then. It stays after Stop search, and goes with the port. So the scan of a check never empties a list that the user kept open.
`searchDevices(snapshot, listScan, linked)` returns the devices whose `scanHandle` is that scan, without those of a connected phone, compared by device handle and by address, sorted by `generation`, newest first. `linked` holds the connection handles that belong to a phone (`connectionPeerTargets`, in the view model the rows' `connectionHandle`). A link enters the snapshot before its handshake and leaves it only after a failed one was closed, so a filter on every connection would hide the device that is being tried. The search panel and the tries use this one
function. The view model's `devices` and the debug panel stay as they are.

### D4. Automatic tries (`search-trials.ts`)

`SearchTrials` owns the order; `ConnectorApp` gives it ports. State: the devices already used in this search, the running try, the user's waiting choice.

- `poke()` starts the next try when none runs, no choice waits or runs, and `wanted()` names a phone. It is called when a search opened, when the snapshot changed and after each try or choice. It is synchronous when there is nothing new, so frequent snapshots cost no store read.
- `wanted()` is the searched phone when: the page may use Bluetooth, no pairing runs, the phone is of the active family, is not removed, has no link and no connect in flight, a scan runs, and the user did not press Stop search.
- A try reads the saved addresses of the other phones, the addresses of their live links and those that their connects in flight go to: a phone that was paired a moment ago has only the last one. A device with one of these is passed over for this search; the user can still choose it. Then `wanted()` is checked again, and the connect runs through `connectAt` with `trial: true`.
- **Outcome of a try:** `connected` is handled as every connect is. `address` and `phone` mark the entry and touch neither the row's failure, its count for the Windows hint, nor `userFailure`. `capacity`, `bluetooth` and `bridge` are reported as today and end the tries of this search.
- **Reset:** Search again, and each search that `openSearch` opens for a phone that is not the target at that moment, also when there was no target, and whatever scan it uses. Each try belongs to the search in which it began: when a reset came meanwhile, its failure neither marks nor uses up the device, so the new search tries it again. A choice of the running try's device is ignored only within the same search.
- **Choice:** `choose(handle, run)` waits for the running try, then runs the choice unless a newer choice replaced it, the user closed the search, another search or a pairing began, or the phone is connected or removed. A scan that ran out meanwhile does not drop the choice. No try starts while a choice waits or runs. After it the tries go on.
- **Pairing:** a submitted code waits for the running try or choice, and then for the device's address to be free (D1), before the enrollment connects. It goes on only when the same pairing run is still in step `running`.
- **Row:** while a phone is searched for, its own try reads "Searching…". When the search was closed during the try, the row reads "Connecting…" until the try ends. The row's note to choose Connect shows only while the row offers Connect.
- A `pending` record is not tried: its connect finishes a pairing, and the user chooses that device.

Text of the panel, by the first line that fits: no devices: the present text; a try runs or a choice waits: "Trying the phones nearby to find X…"; every device failed: "X was not among these phones. Check that sharing is on in Veles, or choose a phone to try it again."; else "Choose X from the list."
An entry reads "Trying…", "Next" or "Did not connect". Its Connect stays enabled: disabling the button that has the focus would move the focus. Choosing the device that is being tried adds nothing.

### D5. How searches end and follow each other

- Two facts are kept apart in `PhoneStates`. `chooseConnect` is what the row says. `waiting` holds the phones whose search may start by itself later. `offerSearch` that finds the page busy, and a pairing that replaces a search, set both. The end of a search without a result sets only `chooseConnect`. A connect, a new cycle, a search for the phone, `takeOver` and a port end clear both.
- `handleChange` notices that the scan `listScan` ended by itself: it left the snapshot, and before that it was not `stopping`, or `stopping` because it ran out (`locallyExpired`). When the target is a phone, the target is cleared and the row says to choose Connect. A search that still waits to start has no `listScan`, so the end of an older scan does not touch it. A scan that the page stopped, for Stop search, for a closed search or for a Bluetooth check, has no such effect.
- `offerWaiting()` starts the search for the first phone in `waiting` that is free to connect and has no scheduled or running cycle. It does nothing, and the phones stay in `waiting`, while a search has a target, a pairing panel
  is open in any step, a pairing runs, the page shows a Bluetooth failure, the resume of D2 runs, or a choice of the user waits or runs; the end of each of these leads to it again or to the resume of D2. It is called after every phone that connected, once the
  search of that phone is closed; after the pairing panel closed; and after a try or choice that failed while no search is open: a pairing that is closed during one of them finds its phone still connecting. When it finds a scan without a search, it runs again after
  that scan left the snapshot. A phone whose search ended without a result is not in `waiting`, so two missing phones cannot keep the radio scanning for ever.
- Opening a pairing during a phone's search puts that phone first into `waiting`, so closing the panel resumes it.

### D6. The finished pairing panel

`offerSearch` treats any open pairing panel as busy, not only a running pairing. `openSearch` by the user closes a panel in step `paired` or `failed`. A Connect that works at the saved address leaves the panel, and with it the fingerprint, on the page. `PanelFocus` treats the change from the pairing panel to a phone's search as a new entry, so the focus goes to the search heading and later back to the row.

## Risks / Trade-offs

- [A foreign Veles phone gets a short connection and sees this computer's installation id] → accepted by the owner; each device once per search, one at a time, no code is sent.
- [A wrong phone delays the right one by up to about 25 s] → newest first, known phones passed over, the user's choice is next. Documented.
- [A try takes the slot of a phone that is full] → the phone refuses it; the entry says that it did not connect.
- [Chrome slows the timers of a hidden page, so a check can be later than 30 s] → documented; a visible page checks on time.
- [A check starts a scan while phones are connected] → the scan is stopped at once; the device run watches a second connected phone.
- [An entry added on top moves the others while the user aims] → keyed nodes keep the focus; there are few entries because repeats are gone.
- [Existing tests pick a device by hand in a search] → they change to the new order; the plan names them.

Rollback: revert the commit. Nothing stored changes its form.
