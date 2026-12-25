## 1. Split the shipped code

- [x] 1.1 Split `cleanup.rs`, `cleanup/native.rs` and `inventory.rs`; each function scores 15 or less, the crate's tests pass and the four baseline entries are gone (evidence: bridgeInstaller format, lint, test, Windows and macOS clippy, complexity check --full at 5e38771)
- [x] 1.2 Split `platform.rs` and the files in `platform/`; each function scores 15 or less, clippy passes for the Windows and macOS targets and the twelve baseline entries are gone (evidence: bridgeInstaller format, lint, test, Windows and macOS clippy, complexity check --full at 4c2ec91)
- [x] 1.3 Split `operations.rs` and `transaction.rs`; each function scores 15 or less, the crate's tests pass and the ten baseline entries are gone (evidence: bridgeInstaller format, lint, test, Windows and macOS clippy, complexity check --full at 05a01fc)

## 2. Split the tests

- [x] 2.1 Split the eight test functions; each function scores 15 or less, the same tests pass with every assertion kept and the eight baseline entries are gone (evidence: bridgeInstaller format, lint, test, Windows and macOS clippy, complexity check --full at 9254d3b)

## 3. Prove

- [x] 3.1 Run the full complexity check and the installer's format, lint, test and script tasks on Linux, and the crate's tests on a Windows and a macOS machine; all pass (evidence: bridgeInstaller format, lint, test, scripts test, complexity check --full; cargo test 243 passed on Windows and 251 on macOS at c5299e0)
- [x] 3.2 Install, repair, update and uninstall this commit's debug build on Windows and macOS, with Chrome starting the installed host, and record the results for the pull request (evidence: `device-run.md`: every scenario passed on Windows 10.0.26300 and macOS 26.5.2 with Chrome 159, engines built from the code of c5299e0)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
