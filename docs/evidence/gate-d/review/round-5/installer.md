# Gate D round 5: installer and supply chain

Reviewed `eef7c1c7e073df7605807f7c414fb526f00b614f` against `23f520e55579203b5c90bae92cac68efbef02ca6`.

## Round 4 finding

- **First publication could overwrite a concurrently created registration — fixed.** When the destination was absent at examination, the publication path now uses the no-replace rename relative to the opened directory. If a destination appears after the absence check, the rename fails with `EEXIST`, reported as `UnsafePath`, and leaves the destination intact (`native-bridge/installer/src/platform/native/registration_folder.rs:257–294`). The regression test `a_first_publication_renames_onto_no_entry_that_appeared` checks the rename directly against a destination that appeared and verifies its bytes are preserved (`native-bridge/installer/src/platform/native.rs:1478–1494`). The Darwin flag and function signature match the existing installer use in `native-bridge/installer/src/platform/macos.rs:1283–1307`.

## New findings

None in the installer diff.

## Verification and scope

`cargo test --manifest-path native-bridge/installer/Cargo.toml --locked --offline --quiet`: 268 tests passed on Linux, including the regression test. The macOS and Windows paths were not run on their native platforms. No supply-chain checker files changed; live supply-chain checks, signing, notarization, hosted rebuilds, devices, and the separate extension/privacy changes were not reviewed.

Verdict: 0 critical, 0 high, 0 medium, 0 low
