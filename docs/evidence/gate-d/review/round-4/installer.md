# Gate D round 4: installer and supply chain

Reviewed `23f520e55579203b5c90bae92cac68efbef02ca6` against `66294bb712b7d42d66365f6d931e15d37caefc3a`. No supply-chain checker files changed in this range.

## Round 3 finding

- **macOS registration mutations lost the leaf identity check — fixed.** Publication checks the live and staging names, cleanup checks the staging name, and removal checks the live name. The file being checked stays open, and comparisons use device and inode without following links (`native-bridge/installer/src/platform/native/registration_folder.rs:224–279`). The three new leaf-exchange tests passed on Linux: `publication_replaces_no_entry_that_it_did_not_examine`, `an_exchanged_staging_file_is_neither_published_nor_removed`, and `removal_unlinks_only_the_examined_manifest`. The checks do not make the subsequent mutation atomic.

## New finding

- **Low — first publication can still overwrite a concurrently created registration.** `native-bridge/installer/src/platform/native/registration_folder.rs:245–265,277–286`. If the destination was absent and another process creates its manifest after `is_absent` but before `renameat`, the rename overwrites that new manifest. Darwin supports an atomic no-replace rename for the absent-destination case; the installer already uses `renameatx_np(RENAME_EXCL)` elsewhere (`native-bridge/installer/src/platform/macos.rs:2021–2025`). This closes the destination-creation race specifically; it does not make inode-checked replacement or unlink atomic.

## Decision and verification limits

- D6: accept worker approval as the cancellation commit point as specified, with expiry still checked before writing. This is a judgment on the contract; the clipboard implementation was outside the installer review.
- `cargo test --manifest-path native-bridge/installer/Cargo.toml --locked --offline --quiet`: 267 passed on Linux. The targeted native installer module run passed all 13 tests. No native macOS or Windows run, live supply-chain pipeline, signing, notarization, hosted rebuild or device checks were run in this review. Other product surfaces were outside this assignment.

Verdict: 0 critical, 0 high, 0 medium, 1 low
