## MODIFIED Requirements

### Requirement: Label-driven PR builds
PR builds SHALL be selected only by labels, re-evaluated on `opened`, `reopened`, `synchronize`, `labeled` and `unlabeled`: `build-android` builds the unsigned release APK, `build-web-extension` the extension zip, and `build-windows-installer` / `build-macos-installer` the debug installers including the native host behind the `native-installer-debug` approval. `compare-installer-builds` MUST build the unsigned release inputs of both installers twice, on
separate runners, behind the same approval, and compare them as the release does; it MUST NOT sign, publish or read a secret. A PR without a build label MUST NOT build or upload any component artifact.

#### Scenario: Android label
- **WHEN** `build-android` is added to a PR
- **THEN** an unsigned release APK built from the PR head is uploaded

#### Scenario: No label
- **WHEN** a PR changing `web-extension/` has no build label
- **THEN** no extension zip is uploaded, while the `web-extension` checks still run

#### Scenario: Installer label
- **WHEN** `build-windows-installer` is added to a non-draft PR and the owner approves `native-installer-debug`
- **THEN** a debug Windows installer containing the host built from the PR head is uploaded

#### Scenario: Comparison label
- **WHEN** `compare-installer-builds` is added to a PR, a draft included, and the owner approves `native-installer-debug`
- **THEN** the unsigned release inputs for Windows and macOS are each built by two jobs from the PR head, and the run fails when a file differs
