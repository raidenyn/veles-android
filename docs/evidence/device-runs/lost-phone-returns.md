# A lost phone that returns with a new address

Device runs of the change `try-found-phones-for-waiting-phones`, made on 2026-12-29 with the extension
built from commit `69bb2e63` (later commits of the branch change no extension code). Both phones, the
Windows computer and the Mac were used, with unchanged case files. Each case was rehearsed first.

## Which cases

`npm run device-affected -- origin/master --computer windows` chose the first seven cases of the Windows
table. `other-fails` was added by hand: with this change automated tests cover it. The runs together took
more than 5 minutes.

## Windows

| Case | Result | Seconds |
| --- | --- | --- |
| `smoke` | clean | 34 |
| `delivery` | clean | 1 |
| `radio-search` | clean | 68 |
| `radio-search-panel` | clean | 87 |
| `kill-open` | clean | 131 |
| `kill-scheduled` | clean | 139 |
| `ambiguous-address` | clean | 83 |
| `other-fails` | clean | 134 |

## macOS

| Case | Result | Seconds |
| --- | --- | --- |
| `smoke` | clean | 21 |
| `other-fails` | clean | 140 |

## What `other-fails` showed

Both phones stopped sharing, and both were lost. The second phone shared again first, then the first one.
The order was the same on both computers:

1. Three attempts for each phone at its old address (`address-1`, `address-2`) failed, and one search
   started.
2. The search found `device-1` at the new `address-3`. The page connected it as the searched phone, got
   the wrong phone and disconnected.
3. The page connected `device-1` again, now for the waiting phone, without a click. It connected.
4. The same search found `device-2` at the new `address-4`, and the searched phone connected.
5. The search stopped. There was one `start_scan` in the whole case.

## Devices afterwards

Each run put back what it changed. The test setup was removed from both computers with
`npm run device-setup -- down`, and the device sessions were ended.
