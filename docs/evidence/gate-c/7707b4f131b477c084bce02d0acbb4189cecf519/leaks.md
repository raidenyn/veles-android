# Gate C leak scan and backup

Commit `7707b4f131b477c084bce02d0acbb4189cecf519`, 2026-12-27. `docs/checks/leak_scan.py` searched for a list of 386 codes,
merchant names and pairing codes of the runs as UTF-8, UTF-16, hex and Base64. The list is not complete: it has 5
pairing codes, so about a dozen pairings made before 14:56 UTC are missing (those inside the final captures are in
it), and one code and name posted by hand. A separate scan for that code and name found nothing; the missing pairing
codes cannot be checked.

| Row | Captures | Result |
|---|---|---|
| `P.log` | Both phones' `logcat` from the start of the capture | pass for what it covers, see below |
| `P.app-data` | Both phones' debug app data folder | pass, see below |
| `W.bridge-output`, `M.bridge-output` | The host's stderr, routed to a file by a temporary wrapper | pass |
| `W.page-and-worker-console`, `M.page-and-worker-console` | Every console message and exception of the page and the worker, over DevTools | pass |
| `W.browser-storage`, `M.browser-storage` | `storage.local`, `storage.sync`, `localStorage`, `sessionStorage`, IndexedDB, and the profile's storage folders | pass, see below |

- **Phone logs:** the captures cover only 14:56 to 15:16 UTC (the later rerun's log was not scanned), and the locked run kept its own log. No
  log was kept of the other phone rows or of the computer rows. The locked run's log holds one code and name, written
  there by the test's own `adb` command.
- **App data:** four matches were found, each a run of six digits inside a longer number or a hex id in
  `files/peer-trace/` files of the debug app dated 2026-12-26, before any code of these runs existed. The data
  without any of the trace files passes; with them it does not. The raw backup archive fails on the same files.
- **`storage.session` holds codes by design** (the recent-codes history), on both computers. It is memory only and
  is not counted as profile storage here.
- Compressed tables inside the profile's LevelDB folders cannot be searched as bytes, and the DevTools dump does not
  show old values in them. The adjudicator unpacked these tables and found nothing.
- The bridge writes to stderr only when it refuses to start. Each capture holds one such line, made by starting
  the wrapper with a wrong origin, which shows that the redirect works; nothing else was written.
- The consoles were empty apart from a marker planted in page and worker to show that they were recorded.

## Backup (`P.backup`)

OnePlus 6T, the local backup transport, the archive read as root. Before the backup: a marker typed into the test
text, the raw-log setting on, sharing used (the first two are stated here only, without a stored record). The archive holds `db/bank_handler_configs.db*`,
`f/datastore/settings.pb` and `sp/notification_listener_preferences.xml`, and no `sharing.xml`,
`veles_log_config.xml`, `test_input_preferences.xml`, trust database or marker: **pass**. It also holds files that
debug tooling put in the app's folder. Afterwards the former transport was selected, the test backup wiped and the
two settings files removed.
