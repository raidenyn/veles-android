## 1. Split the shipped code

- [x] 1.1 Split `protocol.rs`, `strict_json.rs` and `fragment.rs`; each function scores 15 or less, the crate's tests pass and the three baseline entries are gone (evidence: bridgeHost format, lint, test, msvc clippy, complexity check --full at 9fce3b6)
- [x] 1.2 Split `ingress.rs`, `admission.rs` and `core.rs`; each function scores 15 or less, the crate's tests pass and the three baseline entries are gone (evidence: bridgeHost format, lint, test, msvc clippy, complexity check --full at 6fe9877)
- [x] 1.3 Split `winrt.rs`; each function scores 15 or less, clippy passes for the Windows target and the three baseline entries are gone (evidence: bridgeHost format, lint, test, msvc clippy, complexity check --full at b361727)

## 2. Split the tests and the smoke driver

- [x] 2.1 Split the test functions, the adversarial model and `main` of the smoke driver; each function scores 15 or less, the tests pass, the smoke driver gives the same result as the base commit and the nine baseline entries are gone (evidence: bridgeHost format, lint, test, msvc clippy, complexity check --full at 600e040)

## 3. Prove

- [x] 3.1 Run the full complexity check and the host's format, lint, test and build tasks; all pass (evidence: check --full, bridgeHost format, lint, test, toolchain check, build, msvc clippy at 600e040)
- [x] 3.2 Run the connector flow in Chrome on Windows with a real phone and this commit's host, and record the results for the pull request (evidence: device-run.md, host and extension of 36639de)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
