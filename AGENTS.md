# AGENTS.md

Veles turns noisy bank OTP notifications into a clean, copy-ready one-time code, on device and
strictly offline — no internet permission, no telemetry. Setup: `CONTRIBUTING.md`; build: `BUILD.md`.

> **Run your agent from the repository root.** Scoped rules in `.agents/rules/` load only from there.

## Node map

Read `<dir>/AGENTS.md` before changing files there; node detail lives in the docs it links.

- `android/` — the Android app: OTP handling, permissions, pairing and the app build/test.
- `web-extension/` — the MV3 browser extension: connector, pairing UI and its npm build/test.
- `rust/` — the shared Rust crypto core: JNI, WASM and host-JVM targets.
- `protocol/` — the versioned external-device protocol contract and its conformance fixtures.
- `native-bridge/` — the Tauri packaging scaffold for the Native Messaging host.
- `native-bridge/host/` — the production Native Messaging host: plain Rust, no Tauri.
- `native-bridge/installer/` — the standalone installer engine and its platform frontends.
- `native-bridge/installer/macos/` — the macOS installer frontend and its signing identity.
- `native-bridge/installer/windows/` — the Windows installer frontend.
- `verify/` — the supply-chain verifier and the repository policy checks.
- `scripts/` — release tooling, Conventional Commits checks and the component map.
- `docs/` — documentation, decision records and the agent-file check.

## Rules

Always on: `.agents/rules/repo-cognitive-complexity.md`, `.agents/rules/repo-no-time-based-tests.md`, `.agents/rules/repo-project-board.md`, `.agents/rules/repo-signing-keys.md`;
node rules are path-scoped and listed in each node's `AGENTS.md`. OpenCode needs the `opencode-rules` plugin pinned in
`opencode.json` (`docs/opencode-rules.md`); do not run `/init`; a parent `CLAUDE.md` hides `AGENTS.md`.

## Hook-delivered rules
<!-- hooked-rules:begin -->
- In a conductor run, hand off the phase before you stop; see task-run. — .agents/harness/conductor-guards/rules/conductor-run.md
- Never edit .agents/harness/: it is an installed release of the tools — .agents/harness/hooked-rules/rules/harness-read-only.md
- Every commit subject and PR title is a Conventional Commit `type(scope): description`; the type guide is delivered when you apply or finalize a change and before `git commit`, `gh pr create` or `gh pr edit`; read this file at those moments if it was not. — .agents/hooked-rules/repo-commit-types.md
- `git push` is denied until `node .agents/harness/verify-gate/cli.mjs run task-end` passed for HEAD; delivered at `openspec instructions finalize` and at a denied push; read this file then if it was not. — .agents/hooked-rules/repo-pre-push-checks.md
- Behaviour changes need automated tests; a change that touches the contract with real devices (Bluetooth, Android system behaviour, how Chrome starts the host, the message format) or behaviour that only a device case checks also needs a run on real devices, stated in the PR or report; delivered at planning, apply, verify and before `gh pr create`; read this file then if it was not. — .agents/hooked-rules/repo-real-device-testing.md
- The verify step uses the verify gate's `turn-end` level, and the device run when the change needs one, as project checks; then the schema's `finalize` step carries the pull request to its merge, and `master` also needs a branch that is not behind, answered and resolved threads, and `ci-ok` with `pr-title`; read this file at verify and finalize if it was not delivered. — .agents/hooked-rules/repo-ship-flow.md
- Superspec: before each step reread its instructions; decide by openspec/decision-policy.md — .agents/hooked-rules/superspec-reminder.md
<!-- hooked-rules:end -->
