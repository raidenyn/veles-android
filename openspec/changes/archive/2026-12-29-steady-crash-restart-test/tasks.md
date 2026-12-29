## 1. The setup turns sharing on

- [x] 1.1 A temporary probe shows that the present setup turns sharing off when "Start again" appears between its two reads; the output is in `evidence.md` (evidence: probe output in evidence.md at 5d355cc1)
- [x] 1.2 The class `Screen` holds the reads and taps of the screen, and `turnOn` taps a switch only while it is off; the same probe then ends with sharing on, and the probe is removed (evidence: probe and detekt, spotless, complexity at 5d355cc1)

## 2. The restart after a crash

- [x] 2.1 With `probes/hold-restart.sh` the crash test fails with `sharing runs in a new process`, and its message shows `am_stop_idle_service`; the output is in `evidence.md` (evidence: crash test beside probes/hold-restart.sh, output in evidence.md at 7113e5c1)
- [x] 2.2 The memory level is fixed in the setup, the crash test exempts the app from the idle limits, and `@After` puts both back; the crash test then passes three times in a row beside `probes/hold-restart.sh` (evidence: crash test, three runs beside probes/hold-restart.sh at 7113e5c1)

## 3. Proof and documentation

- [x] 3.1 The deliberate break with `START_NOT_STICKY` still fails the crash test, and is put back (evidence: crash test with START_NOT_STICKY failed, evidence.md at 7113e5c1)
- [x] 3.2 The whole module passes right after a cold boot, three boots in a row, and leaves no exemption and no fixed memory level (evidence: whole module on three wiped emulators, evidence.md at 7113e5c1)
- [x] 3.3 `docs/android.md` says which states of Android the emulator tests fix, and why (evidence: check_site, check_offline, check_agent_files at 7113e5c1 plus the paragraph)
- [x] 3.4 A follow-up issue says that Android 13 can leave sharing off after a crash; its number is in `evidence.md` (evidence: issue 278, evidence.md at 7113e5c1)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
