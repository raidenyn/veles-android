# Cryptographic review, round 8

**Reviewed commit:** `c5e49ed8659b699512616cd1d8d5ea72906320cd`, compared with `23f520e55579203b5c90bae92cac68efbef02ca6`.

**Result:** the cryptographic code did not change. There are no new findings.

## 1. What changed in the part

`git diff` is empty for `rust/` (SPAKE2 core, JNI and WASM entries, manifest, lock file, toolchain), `protocol/`,
`web-extension/src/pairing`, `web-extension/src/session`, `web-extension/src/trust`, the extension's lock file, and the
source, lock file and vendored crates of the native host. In the Android production code only `SharingService.kt` changed.

| Change that touches the part | Judgement |
|---|---|
| `SharingService.kt`: the session coroutines run on `sessionDispatcher` instead of a fixed `Dispatchers.Default` | No effect in the app. The default value is `Dispatchers.Default`, the property is `internal`, and only `SharingServiceTest` sets it. Handshake, record counters, pairing window and guess budget are not touched. |
| `connector.ts`, `automatic-copy.ts`, `history.ts`, `automatic-copies.ts`, `services.ts`: `remainingMillis` in the copy request | Runs after a record was opened. Uses no key, nonce or random value except the existing `crypto.randomUUID()` copy id. The expiry logic belongs to the privacy part. |
| `verify/check-release-apk.mjs`, `verify/lib/apk-native.mjs`: check of the native libraries | Correct for the crypto core. The two allowed names are the only `no_mangle` entries of `lib.rs` without the feature `conformance`; the entry of that feature is refused by name. A missing core, a missing entry and an unreadable library fail. |
| `android/app/build.gradle.kts`: task `releaseSbom` | Only reads the resolved release dependencies and writes a list. It does not change what is packaged. |
| `verify/check-network.mjs`, licence checks, workflows, installer rename, host process tests | No cryptographic content. They belong to the other parts. |

The matrix and findings entries of this part agree with the reports: CRYPTO-01 and CRYPTO-03 fixed, CRYPTO-02 accepted by the owner.
The round 4 conclusions about pairing, guess limits, reconnect and record protection still apply, because their code is identical.

## 2. New findings

None.

## 3. Runs

- `cargo test --offline --locked` for the Rust core: 25 passed, 1 ignored. With `--features conformance`: 28 passed, 1 ignored.
- `node --test protocol`: 181 passed.
- `node --test` of the release APK and network checks: 39 passed. `check-network.mjs` passed on the tree.
- Extension tests of pairing, session, copy requests and history (`vitest`): 377 passed, 1 skipped.
- `check-release-apk.mjs` on a release APK already present in the worktree: 9 native libraries match. The APK was not built
  for this review, and its source commit was not established.

## 4. Not reviewed

- The unchanged cryptographic code was not analysed again; this round rests on the empty diff and the earlier reports.
- The Android unit tests were not run.
- Real phones, a real restart, memory erasure and timing on real hardware.
- Whether the packaged libraries match the source. The new APK check looks at names, sections and exports, not at the code.
- Expiry of copies, installer, host tests, SBOM, licence and store-text checks beyond their effect on this part.

Verdict: 0 critical, 0 high, 0 medium, 0 low
