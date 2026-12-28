# Rehearsals, full runs and restore checks

Runs of the committed cases on two phones and one computer at a time, on 2026-12-27 and 2026-12-28. A rehearsal is no
evidence for the product: it shows that every step of a case can run. Seconds are the time of the steps, without start and
restore.

"After the review" is the repeat on 2026-12-28, with the tool at `a2f49d03`, of the cases that the fixes of the branch review
touched, and of the two that failed. By the owner's decision it ran on Windows only: on macOS nothing ran again after the
review fixes, which also changed the script that finds the replaced host there. No other case ran again after the fixes.

## Rehearsals

`–`: the case is for the other platform only. "Not judged" names a step that only the skipped time can bring; both such
cases ran in full. `pair-phones` ran as part of the setup.

| Case | Windows (s) | macOS (s) | After the review, Windows (s) | Not judged |
| --- | --- | --- | --- | --- |
| `after-disconnect` | 10 | 58 |  |  |
| `after-shutdown` | 9 | 10 |  |  |
| `after-tab-closed` | 9 | 11 |  |  |
| `ambiguous-address` | 32 | – |  |  |
| `browser-reopened` | 16 | 16 |  |  |
| `close-browser` | 59 | 90 |  |  |
| `close-host-killed` | fails | 101 | fails |  |
| `close-port` | 70 | 102 |  |  |
| `close-shutdown` | 71 | 100 |  |  |
| `close-tab` | 72 | 101 |  |  |
| `connect-to-absent-phone` | 33 | 27 | 33 |  |
| `copy` | 23 | 69 |  |  |
| `damaged-trust-store` | 14 | 14 |  |  |
| `delivery` | 11 | 12 |  |  |
| `expired-code` | 30 | 23 |  | 13 (`codeAbsent`) |
| `force-stop` | 50 | 84 | 49 |  |
| `host-missing` | 43 | 13 |  |  |
| `host-removed` | 27 | 28 |  |  |
| `host-replaced` | 25 | 27 | 26 |  |
| `kill-host` | 35 | 23 |  |  |
| `kill-open` | 65 | 68 | 65 |  |
| `kill-scheduled` | 72 | 67 | 73 |  |
| `late-events` | 44 | 44 | 46 |  |
| `locked-default-policy` | 66 | 66 |  | 91 (`codeAbsent`) |
| `made-up-address` | 20 | 21 |  |  |
| `one-phone-fails` | 49 | 85 |  |  |
| `other-fails` | fails | fails | fails |  |
| `page-reopened` | 19 | 20 |  |  |
| `permission-revoked` | 49 | 84 | 50 |  |
| `process-ended` | 52 | 85 | 51 |  |
| `pull` | 16 | 17 |  |  |
| `radio-links-long` | 31 | 66 |  |  |
| `radio-links` | 34 | 54 |  |  |
| `radio-pull` | 22 | 47 |  |  |
| `radio-search-panel` | 18 | 55 |  |  |
| `radio-search` | 31 | 51 |  |  |
| `reconnect` | 19 | 21 |  |  |
| `remove-phone` | 10 | 11 |  |  |
| `service-held` | 30 | – |  |  |
| `stale-address` | 56 | 23 |  |  |
| `stop-app` | 48 | 83 |  |  |
| `toolbar` | 14 | 17 |  |  |
| `unusable-address` | 19 | 18 |  |  |
| `worker-restarted` | 16 | 16 |  |  |

Two cases fail, with no other user of the devices, and stay in the set:

- `other-fails`, step 11, both platforms: the phone that comes back with a new address is not connected
  ([#267](https://github.com/raidenyn/veles-android/issues/267)).
- `close-host-killed`, step 19, Windows: both phones refuse the new session
  ([#268](https://github.com/raidenyn/veles-android/issues/268)).

## Full runs

All ran before the review fixes, and all were clean.

| Case | Windows (s) | macOS (s) |
| --- | --- | --- |
| `close-browser` | 62 | 94 |
| `close-host-killed` | – | 137 |
| `close-port` | 105 | 136 |
| `close-shutdown` | 134 | 165 |
| `close-tab` | 134 | 165 |
| `expired-code` | 1960 | – |
| `locked-default-policy` | 1933 | – |
| `radio-links` | 70 | 101 |
| `toolbar` | 26 | 27 |

`close-host-killed` did not run in full on Windows, because its rehearsal fails. For `expired-code` and
`locked-default-policy` one platform is enough: what they check is on the phone. `docs/checks/gate_c_timing.py` accepts the
record of `locked-default-policy`.

## Broken on purpose

| What was broken | Result |
| --- | --- |
| A `data-action` near the end of `radio-links` | rehearsal fails at step 18 after 47 s and names it |
| A screen label in the tool | rehearsal fails at step 3 after 37 s and names it |
| The name of a step | refused before the browser starts, in less than 1 s |

## Hold and restore, on Windows

| Check | Result |
| --- | --- |
| A second run while the first holds the devices | refused, "phone a is held by another run" |
| Ctrl+C in a fixed wait | exit code 130, the devices can be held again |
| A step that fails with the radio off | not clean, the radio is on afterwards |
| Ctrl+C with the radio off | exit code 130, the radio is on afterwards |
| `kill -9` with the radio off | the radio stays off; the next run first puts it on and says so |
| `kill -9` after the browser was closed | the next run first starts the browser and says so |
