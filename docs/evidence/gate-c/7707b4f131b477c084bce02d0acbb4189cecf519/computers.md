# Gate C new computer cases

Commit `7707b4f131b477c084bce02d0acbb4189cecf519`, 2026-12-27, Chrome for Testing 159 with a test profile on
Windows and macOS, the NE2215 and the OnePlus 6T with the debug app. Each folder under `computers/` holds the
redacted port log of the device matrix tool and its judgement, for the last attempt of a row and for attempts that
did not count. Every counted run ended `clean` and `completed` with no violation, nothing unfinished and nothing open.
The tool took no pictures: it refuses one while the page keeps writing names. Codes were posted with
`adb shell cmd notification post`. Who "phone A" is differs between the platforms (the paired order).

| Row | Windows | macOS | What was done and seen |
|---|---|---|---|
| `service-held` | pass | exception | Another process held the NE2215's service exclusively: `connect_failed`, `access_denied`, fatal; the other phone stayed connected and delivered; after the release the held phone connected. A service lock, not a privacy denial. |
| `worker-restarted` | pass | pass | Service worker stopped, then the toolbar action triggered over DevTools (`Extensions.triggerAction`), not by a mouse click: one connector tab, codes kept arriving. |
| `stale-address` | pass | pass | A made-up address stored while no page was open: the phone connected again and delivered. |
| `ambiguous-address` | pass | exception | The second phone's current address was copied into the first phone's record while no page was open: each code appeared only under its own phone and the first phone found its real address by a search. Two real phones cannot be made to share an address, so this is the closest case that can be made. |
| `bridge-removed` | pass | pass | Host registration removed while connected (Windows: registry key; macOS: manifest): the live link went on; a new page said the bridge is not installed; after restoring and Retry the codes arrived. |
| `bridge-replaced` | pass | pass | Registration pointed at a second build of the frozen commit while connected: the old process served until Shut down, the new one after Retry (seen in the process list). On macOS the two unsigned builds have the same hash. |
| `connect-to-absent-phone` | pass | pass | Disconnected, sharing turned off on that phone, then Connect: the bridge answered `connect_failed` (Windows `unreachable`, from Windows itself, 7.8 s after Connect; macOS `setup_timeout`, at the 20 s limit), and the second phone stayed connected and delivered. |
| `damaged-trust-store` | pass | pass | The stored trust record was overwritten and read back, then the page reloaded: "The pairing data of this computer cannot be read", no phone, no code. After "Reset pairing data" both phones paired again. |
| `no-expired-code-after-restart` | pass, see `rerun.md` | pass | A code was shown, the browser and bridge were ended after its expiry and started again (12 to 14 min after the code): neither the code nor its merchant was on the page. |

Attempts that did not count, both on macOS: `bridge-removed-invalid-locked` (the phone had locked under the default
policy, so it correctly held the code back) and `connect-to-absent-phone-invalid-pairing-panel` (the case clicked
Connect in the pairing panel, where the page connects only on Pair).
