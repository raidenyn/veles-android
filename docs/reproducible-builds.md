# Reproducible builds & release verification

Veles reads your notifications — the most sensitive permission on Android. This page says what a
release proves about its files, what the repository checks, and what it does not check.

## What a release proves

| Question | Answer |
|---|---|
| Was this file built by this repository's release workflow? | Yes: `gh attestation verify`, below |
| Are two builds of the installer inputs equal? | A release builds them twice on separate runners and stops when they differ |
| Can the APK or the extension ZIP be rebuilt to the same bytes? | Not checked. The repository has no rebuild verifier |

The release workflow publishes a release only after the draft's assets match the digests that its
jobs computed. Every new asset is attested, and every release ships `SHA256SUMS` and
`release-manifest.json`.

```bash
gh attestation verify veles-android-X.Y.Z.apk --repo raidenyn/veles-android
sha256sum --check --ignore-missing SHA256SUMS
```

The first command needs the [GitHub CLI](https://cli.github.com/). It names the workflow and the
commit. You trust GitHub (runner and Sigstore).

## Installer inputs are built twice

`build-native-windows.yml` and `build-native-macos.yml` build the standalone installers' UNSIGNED
input trees with `bridgeInstallerUnsigned` (production channel, requires a tracked approved
`native-bridge/installer/config/release-<platform>.json`) or `bridgeInstallerPackageFixture` (fixture
channel, tracked `fixture-<platform>.json`). The channel is fixed by the Gradle registration; a config
of the other channel is refused by `assemble_unsigned.py check-config`, so a fixture config cannot
yield a production artifact.

*Within one job.* Each producer builds twice, as slot `a` and slot `b`, into separate explicit target
directories under `build/native-bridge/installer/target/<channel>-<slot>/`, each deleted first, with
the checkout and cargo-registry paths remapped (`--remap-path-prefix`) and, on Windows, `/Brepro`,
`/PDBALTPATH` and `-C target-feature=+crt-static`. The static CRT makes the shipped binaries
self-contained: a clean Windows has no `vcruntime140.dll`, and the outside-root cleanup helper is
staged into a temp directory by itself, so an adjacent DLL copy would not follow it. The producer
publishes nothing but a FAIL report if the slots differ.

*Across two jobs.* `publish-release.yml` runs a second producer job for each platform
(`rebuild-windows`, `rebuild-macos`) on its own runner, without the Gradle cache. Before any signing
job, `release_gate.py verify-inputs` checks the first job's A/B report and provenance, lists both
trees itself and compares them. A pull request asks the same with the label
`compare-installer-builds` ([releasing](releasing.md#two-builds-of-the-installer-inputs)). The label
`build-windows-installer` or `build-macos-installer` builds one debug slot with `bridgeInstallerDebug`
and compares nothing.

The comparison covers the unsigned inputs. Signed outputs need not be byte-identical, and two equal
builds on one runner image say nothing about another image. The Swift package of the macOS installer
declares no external dependency, and NSIS is the only build-tool archive, pinned by hash in
`native-bridge/installer/config/tools.lock.json`; `verify/verify-sboms.mjs` checks both.

## Supply-chain check

`verify/verify-supply-chain.sh` generates and validates the SBOMs, checks licences, npm install
hooks, Cargo build scripts, the vendored patches, remote code and the absence of a network client. `build-supply-chain.yml` runs it in
CI and before a release, and uploads the artifact `supply-chain-reports`. It is a policy check, not a
rebuild.

### Local prerequisites

1. **Node 26.8.1 + npm 11.19.0** on PATH (the script asserts both).
2. **npm verification tools:** `npm ci --ignore-scripts --prefix verify`. This fills
   `verify/node_modules/.bin/` with `cyclonedx-npm` and `license-checker-rseidelsohn`.
3. **Cargo verification tools:** `./gradlew installCargoDeny` (`verify/generate-sboms.sh` installs
   `cargo-cyclonedx` itself). Both land under `build/verify-tools/`, pinned in `verify/cargo-tools.toml`.

4. **The Android SDK** (`ANDROID_HOME`): Gradle lists the app's release dependencies (`:app:releaseSbom`).

`rust/rust-toolchain.toml` must be active, because `generate-sboms.sh` calls Gradle.

> **Known upstream discrepancy.** `license-checker-rseidelsohn` is pinned to **5.0.1** in
> `verify/package-lock.json` (the authoritative dependency contract), but its CLI banner prints
> `4.4.2`. This is a stale version string shipped by the upstream package.

### npm install hooks

For `web-extension/`, `native-bridge/` and `protocol/`, each package that the lock file marks with an
install script needs an entry in `verify/install-script-policy.json`: package, version, integrity,
`hooks` with every one of `preinstall`, `install` and `postinstall` that npm would run (including the
`node-gyp rebuild` that npm adds for a `binding.gyp`), and one reviewed file with its SHA-256. An
empty `hooks` needs a `reason`. A new or changed hook fails the check.

### Cargo build scripts

Every locked crate of the four Cargo manifests is read from its cached archive, after the archive's
SHA-256 matched the lock file. The build script is the one `cargo metadata` names, whatever its file
name. The folder that cargo unpacked must hold exactly the files of the archive, byte for byte, and
nothing else but cargo's `.cargo-ok`: a build script compiles modules beside it, and cargo compiles the
library too. A missing archive, a wrong checksum, a changed, missing or added file, a named script that
is missing, or a dependency from a source other than a registry fails. A script
that names a web address or a download tool outside comments needs an exception in
`verify/cargo-build-script-policy.json` (package, version, package checksum, file, SHA-256, reason).
An exception that nothing uses fails.

### Remote code

`verify/check-remote-code.mjs` reads its listed sources, `web-extension/package.json` and every local
workflow that the release workflow calls (a test fails when one is not listed). It refuses `npx`, a
download piped into a shell, a remote CSP script source, Tauri updater wiring and a floating
executable download. A workflow loses only its comment lines, and the `npx`, piped-download, updater
and floating-download rules also read it as written, so a comment that names one is refused too.

### Android licences

`:app:releaseSbom` writes the CycloneDX list of `releaseRuntimeClasspath`, with the licences that each
POM (or its parent POM) declares. `verify/check-android-licenses.mjs` fails a component with no licence,
with a licence name that `verify/android-license-policy.json` does not map, or with a licence that
`licenses.toml` does not allow, and a library that `android/app/build.gradle.kts` declares but the list
lacks. A new name or an exception is a reviewed entry of that file.

### Network

`verify/check-network.mjs` refuses a network client crate in the lock files of the host and the
installer, and a socket, network API, URL load or download tool in their shipped sources. It searches
for known patterns. What the operating system does when it assesses a package is not covered. The app
has the release permission guard and the extension the release bundle check.

### Release APK

CI runs `node verify/check-release-apk.mjs <apk>` on the release APK (`android / release-hook-guard`,
and the release build): native libraries only for `arm64-v8a`, `armeabi-v7a` and `x86_64`, each in all
three, no symbol table or debug section, and no exported entry of the conformance build of the Rust core.

### Policy files

| File | Scope |
|---|---|
| `licenses.toml` | cargo-deny policy for the Rust lockfiles |
| `.license-policy.json` | npm policy used by the license wrapper |
| `verify/install-script-policy.json` | reviewed npm install hooks |
| `verify/cargo-build-script-policy.json` | reviewed cargo build-script exceptions |
| `verify/android-license-policy.json` | reviewed licence names and exceptions of the Android app |
| `verify/cargo-tools.toml` | pins `cargo-cyclonedx` and `cargo-deny` |
| `verify/package.json` + `verify/package-lock.json` | pins the npm verification tools |

### Exit codes

- **0** — every check passed.
- **1** — a policy, artifact or evidence mismatch.
- **2** — usage, missing input or tool, unsupported environment, pin mismatch or failed acquisition.

### Output paths

| Path | Contents |
|---|---|
| `build/sbom/web-extension.cdx.json`, `protocol.cdx.json` | CycloneDX SBOMs of the npm trees. The extension ZIP also bundles the `veles-crypto` WASM crate, which `rust.cdx.json` covers |
| `build/sbom/rust.cdx.json`, `native-bridge.cdx.json`, `native-host.cdx.json`, `native-installer.cdx.json` | CycloneDX SBOMs of the Cargo workspaces |
| `build/sbom/android.cdx.json` | CycloneDX list of the Android app's Maven dependencies |
| `build/verification/supply-chain/*.txt` | one report per check |

## Clean contract

Root `./gradlew clean` removes every declared generated product, verification,
SBOM, checksum, and tool output under `build/` plus the two named source-tree
exceptions (`web-extension/dist` and `web-extension/rust-wasm/pkg`) and the
native-bridge source-tree outputs. `rust/scripts/assert-clean.sh` asserts none
of these survive, so a stale artifact can never be mistaken for freshly built
evidence. Gradle recreates `build/reports/problems/` after clean; that is the
only known exception and is excluded from the assertion.

Asserted paths (must be absent after `./gradlew clean`):

```
build/rust-package          build/verification        build/sbom
build/verify-tools          build/web-extension       build/native-bridge
build/rust                  build/rust-tools
web-extension/dist          web-extension/rust-wasm/pkg
native-bridge/src-tauri/target   native-bridge/dist
native-bridge/host/target        native-bridge/host/build
build/rust/jniLibs  android/app/build/outputs/apk
```

## Native-bridge scaffold

> **Scope note (2026-10-26).** The Tauri-based native-bridge is OTP-01 build and packaging
> scaffolding kept as tooling. It is not the production runtime: the host is a plain Rust executable
> (below) and the shipped installers are the standalone ones (above).

`native-bridge/` is a Tauri 2.x headless Native Messaging host. Its npm dependencies and the crate in
`native-bridge/src-tauri/` are exact-pinned with committed lockfiles. Gradle wraps its npm and cargo
entry points as `bridge*` tasks (group `native-bridge`), and `bridgePackage` writes an unsigned,
platform-specific archive with a SHA-256 sidecar into `build/native-bridge/`. Nothing compares two
builds of it.

### OTP-24 production host (`native-bridge/host`)

The production Native Messaging host is a **plain Rust executable** (`veles-native-host`, crate
`veles-ble-host`); it never starts the Tauri event loop and its build has no Node, npm, Tauri or
installer step. It is a separate pipeline from the scaffold above; the standalone installers package
it.

| Gradle task | What it does |
|---|---|
| `bridgeHostToolchainCheck` | asserts `rustc 1.98.0` resolves in `native-bridge/host` (its own `rust-toolchain.toml`) |
| `bridgeHostFormat` / `bridgeHostLint` / `bridgeHostTest` | `cargo fmt --check`, `cargo clippy --all-targets --locked -D warnings`, `cargo test --locked` |
| `bridgeHostFuzzSmoke` | the seeded driver in `native-bridge/host/fuzz`: 20,000 runs of `strict_envelope` and of `fragment_stream`, 10,000 of `core_sequence`, seed 1 |
| `bridgeHostBuild` | `cargo build --locked --release --bin veles-native-host` (no features) → `build/native-bridge/host/veles-native-host[.exe]` + `SHA256SUMS`; fails if the executable is missing and never falls back to the scaffold binary |

The compile-time origin allowlist `VELES_ALLOWED_ORIGINS` is declared as a Gradle task input of the host
lint/test/build tasks, so changing only that variable re-runs cargo (regression: `GradleIncremental` in
`test_build_contract.py` runs real Gradle builds). `CARGO_TARGET_DIR` is `build/native-bridge/host-target`, so `native-bridge/host/target` must never
appear; the `host-test-driver` binary is behind the non-default `test-driver` feature and is neither
built nor staged. `check-native-host.yml` (the `native-host` node of `ci.yml`) runs the portable checks on Linux and
compiles/tests the real WinRT / CoreBluetooth adapters on `windows-2025` and `macos-26` (job-level
`DEVELOPER_DIR=/Applications/Xcode_26.6.app`, build `17F113`), uploading `native-host-windows` (exe + `SHA256SUMS`) and
`native-host-macos` (`build/native-bridge/host-archive/veles-native-host-macos.tar.gz` + `.sha256`, made by
`native-bridge/host/scripts/package-macos-artifact.sh`: a mode-preserving tar of only the executable and its
`SHA256SUMS`, because `actions/upload-artifact` drops the executable bit of bare files; consumers extract with `tar -xzf`). These jobs prove compilation and the unit/process tests only; they do not exercise
BLE hardware, and the host binary is unsigned. `python3 -m unittest discover -s native-bridge/host/scripts -p
'test_*.py'` runs the script suites; its build-contract tests statically guard the task graph, workflow, SBOM
consumers and vendored patch. The same job checks the acceptance matrix (`physical-matrix.py --check-matrix`).

**Supply chain.** `verify/generate-sboms.sh` emits `build/sbom/native-host.cdx.json` from
`native-bridge/host/Cargo.toml` (root `veles-ble-host@0.1.0`); `verify-sboms.mjs` requires every package
in `native-bridge/host/Cargo.lock`. The cargo-deny licence check, the cargo build-script scan and the
remote-code scan include the host manifest and sources. The host links a **vendored, patched
`bluest` 0.6.9** (`native-bridge/host/vendor/bluest`, wired through `[patch.crates-io]`, macOS only,
licence `BSD-2-Clause OR Apache-2.0`, no build script). Because a path package has no registry checksum,
`verify/check-vendored-patches.mjs` proves its provenance offline: the patched files match
`VELES-PATCH.md`, reverse-applying `VELES-PATCH.diff` reproduces the recorded pristine hashes, the
recorded upstream crate checksum equals the one pinned by `native-bridge/feasibility/Cargo.lock`, the
licence files ship with the crate, and `Cargo.lock` still treats `bluest` as a source-less path package.
`VELES-MANIFEST.sha256` additionally lists every vendored file with its hash (the unpatched ones equal the crates.io
0.6.9 sources); any edit to an ordinary file, any added file of any kind and any deletion fails the gate. Only the
provenance metadata (`VELES-MANIFEST.sha256`, `VELES-PATCH.md`, `VELES-PATCH.diff`) is outside the manifest.
Upgrading `bluest` means redoing that review and updating `VELES-PATCH.md` and the manifest.

Cargo SBOMs are normalized by `verify/normalize-sbom-paths.mjs` (checkout path → `/repo-root`) so path-package
refs such as the vendored `bluest` carry no local path; `verify-sboms.mjs` rejects an SBOM containing the checkout.

## Pinned toolchain

| Tool | Pinned in |
|---|---|
| Gradle | `gradle/wrapper/gradle-wrapper.properties` |
| AGP, Kotlin, KSP, plugins, libraries | `android/gradle/libs.versions.toml` |
| Android NDK | `rust/ndk-version` |
| JDK | `.java-version`. CI takes it from Azul Zulu, or from Eclipse Temurin when Zulu cannot be set up (the `zulu` step and its fallback in each workflow) |
| Rust compiler/components/targets | `rust/rust-toolchain.toml` |
| Rust dependencies | `rust/Cargo.lock` plus exact direct pins in crate manifests |
| Rust auxiliary CLIs | `rust/toolchain-tools.toml` (`cargo install --locked`) |
| Android NDK | `rust/ndk-version` (read by the Android build's `ndkVersion` and by the Rust build; no catalog entry) |
| Native-bridge Tauri CLI & TS tooling | `native-bridge/package.json` (exact-pinned) + committed `package-lock.json` |
| Native-bridge Rust crate & deps | `native-bridge/src-tauri/Cargo.toml` + committed `Cargo.lock` |
| Verification cargo tools (cargo-cyclonedx, cargo-deny) | `verify/cargo-tools.toml` (`cargo install --locked --version`) |
| Supply-chain Node runtime | `verify/verify-supply-chain.sh` asserts Node 26.8.1 / npm 11.19.0 |
| Verification npm tools (cyclonedx-npm, license-checker) | `verify/package.json` + committed `verify/package-lock.json` |

Veles' Android code calls into a shared Rust core (`rust/veles-crypto`) via JNI, and the
same crate compiles to WASM for the browser extension. `rust/rust-toolchain.toml` pins the
exact `rustc` channel, components (`clippy`, `rustfmt`), and cross-compilation targets
(three Android ABIs plus `wasm32-unknown-unknown`); rustup auto-selects it for any command
run under `rust/`. `rust/toolchain-tools.toml` pins exact versions of the auxiliary CLIs
(`cargo-ndk`, `wasm-pack`, `wasm-bindgen-cli`) that aren't part of the toolchain itself;
`./gradlew rustInstall` installs/verifies them with `cargo install --locked` into
`build/rust-tools/`, a local, gitignored cache — not committed, not shared across machines.
The 1d verification cargo tools (`cargo-cyclonedx`, `cargo-deny`) install the same way into
`build/verify-tools/`.

Generated output boundaries are intentionally narrow:

- **Android JNI**: `./gradlew rustJni` builds exactly the three ABI filters declared in
  `android/app/build.gradle.kts` (`arm64-v8a`, `armeabi-v7a`, `x86_64`) into the repository-root
  `build/rust/jniLibs/<abi>/libveles_crypto.so`. This is the *only* JNI output path; the Android
  build consumes that directory directly as a `jniLibs` source (`android/app/build.gradle.kts`),
  and `:app:assembleDebug`/`assembleRelease` depend on `rustJni` so a clean build always
  regenerates it.
- **Rust package**: `./gradlew rustPackage` stages the three JNI libraries and the
  complete WASM package into `build/rust-package/` with a `SHA256SUMS` manifest.
- **WASM**: `./gradlew rustWasm` builds the web target into `web-extension/rust-wasm/pkg/`.
  This is the one path in the repo that is *not* traceable to source in git — it's build
  output, and `web-extension/rust-wasm/pkg/` is gitignored like `web-extension/dist/`.
  Vite bundles the package into the connector entry (the `.wasm` becomes an
  `assets/veles_crypto_bg-<hash>.wasm` asset), so the extension ZIP carries the crate
  even though `web-extension.cdx.json` is npm-only; `rust.cdx.json` covers it.
- **Local caches**: `build/rust/target` (the Cargo build cache) and `build/rust-tools`
  (the auxiliary-CLI install cache) live under the top-level `build/` directory, which is
  already gitignored; `rust/scripts/assert-clean.sh` asserts none of these generated paths
  (nor `build/rust/jniLibs`, nor `android/app/build/outputs/apk`) survive `./gradlew clean`.

The web-extension's npm dependencies are exact-pinned in `web-extension/package.json`
(no `^`/`~`) and resolved via the committed `package-lock.json`. The deterministic
packaging (zip + sha256 sidecar) and manifest/CSP guard run as npm scripts
(`npm run package`, `npm test`). The extension is no longer free of Gradle wrapping:
its source imports the generated `rust-wasm/pkg` package, so `./gradlew rustWasm` (and
therefore the pinned Rust toolchain and `build/rust-tools` cache) must run before any
command that resolves that import — `npm run build`, `npm run package`, `npm run
typecheck`, the Vitest suites and the Playwright browser tests. The
`check-web-extension.yml` lint, unit-tests and browser-tests jobs and
`build-web-extension.yml` do this explicitly; `npm run package` still never touches
the APK. Developer Node/npm are not pinned —
`engines.node >= 22.0.0` is a floor; the supply-chain check asks for exactly Node 26.8.1.

## Upgrading any pinned tool

Every step is mandatory.

1. **Change the human-readable version and the immutable digest or hash together**, in one commit and
   in every pin location of the table above.
2. **Regenerate and review the affected committed lockfile** with least drift:
   - npm: `npm install --package-lock-only` in the affected tree (`web-extension`, `native-bridge`,
     `protocol` or `verify/`).
   - Cargo: `cargo update -p <crate> --precise <new-version>` without `--locked` for that command only.
   - Verification cargo tools: bump `verify/cargo-tools.toml` and let
     `./gradlew verifyCargoCyclonedx verifyCargoDeny` reinstall.
   CI uses `npm ci` and Cargo `--locked`; it never repairs drift.
3. **Review tool and runner-image release notes.** A new R8, resource packer or bundler is the most
   likely source of different bytes, and runner images change under a stable label.
4. **Update lifecycle and license exceptions only with package text and a reason**, for the exact
   package and version ([supply-chain check](#supply-chain-check)).
5. **Check locally**: the node's tests, `verify/verify-supply-chain.sh`, and for the installers the
   label `compare-installer-builds` on the pull request.

If a tool gives different bytes at its new version, pin or configure around it and record the finding
here.

The Play "dependency metadata" block (`dependenciesInfo`) is disabled: it is encrypted with a Google
key and can never be reproduced.
