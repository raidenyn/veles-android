# Affected cases and one session

Runs for issue 264 on 2026-12-28 and 2026-12-29 with the Windows PC and two phones (OnePlus 6T, phone `a`; NE2215,
phone `b`), Android 15. The tool was at `c5e94753` plus the commits after it; the short expiry cases ran with
`0634af57`. The debug app of this change was installed over the earlier one on both phones, with the same signing
certificate and the data kept. The extension was the build of the same commit. Nothing ran on macOS.

The judgements, `session.json` and `locked.json` files are in [`affected-cases/`](affected-cases/), with their
checksums in [`affected-cases.sha256`](affected-cases.sha256). The raw and the stored logs are not committed.

## The same verdicts alone and in one session

| Case | Alone | In the session `smoke stop-app delivery kill-host` | Start in the session |
| --- | --- | --- | --- |
| `smoke` | – | clean, 33 s | fresh |
| `stop-app` | clean, 118 s | clean, 95 s | linked |
| `delivery` | clean | clean, 1 s | linked |
| `kill-host` | clean, 56 s | clean, 44 s | linked |

Times alone are of the whole call. The session took 178 s. The first three cases left their ending to
`kill-host`.

## A failure in the middle

The session was `delivery`, a private case that turns sharing off on phone `a` and then waits for a text that never
comes, and `delivery` again. The first was not clean because its ending in the second case was not clean, the second
was not clean, sharing was on again, and the third started fresh and was clean. The output named the first two as
cases to run again.

## The typical change

The command that `device-affected` prints for the files of `5b0df067` (the phone's Bluetooth server): `smoke`,
`stop-app`, `delivery`. Rehearsal and session, timed from the start of the first command to the end of the second:
**224 s**, all clean. The session alone took 145 s.

## The expiry cases with a shorter lifetime

`expired-code-short` (167 s) and `locked-default-policy-short` (207 s) were clean, in one call of 385 s.
`gate_c_timing.py <locked.json> --event-at 10 --lifetime 90` passed; without the two options the check refused the
record. A code posted afterwards had a lifetime of 600 s again.

Both rehearsals failed first, and the cases were corrected. The page holds five codes and drops the one that expires
first. The codes of the runs before still lived for minutes, in the apps' processes and in the browser session, so
the code of a short run was dropped as it arrived. Both short cases now restart both apps and the browser before they
open the page; `case.test.ts` checks that.

`locked-default-policy-short` needs a swipe lock on phone `a`, which had none: it was turned on for the run and off
again afterwards.

## The life of a rehearsal

After a rehearsal of `stop-app`: a line added to the tool's `README.md`, and the run started and was clean. A comment
added to `phone-actions/app.ts`, and the run was refused with the command that rehearses. Both edits were undone.

## The moved steps and phone actions

Every module under `steps/` and `phone-actions/` ran: in the runs above, in `device-setup`, and in a rehearsal of
`copy`, `radio-search-panel`, `permission-revoked`, `one-phone-fails`, `toolbar`, `process-ended`,
`damaged-trust-store` and `late-events` in one call (288 s, all passed). A rehearsal shows that the steps run; it is
no evidence for the product. `pair-again` ran in full and was clean (38 s of steps).

## Devices afterwards

The devices were agreed with the only other task that used them. `device-setup down` ended with `done`: the test folder
and the host's registration on the PC are removed. On both phones the pairing with the removed test browser was removed
in the app. Sharing is on and notification access granted, as the other task left them; screens off, no stay-awake
setting, and the lock screen and the sensitive-notification setting of phone `a` as before. The new debug app stays
installed.

## After the fixes of the head review

Run on 2026-12-28 on the same devices, with the test tool at `8b88dbc0`; the code on the phones had not changed. The
records are in [`affected-cases/after-review/`](affected-cases/after-review/).

- The typical change (`smoke`, `stop-app`, `delivery`): the rehearsal passed. In the first session `smoke` was not
  clean: after the host was killed and started again, the two phones were not both connected within 60 s. Connections
  failed or were closed again, and then the search ran. `stop-app` and `delivery` were clean. Rehearsal and session
  took 276 s. The session run again was clean in **146 s**. The cause of the first result is not known.
- `locked-default-policy-short`, now with a lifetime of 50 s: the rehearsal passed and the run was clean in 166 s of
  the case, 173 s of the call. `gate_c_timing.py` passed with `--event-at 10 --lifetime 50`.

Afterwards the lock screen and the sensitive-notification setting of phone `a` were as before, `device-setup down`
ended with `done`, and the pairing with the test browser was removed from both phones.

