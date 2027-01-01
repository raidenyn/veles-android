## Context

`brainstorm.md` holds the findings, the owner's decisions and the constraints; the ids there (INST-01 and so on) are used here. This file
settles only what two implementers could do in incompatible ways. Fixes that are not named here have one obvious place, and `plan.md` gives it.

The wire format, the Native Messaging API and the signing keys do not change. Only the owner can build a signed candidate, from `master`.

## Goals / Non-Goals

**Goals:** every accepted finding is fixed with an automated test; each finding and each gate case has a record that a check verifies; the owner sees
open gates before a publication.

**Non-Goals:** signing, a release, a version bump, the Gate B and Gate D decisions, source apps per bank (#25), padding of records, real certificates, the Web Store id.

## Decisions

### D1. Gate D matrix and findings

- `docs/checks/evidence_matrix.py` takes the validator out of `check_gate_c_matrix.py`: `Spec(name, required_rows, platforms, evidence_folder, extra)` and
  `validate(matrix, root, spec)`. `check_gate_c_matrix.py` keeps its command, its output and its tests, and becomes the Gate C `Spec`.
- `docs/gate-d/matrix.json` has the Gate C form (`decision`, `decision_reference`, `rows`) plus `gate_b` with the same two decision fields. Row ids:
  - `D.review.<part>`, part one of `protocol`, `cryptography`, `host`, `installer`, `privacy`: each a re-review report without an open finding.
  - `D.<topic>` for benchmark, rebuild, abi, csp, permissions, local-code, network, sbom, licences, api-compatible, api-incompatible, store-texts.
  - `D.candidate.<case>` for what needs the signed candidate: `signature`, `correspondence`, `hashes`, `provenance`, `web-store-id`, `platforms`, `accounts`; and `D.candidate.<windows|macos>.<step>` with the steps `install`, `repair`, `upgrade`, `rollback`, `uninstall`, `authorization`, `hygiene`.
    `accounts` is the matrix with standard, non-admin accounts that the feasibility waiver did not replace. `authorization` is the system prompts and refusals of an installation and of the Bluetooth permission. `hygiene` is: no window and
    no extra listening endpoint, also of launcher and wrapper; nothing left after the exit; recovery after teardown, radio off and a revoked permission. Its `not_shown` names the accepted Windows wrapper exception of the feasibility work, and says that the 250 ms sampling target on the Mac was not met (235 to 282 ms).
  - `D.trust.<case>` for `notarization`, `stapling`, `public-trust`: `EXCEPTION` with the owner's words.
  - `docs/gate-d/decisions.md` keeps the owner's words with their dates; every `recorded_in` names it, because this change folder moves at the archive. The claim of `D.sbom` also says that the shipped host and installer hold no Tauri crate (their `Cargo.lock` files).
  - `D.gate-c` and `D.multi-peer`: `REUSED`, with the matrix or record of that gate.
  - `B.<id>` for each of the 38 ids that `check_gate_b_matrix.required_row_ids()` returns.
- `ACCEPTED` of `gate_b` looks at `B.*` rows only; `ACCEPTED` of `decision` needs all rows and an accepted `gate_b`. `NOT RUN` and `FAIL` block both.
- `docs/gate-b/matrix.json` is not edited. Its runbook gets one line that points to the Gate D matrix.
- `docs/gate-d/findings.json`: `{"rounds": [...], "findings": [...]}`. A round names commit, part, reviewer and report. A finding has `id`, `severity`, `part`, `round`, `summary`,
  `outcome` and the proof of it: `fixed` needs `tests` (existing files) and `checked_in` (a later round); `rejected` needs `reason` and `checked_in`;
  `owner` needs `words`, `date`, `recorded_in`, checked like an exception. `open` is allowed only while `D.review.<part>` is `NOT RUN` or `FAIL`; a test pairs `REVIEWED` with an open finding.
- Reports go to `docs/evidence/gate-d/review/round-<n>/<part>.md` with a `SHA256SUMS`. Local absolute paths become repository paths. Nothing else is edited.
- A review is no device run, so `D.review.*` rows use a new status `REVIEWED` with the fields `commit`, `reports`, `reviewer`; `FAIL` on such a row needs the same three. The owner's choice of AI reviewers is the
  `EXCEPTION` row `D.review.independence`. `REVIEWED` exists only in the Gate D `Spec`.

Alternative: extend the Gate B file with "reused" rows. Rejected: its spec allows acceptance only with 38 full runs, and changing that hides that they were not run.

### D2. Open gates before the approval

`scripts/open_gates.py` (standard library) reads the Gate D matrix and prints a Markdown block: both decisions and the ids of all rows with `NOT RUN` or `FAIL`. With both accepted it prints
one line. The `plan` job adds the block to the release notes under the version table, so the draft and the published release carry it, and the `draft` job writes it to the job summary. An unreadable matrix
fails the job. It blocks nothing else. The text for open gates starts with "This is an early version, not the stable release."

### D3. Second build of the installer inputs (INST-02)

- `build-native-windows.yml` and `build-native-macos.yml` get the input `isolated` (boolean, default false). When true, `setup-gradle` runs with `cache-disabled: true`; these workflows use no other cache.
- `publish-release.yml` gets `rebuild-windows` and `rebuild-macos`: the same reusable workflow on its own runner with `isolated: true` and the artifact `native-rebuild-<os>-<run>-<attempt>`.
- `release_gate.py verify-inputs` gets two required arguments, `--second-tree` and `--second-provenance`. It builds the inventory of the second tree itself, requires its provenance to name the same commit and
  descriptor and the locked tools, compares both inventories with `package_inputs.compare_inventories`, and writes `rebuild-<target>.json` (`schema`, `verdict`, `differences`, `input_hashes`). A difference is the
  outcome `rebuild-mismatch`; a missing tree is `rebuild-missing`. `validate` refuses a bundle without this report or with another verdict than `PASS`.
- `release_ready.py` and `gate-installer` require both new jobs. The A/B comparison inside one producer stays: it finds path-dependent output early.
- Pull requests: the label `compare-installer-builds` runs both producers twice for both computers, behind the existing approval of `native-installer-debug`, then a job `compare` on Linux that calls the new subcommand
  `release_gate.py compare-builds --first --second --output`. `verify-inputs` uses the same function. It starts only when this label is added, also on a draft, because the result is evidence that the branch holds before it is ready; a later push starts nothing. The label has its own workflow, `compare-installer-builds.yml`, so the reviewed contract of `build-pr-installers.yml` in `verify/test/workflow-contracts.test.mjs` stays; the new workflow gets its own contract there: no secret, only `contents: read`, the approval first, downloads only from its own run. The native build workflows get the input `retention-days` (default 14), here 1. Nothing is signed.

Alternative: compare the two provenance files. Rejected: that is a reported claim again.

### D4. The draft takes only checked installers (INST-07)

`release_gate.py validate` gets `--approved-containers <file>` and writes, only when it finds no error, `{"schema": 1, "commit": …, "containers": {"windows": <sha256>, "macos": <sha256>}}` from the `post_sign_sha256` of
the validated reports. `gate-installer` uploads it. `release_assets.py stage` gets `--approved-containers`, required when the installer is RELEASE and refused when it is CARRY, and compares before it copies. The attestation step comes later, so nothing unchecked is attested.

### D5. Production build of the extension (PRIV-01, PRIV-07, PRIV-08)

- `VELES_RELEASE_CHANNEL=production` selects the production channel without an id. `VELES_RELEASE_CONFIG` stays for the time when the id exists; both together fail; any other value fails. The guard variable goes away: the guard build *is* the release build, so the checked and the shipped output are one.
- `npm run package:release` has four steps that stop at the first failure: build with it into `../build/web-extension-release`; check that folder (the production part of `test/bundle.test.ts`); zip it with `package.mjs <folder>`; compare the new ZIP with the folder, file by file and byte by byte, with `scripts/check-package.mjs`. A missing ZIP fails the last step.
- `test:bundle` keeps its name and its two parts: the checks of the development `dist/`, with the control that the debug marker is found there, and the production part, which now builds and reads the release folder. It never reads a ZIP.
- `build-web-extension.yml` calls `package:release`, for releases, label builds and `master` alike. `npm run package` stays the development ZIP for local work.
- Synthetic clipboard test: `connector/synthetic-copy.ts` moves to `debug/`, its HTML is created by script, and the worker's `veles.clipboard.copy` route is compiled only into the development channel, because nothing else uses it. `scripts/test-connector-browser.mjs` keeps using the development build.
- The content script and its entry are removed. Browser tests that prove isolation add their own script and `content_scripts` entry to their copy of the build.

### D6. Waiting automatic copies (PRIV-05)

- `veles.clipboard.auto-copy` gets `copyId` (random UUID), `expiresAt` (wall clock, milliseconds) and `remainingMillis`,
  the time that is left when the page sends it. The worker counts the shorter of the two on its monotonic clock, so a wall
  clock set back before the request arrives adds at most the time from the page's reading of the time left to the worker's
  receipt, a pause of the page before it sends included (known limit, owner 2026-12-30). A new message `veles.clipboard.cancel` has `copyId` and `token`.
- The page keeps the ids of its unanswered copies with their events. When an event leaves the history for any reason, it sends the cancel for that copy.
- The worker's admission also requires `now < expiresAt` and that `copyId` was not cancelled. It is asked at every existing admission point, the last one directly before the write. The worker forgets an id when its copy ends; a cancel for an unknown id does nothing and is not stored.
- The write message to the clipboard page still has only the code and the operation id. The worker's approval carries the end
  time (null for the diagnostic copy), and the clipboard page checks it directly before the write, so an approval that arrives
  late writes nothing. The page sends the earlier of its two clocks as a wall-clock end time (`now + time left`). The worker
  also counts that time on its monotonic clock and answers with what is left; the clipboard page refuses once as much has
  passed on its own monotonic clock since it asked, so a wall clock that is set back does not extend the code.
- The approval is the commit point of a cancellation, directly before the write: a cancel that the worker takes after it has
  answered does not stop that write. An answer in flight cannot be taken back, and another question would only move the same
  gap. The end time still holds.
- A cancelled or expired copy is shown as no result, not as a failure: `otp-automatic-copy` asks the user nothing about a code that is gone.

Alternative: the worker looks the event up in session storage. Rejected: the page writes the store after it asks for the copy, so a good copy could be refused.

### D7. Pairing budget and window end (CRYPTO-01, PROTO-03)

- One `PairingAdmission` for the process, given by Hilt as a singleton. `PairingEndpoint` takes it as a parameter.
- Connection ids become unique for the process, as the admission already assumes: the serial of `SharingGattServer` comes from one process-wide counter. `PairingEndpoint.shutdown()` also calls `admission.onWindowClosed()`, because the end of sharing cancels the window job. A test starts a second endpoint on the same admission and pairs with its first connection.
- `PairingBudgetStore` saves the elapsed times of charged attempts (at most 5) with `Settings.Global.BOOT_COUNT` in the no-backup folder. `BackupRulesTest` lists the file as approved, like `installation-trust.db`, and its search for stores learns the API that is used. `chargeAttempt` saves **before** it answers `Allow`; a failed save answers `Reject`.
- At first use: no file, start empty; same boot count, take the times; another boot count, start empty (the restart of a phone takes the user, and elapsed time starts again). A damaged file is replaced by 5 attempts charged now, so pairing works again after 300 s, also after another start of the app. Without a readable boot count the saved times count as this boot's when they are not in the future.
- Only this budget is saved. The budgets of requests, fresh `pA` and malformed connections protect against load, not guesses, and live in the process.
- Window end: `PairingEndpoint` starts one job per opened window in the service scope, which waits until the deadline and calls `closeExpired(generation)`. The job reads the remaining time from the injected clock when it wakes and waits again if some is left. It does not run while the phone sleeps deeply; the code then goes when the screen next turns on or the user unlocks (the service listens for both), or at the latest when the job's delay has run, and no access in between can use it, because the checks at each access stay. The call does nothing for another generation. It erases code and id and calls `admission.onWindowClosed()`.

### D8. Host adapters (HOST-02, HOST-03, HOST-04)

- HOST-02: `LinkShared` gets an `AtomicBool failing`; `note` sends `Command::Fail` only on the first failure. The latch lives in a small portable type `FailLatch` in `admission.rs`, so that Linux tests cover it. The worker keeps its handling, so one signal re-emits a dropped loss.
- HOST-03: the connect result goes the way link ends already go. The vendored delegate gets the observer `on_connect`, called ahead of the broadcast. `LinkLedger::record_connect(link)` counts it, and `connected_since(mark)` waits for it like `ended_since`. `connect_device_with` in the vendored crate becomes `issue_connect_with(device, on_issue)`:
  it issues and returns. The queue block asks `on_issue` whether the connect is still wanted, so that a cancellation that came while the block waited for the queue issues nothing. `macos.rs` waits for `connected_since` or `ended_since`, whichever is recorded, and holds the guard that `issue_connect_with` returns: dropping it cancels the connection on the CoreBluetooth queue, any recorded result defuses it, as in the vendored code, so only a timeout or a cancelled operation cancels the connection. `connect_device` gets its upstream body back. The wait returns `Connected`, `Ended` or `RadioOff`: a counted power loss is `RadioOff` and keeps the stage `radio_off`, an end of the link keeps `gatt_connect`. When several are recorded, `RadioOff` wins, then `Ended`. A portable test covers each. `VELES-PATCH.md`, the diff and the manifest are updated; `check-vendored-patches.mjs` proves it.
- HOST-04: `LinkLedger::forget(link, mark)` removes the entry when the release of the link that `mark` belongs to is confirmed and no newer mark exists. The target fence opens after that.
- HOST-01: only the text of `protocol/docs/veles-v1.md` changes: `disconnected` says that the connection handle is gone; the native link can end later, and until then a new `connect` to the phone is answered `busy`.

### D9. Installer engine (INST-01, INST-03, INST-05, INST-09)

- INST-01: after `stage_payload` and before `publish_maintenance`, `run` calls `platform.verify_retained` on the staged version folder. It requires the same signer, an accepted assessment and carrier bytes with the digest of the original proof. Any difference is `TrustDenied`, and the journal removes the staged files. `publish_maintenance` already compares each file with the claims that were staged, so the signature now covers those bytes. The claims are compared with the files after the signature check. The default of `verify_retained` stays fail-closed; the test platforms that wrap another one pass the call on.
- INST-03: a new platform call `registration_halves(paths)` returns `{manifest, pointer}`, each `Absent`, `Owned` or `Foreign`. macOS has only the manifest, and its pointer always equals the manifest state. A foreign half is never touched and keeps today's `foreign_state` answer.
  - `inspect` with a receipt reports `damaged` with the existing guidance `repair-package-required` when the halves differ. Without a receipt an owned manifest keeps `recovery-required`, and a lone owned registry value is `absent`: install and uninstall both handle it.
  - `repair` publishes the missing half from the receipt.
  - `uninstall` with a receipt removes whichever half is owned. When only the registry value is left, it builds the manifest bytes again with `manifest_for` from the claimed descriptor and inventory of the receipt's version, requires the digest of the receipt, and journals that registration as for a complete one; another digest or an unreadable input answers `recovery_required` and removes nothing. The journal format does not change.
  - `uninstall` without a receipt removes a lone owned value in one step without a journal, because nothing else can be left half done. With a manifest and no receipt it does what it does today.

  `read_registration` keeps its meaning for the transaction code.
- INST-05, macOS only (Windows keeps its check of the parent): `ensure_registration_parent` walks from the home folder to the registration folder one component at a time, refuses links and non-folders, and creates one level at a time. Reading, replacing and removing the manifest run the same walk (publication with creating) and then work relative to the handle of the final folder (`openat`, `renameat`, `unlinkat`), so a folder above that is exchanged for a link after the walk is not followed. The user sees `unsafe_path` and the guidance names the linked folder rule.
- INST-09: `check_config` accepts for `production` only the literal alias `production`, for `fixture` only `fixture`. Raw ids are refused in both. The id behind the alias is not judged here; the Gate D row `web-store-id` shows the placeholder.

### D10. Supply-chain checks (INST-08, INST-11, INST-12)

- Build scripts are read from the locked `.crate` archive after its checksum matched, never from an unpacked folder. The folder that cargo unpacked, which is what cargo compiles (the script, its modules and the library), must hold exactly the files of the archive; the only other file allowed is cargo's `.cargo-ok`. The script is the `package.build` value of the archive's `Cargo.toml`, else `build.rs` when present; `build = false` means none. A named script that is missing fails. Path crates of this repository are read from the tree. Comments (`//` lines and `/* */` blocks) are not searched; a `/*` inside a string literal opens none, and a test shows it. The 3 crates with a URL outside comments (`web_atoms`, `markup5ever`, `rustversion`) get reviewed exceptions by package checksum, file and hash.
- npm: the reviewed set of hooks must equal the package's set of `preinstall`, `install`, `postinstall` and the implicit `node-gyp rebuild`.
- Remote code: `web-extension/package.json`, the build workflows and every local workflow that `publish-release.yml` calls are scopes; a test fails when a called workflow is no scope.

### D11. Pairing benchmark

- What is measured: one endpoint's own work in one pairing, from the start of the core to the finished keys: start, exchange, confirm and finish, without Bluetooth and without the other side's work. 100 pairings after 10 for warm-up, each with a new code and context.
- Phone: an instrumented test in `androidTest/crypto`, skipped without the argument `velesBenchmark=true`, with the release build of the Rust library. Browser: `web-extension/scripts/benchmark-pairing.mjs` opens a page with the packaged WASM in Chrome on the PC and the Mac.
- Output: JSON with device, system, versions, commit and all single times. `docs/checks/pairing_benchmark.py` judges it: 100 times, each endpoint's slowest below 1000 ms. No test measures time.
- "Minimum" is the OnePlus 6T and "median" the NE2215, as the owner decided; the row's `not_shown` says that slower phones were not measured.

### D12. Re-review

After all fixes are committed, the five parts are reviewed again at that commit: the diff since 63d39d6b in their area, each fix, and each rejection. New critical, high or medium findings are fixed and checked once more by the same reviewer; new low ones are fixed or shown to the owner. A reviewer that does not accept a rejection makes it an accepted finding.
A later commit that touches a reviewed area makes its row outdated: only documents, evidence and matrix files may change after the last review without a new one.

## Risks / Trade-offs

- [Two runners can get different images, so the two builds differ] → the tool check names the tool; the owner starts the run again.
- [The vendored connect change breaks connects on macOS] → portable tests of the ledger, the macOS test build in CI, and the affected device cases on the Mac.
- [Refusing linked Chrome folders stops an installation that works today] → the message names the reason; nothing is changed in the linked place.
- [A production build hides a fault that the development tools showed] → the browser tests also run the page of the release build; device cases keep the development build, which has the same modules otherwise.
- [Reviewers decline again] → what Sol declines goes to Claude Opus 5.6, as the owner decided; what both decline is asked.
- [The pull request build needs the owner's approval in GitHub] → ask once, when the label is set.

## Migration Plan

- The app deletes the old preference with the test text at its first start after the update. There is no way back, and none is wanted.
- An installed 0.1.0 extension keeps its pairing: storage and keys do not change.
- Everything else is undone by reverting the pull request.

## Open Questions

None.

### D13. The checks behind five matrix rows (owner, 2026-12-31)

Each row becomes `AUTOMATED` only with a check that CI runs and that fails when the claim is broken.

- `D.sbom`, `D.licences`: a CycloneDX list of the Android app's `releaseRuntimeClasspath` is written to
  `build/sbom/android.cdx.json` by the supply-chain run, and its licences are judged by the same policy as the other
  products (`licenses.toml`). A component without a licence or with an unknown name fails; a mapping or exception is an
  explicit reviewed entry.
- `D.abi`: a check reads the release APK in CI: native libraries only for `arm64-v8a`, `armeabi-v7a` and `x86_64`, each
  of them in all three, no symbol table or debug section, and no exported entry of the debug-only controls.
- `D.network`: a check fails when the host or the installer gains a network client: a denied crate in their lockfiles, or a
  socket or URL-loading call in their sources, the Swift and Windows installer sources included. The assessment that the
  operating system makes of a package is outside the claim and is named in `not_shown`.
- `D.store-texts`: a test ties each statement of the Chrome Web Store texts about permissions, data and remote code to
  what the packaged extension declares and stores.
- `D.api-compatible` is `AUTOMATED` with the browser run against the simulated host that speaks API 1 and 2, not `PASS`:
  no real host speaks a newer API.
