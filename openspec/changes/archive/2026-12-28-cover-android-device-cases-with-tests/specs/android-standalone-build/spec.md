## ADDED Requirements

### Requirement: The Android build does not evaluate root build files
The Android build MUST NOT evaluate the root build files `build.gradle.kts`, `settings.gradle.kts` and `gradle.properties`.

#### Scenario: Root build files are absent
- **WHEN** the Android build runs in a copy of the tree without the root build files
- **THEN** it succeeds

### Requirement: The Android build reads a closed list of paths outside `android/`
The Android build SHALL access only these paths outside `android/`: the `rust/` build, `protocol/` fixtures, the recorded run of the locked phone in `docs/evidence/` as a unit-test input, the wrapper and `.java-version`, the shared hook script, generated outputs under the repository-root `build/` and Git metadata. Within `android/` it may read the local, git-ignored fixture signing inputs under `android/config/android_keys/`.

#### Scenario: The recorded run changes
- **WHEN** the recorded run that a unit test replays is changed
- **THEN** the unit tests run again and are not reported as up to date

## MODIFIED Requirements

### Requirement: Android lives in an independent build under `android/`
All Android application code and build configuration SHALL live under `android/`: the `app` module at `android/app/`, the test-only module at `android/system-tests/`, its own `settings.gradle.kts`, `build.gradle.kts`, `gradle.properties`, `gradle/libs.versions.toml`, `config/detekt/`, Spotless Kotlin configuration and `.editorconfig`.

#### Scenario: Build alone
- **WHEN** a developer runs `cd android && ./gradlew assembleDebug`
- **THEN** the debug APK is built without evaluating the root build

#### Scenario: Kotlin formatting check
- **WHEN** `spotlessCheck` runs at the Android build root
- **THEN** it verifies the formatting of Kotlin sources under `android/` against the rules of `android/.editorconfig`

#### Scenario: Release build
- **WHEN** `./gradlew assembleRelease` runs in `android/`
- **THEN** no APK of the test-only module is built
