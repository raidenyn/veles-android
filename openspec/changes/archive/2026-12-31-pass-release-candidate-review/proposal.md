## Why

Veles handles bank codes, and its first stable release needs Gate D: an independent review of the code and packages, fixed findings, and an owner decision on written evidence. The first review round found 3 high, 15 medium and 13 low problems and no break of the cryptography. The worst: the release workflow packages the development build of the extension, and the installer can install a program that was not covered by the signature check. The signed candidate can be built only after these fixes are on `master`, so they come first, together with the place that records the gate.

## What Changes

**Extension package**
- From: a release packages the development build, with debug panels, a clipboard test and a script on all HTTPS pages.
- To: a release packages a production build without them, and the finished ZIP is checked.
- Impact: non-breaking. The Web Store id stays the placeholder. Today's build refuses a production channel without an id, so the build gets a way to choose the channel alone; the test identity of the guard build is never shipped.

**Installers**
- From: files can change between the signature check and the installation, a lone half of the Windows registration is missed, linked folders are followed on macOS, and a production package accepts the extension id of another channel.
- To: the installed signed files are checked again before a program is taken from them, and the other three cases are refused or repaired. A production package must name the alias `production`; that this alias has the placeholder value today stays allowed and is an open row of Gate D.
- Impact: non-breaking. A macOS user whose Chrome folder is a link gets a refusal.

**Release workflow**
- From: one job reports two equal builds, the drafted installers are not compared with the checked ones, and the approval mentions no gate.
- To: a second job on another computer builds the inputs again and the gate compares the files; the draft takes only the checked installers; the run and the release notes show the Gate B and Gate D decisions before the approval. An early version may be published while they are open.
- Impact: two more hosted builds in each installer release. For the comparison before the merge, a new pull request label builds the unsigned release inputs twice on separate hosted computers and compares them, without secrets and without signing.

**Phone, extension and native host**
- The limit of pairing guesses holds over a restart of sharing and of the app.
- Copies of the pairing code and secrets are erased, also when a window ends by itself.
- A bank message typed on the Test screen is no longer saved.
- The Veles notification is at least as private on the lock screen as the bank's one.
- A waiting automatic copy is dropped when its code expires or its phone is removed.
- A full trust store refuses a new phone and keeps the others working.
- The native host keeps bounded memory under many Bluetooth events and loses no connect result; the extension checks late error answers.
- Unused widget libraries and their three permissions are removed from the app.

**Checks and evidence**
- The checks of build scripts, install hooks and remote code cover all their inputs.
- Gate D gets a matrix with a validator, the review reports with the outcome of each finding, a pairing benchmark, a rebuild comparison and the Web Store texts. Each of the 38 undecided Gate B cases is mapped to newer evidence or marked as still to run. Both decisions stay `OPEN`.
- The same reviewers check the fixes and all changes since the first round, and must agree with each rejected finding. The matrix rows for permissions, CSP, network, SBOM, licences and compatibility of the extension and host API are filled now.

Not in this change: signing, a release, the signed installer runs, the Gate B cases without evidence and the two decisions. They go to a follow-up issue that blocks the documentation task. Real certificates go to a second one. The first also asks the owner what to do with the public release 2026.11.10, whose extension is the development build; this change does not touch it.

## Capabilities

### New Capabilities
- `gate-d-evidence-matrix`: the matrix, the record of findings, the benchmark rule and who decides.
- `extension-release-package`: what the released extension contains, which permissions it has, and what the store texts must say.
- `installer-package-trust`: which files the installer may take programs from, and which registration it may write or remove.
- `supply-chain-policy`: what the checks of dependencies and build inputs cover.

### Modified Capabilities
- `release-publishing`: the installer gate needs a second build and binds the draft to the checked files; open gates are shown before the approval.
- `pairing-window-admission`: the window erases itself at its end; the guess limit holds over restarts.
- `spake2-enrollment-exchange`: the wrappers erase their copies of code and secrets.
- `trust-store-failure-recovery`: a full store is a refusal of one phone, not a failure of the store.
- `otp-automatic-copy`: a waiting copy ends with its code.
- `local-otp-notification`: the notification takes over a stricter lock screen setting.
- `sensitive-data-containment`: the typed test text is never stored.
- `ble-transport-hardening`: the exact release permissions shrink by three.
- `native-link-release`: its purpose widens to the events of a link: bounded memory and a reliable connect result.
- `chrome-connector-page`: a late error answer is checked before it is ignored.
- `otp-protected-pull`: early versions of the extension may be published with a warning; the proof that no page script reads codes uses a script of the test.
- `ci-pipeline`: the label for the comparison of two unsigned release builds.
- `gate-b-evidence-matrix`: the Gate B decision is taken on rows of the Gate D matrix; the old file stays as it is.

## Impact

- Code: `android/`, `web-extension/`, `native-bridge/host/` (with the vendored `bluest` patch), `native-bridge/installer/`, `verify/`, `scripts/`, `docs/checks/`.
- Workflows: `publish-release.yml`, `build-web-extension.yml`, `build-native-*.yml`, `build-pr-installers.yml`.
- Documents: the protocol text gets three clarifications without a change of the wire format (when `disconnected` is sent, that type and length of a record are visible, that the guess limit holds over restarts); the RFC gets two dated notes (live codes survive a closed page; early versions of app and extension while Gate B is open); `docs/reproducible-builds.md` is brought up to date.
- Dependencies: three Android libraries are removed; none is added.
- Real devices: the Windows and macOS adapters, the Android app and the installers change, so affected cases run on both phones and both computers.
