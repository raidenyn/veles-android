# A host killed while a connect is in flight

Device runs of the change `recover-links-after-host-kill`, made on 2026-12-29 with the extension built
from commit `3bda9eeb` (later commits of the branch change no extension code). Both phones and the
Windows computer were used, with unchanged case files. The Mac was not used: the failure exists on
Windows only.

## The cause

A rehearsal of `close-host-killed` with the extension of commit `bc611a29`, before the change. Page times
are seconds after the kill.

| Time | Page and host | Both phones |
| --- | --- | --- |
| before | both sessions open; a connect to one phone is in flight | `connected`, `mtu`, `subscribed`, hello of 106 bytes, answer of 106 bytes |
| 0 | the host is killed | nothing: no `disconnected` |
| 6.1 and 8.3 | first and second connect to each phone: `access_denied` | nothing |
| 12.4 to 13.2 | third connect to each phone: connected | hello of 106 bytes **without** `disconnected`, `connected`, `mtu` or `subscribed` before it; answer of 3 bytes (`preauth_reject`); `disconnected` 16 to 28 ms later |
| 18.2 and 21.4 | the search tries each device once | `connected`, `mtu`, `subscribed`, hello of 106 bytes, answer of 106 bytes: accepted |

Windows keeps the links of the killed host, and each phone answers the new hello in its old session with
a rejection. The page now gives a phone that rejected once per port its three attempts anew.

## Which cases

`npm run device-affected -- origin/master --computer windows` chose the first five cases of the table.
`close-host-killed` was added by hand: the change exists for it. The runs together took more than
5 minutes.

| Case | Result | Seconds |
| --- | --- | --- |
| `smoke` | clean | 30 |
| `delivery` | clean | 12 |
| `kill-open` | clean | 135 |
| `kill-scheduled` | clean | 142 |
| `ambiguous-address` | clean | 87 |
| `close-host-killed` | clean | 116 |

## `close-host-killed`

Seconds after the kill, for the two phones.

| Time | What happened |
| --- | --- |
| 6.1 and 8.2 | first and second connect to each phone: `access_denied` |
| 12.4 | third connect to each phone |
| 13.1 | both connected |
| 13.2 | each phone answered with the 3 bytes and the link ended |
| 18.2 | one new connect to each phone, without a click |
| 19.7 and 20.6 | the phones connected |

The row showed "Could not connect … Try again." from 6.4 s until its phone connected, as it does for any
refused attempt. It never showed that the phone could not be authenticated or had to be removed. No late
event of the old port and no second connect followed.

## Rehearsals

The five chosen cases passed their rehearsal. `close-host-killed` was rehearsed six times: five passed and
the second failed at step 4, before the kill. There the case had stored a made-up address for one phone,
the search found the phone, Windows answered `unreachable` to the one connect of that device, and nothing
followed: a search tries each device once. No rejection was in the log. Why Windows could not reach the
phone that time is not known.

## Devices afterwards

The run put back what it changed. The test setup was removed with `npm run device-setup -- down`.
