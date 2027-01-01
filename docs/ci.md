# CI: component tree, PR title check, commit guard

`ci.yml` runs on pull requests to `master` and on pushes to `master`. It does not run one flat list of
jobs. A `changes` job decides which components a change touches, and each affected component (a node of
`.github/components.json`) calls its own reusable check workflow. Checks are reported as
`<node> / <check>`, for example `android / lint` or `native-host / compile (macos)`.

Only two checks are required on `master`:

| Required check | Workflow | What it means |
|---|---|---|
| `ci-ok` | `ci.yml` | `changes` succeeded and every selected node (and `commit-guard` on a push) succeeded |
| `pr-title` | `pr-title.yml` | the PR title and body, the future squash commit, are a Conventional Commit |

Every other check reports a status but is not required. Skipped nodes do not block `ci-ok`.

For the superspec workflow these two are the whole documented set at the ready gate. The verify step runs before
a pull request exists. Its project checks are `node .agents/harness/verify-gate/cli.mjs run turn-end` and,
when the change needs one, the real-device run. The push gate ([hook-delivered rules](hook-delivered-rules.md#the-push-proof)) follows before the push.

## Tree

```
ci.yml
├── changes            components.py check + last-green selection -> one boolean output per node
├── android            check-android.yml         lint | unit-tests | release-hook-guard | instrumented-tests
├── web-extension      check-web-extension.yml   lint | unit-tests | browser-tests
├── installer          check-installer.yml       lint | unit-tests (linux, windows, macos) | scripts-tests
├── rust               check-rust.yml            lint | unit-tests | jni-integration
├── protocol           check-protocol.yml        contract-tests
├── native-host        check-native-host.yml     lint | unit-tests (linux, windows, macos) | build-contract
│                                                | compile (windows, macos)
├── bridge-scaffold    check-bridge-scaffold.yml lint | unit-tests
├── supply-chain       build-supply-chain.yml    build (SBOM, licence, audit and remote-code policy)
├── tooling            check-tooling.yml         unit-tests
├── docs               check-docs.yml            agent-files | unit-tests
├── complexity         check-complexity.yml      check
├── commit-guard       push to master only
└── ci-ok              always()
```

What each check runs:

| Check | Commands |
|---|---|
| `android / lint` | `spotlessCheck`, `detekt`, the raw `android.util.Log` guard, `lintDebug` |
| `android / unit-tests` | `testDebugUnitTest` |
| `android / release-hook-guard` | `:app:releaseHookGuard` (also runs `:app:releasePermissionGuard`) |
| `android / instrumented-tests` | `connectedDebugAndroidTest` of `:app` and `:system-tests` on an API 33 emulator (KVM) |
| `web-extension / lint` | `./gradlew rustWasm`, `npm run format:check`, `npm run lint`, `npm run typecheck` |
| `web-extension / unit-tests` | `./gradlew rustWasm`, `npm test`, `npm run build && npm run test:bundle` |
| `web-extension / browser-tests` | `./gradlew rustWasm`, `npm run build`, Playwright Chromium, `npm run test:browser` (its last script, `test-host-browser.mjs`, registers a simulated Native Messaging host that Chromium starts) |
| `rust / lint` | `rustFormat`, `rustLint` (host, WASM and Android targets) |
| `rust / unit-tests` | `rustTest` (native and WASM) |
| `rust / jni-integration` | the clean contract in one job, in this order: `assembleDebug` (root alias), `verify-apk-jni.sh`, `rustHostJni`, `rustWasm`, extension `npm ci && npm run build`, `./gradlew clean`, `assert-clean.sh`, `assembleDebug` (root alias), `verify-apk-jni.sh`, then the Rust tool cache refill |
| `protocol / contract-tests` | `protocolCheck` |
| `native-host / lint` | `bridgeHostToolchainCheck`, `bridgeHostFormat`, `bridgeHostLint` (Linux) |
| `native-host / unit-tests (linux)` | `bridgeHostTest bridgeHostFuzzSmoke`; the seeded parser driver runs on this one platform |
| `native-host / unit-tests (windows, macos)` | `bridgeHostToolchainCheck bridgeHostFormat bridgeHostLint bridgeHostTest`; lint runs here as well because clippy only sees the cfg-gated WinRT / CoreBluetooth adapters on their own OS |
| `native-host / build-contract` | `python3 -m unittest discover -s native-bridge/host/scripts -p 'test_*.py'`, `python3 native-bridge/host/scripts/physical-matrix.py --check-matrix` |
| `native-host / compile (windows, macos)` | `bridgeHostBuild`; uploads the CI artifacts `native-host-windows` (exe + `SHA256SUMS`) and `native-host-macos` (mode-preserving tar + `.sha256`). These are uploaded on every run of this node, an intentional exception to "no label, no component artifact": they are check artifacts, never release assets |
| `installer / lint` | `bridgeInstallerFormat`, `bridgeInstallerLint` (Linux) |
| `installer / unit-tests (linux)` | `bridgeInstallerTest` |
| `installer / unit-tests (windows, macos)` | `bridgeInstallerFormat bridgeInstallerLint bridgeInstallerTest`; on Windows the last one also runs `tests/native_windows.rs` with the debug fixture trust |
| `installer / scripts-tests` | `bridgeInstallerScriptsTest` (all installer Python suites, including its `test_build_contract.py`) |
| `bridge-scaffold / lint` | `bridgeFormat`, `bridgeLint`, `bridgeTypecheck`, `bridgeRustFormat`, `bridgeRustLint` |
| `bridge-scaffold / unit-tests` | `bridgeNpmTest`, `bridgeRustTest` |
| `supply-chain / build` | `verify/verify-supply-chain.sh` and the report upload (`build-supply-chain.yml`, shared with `publish-release.yml`) |
| `tooling / unit-tests` | `node --test verify/test/workflow-contracts.test.mjs`, `check` of every agent harness tool in `.agents/harness/lock.json`, `node --test scripts/hooked-rules.test.mjs` (the hook-delivered rules against the real hook), `./gradlew scriptsTest` |
| `docs / agent-files` | `python3 docs/checks/check_offline.py --root .`, `python3 docs/checks/check_agent_files.py --root .`, `node .agents/harness/instruction-files/cli.mjs lint`, `node .agents/harness/rule-engine/cli.mjs check` and `pointers --check`, `python3 docs/checks/check_site.py --root .` |
| `docs / unit-tests` | `python3 -m unittest discover -s docs/checks -p 'test_*.py'` |
| `complexity / check` | `python3 -I verify/complexity/cli.py install`, the check's tests in `verify/complexity/tests`, then `cli.py check --full --require-base` on the full history ([cognitive complexity](cognitive-complexity.md)) |

The extension jobs import the generated WASM package, so each one activates the pinned
Rust toolchain, restores `build/rust-tools` and runs `./gradlew rustWasm` before `npm ci`
and the TS commands. `build-web-extension.yml` does the same before its build/package
chain. `check-rust.yml`'s `jni-integration` builds both test-only Rust outputs
(`rustHostJni`, `rustWasm`) before it builds the extension, and the clean contract still
removes them afterwards.

Each command that ran in CI before the split runs in exactly one check workflow. The workflow contract
suite (`verify/test/workflow-contracts.test.mjs`) holds that inventory and fails if a command is lost or
duplicated. CI checks never upload a release APK or an extension zip: those come only from label-driven PR
builds and changed-only master builds in `release-build.yml`; signed products come only from `publish-release.yml` (`docs/releasing.md`).

## Builds that a label asks for

Labelled pull requests build artifacts outside the checks above: `build-android` and
`build-web-extension` (`release-build.yml`), `build-windows-installer` and `build-macos-installer`
(`build-pr-installers.yml`), and `compare-installer-builds` (`compare-installer-builds.yml`).

`compare-installer-builds` builds the unsigned installer inputs of the pull request's head twice for
each platform, on separate runners, and compares them ([releasing](releasing.md#two-builds-of-the-installer-inputs)).
It starts only when the label is added, on a draft too, and after an approval of the secret-free
`native-installer-debug` environment. It is no required check, and a later push does not repeat it.

## Node selection

`changes` checks out the full history and keeps the same step order: select, check the map, fail on
unaccounted paths. Selection writes the `<node>=true|false` outputs first, then the
`scripts/components.py check` step validates every tracked file, then the failure step fails the job
when the selection reported an unaccounted changed path. The selected nodes still run and `ci-ok` fails.

The base and the selection mode differ by event:

- **First pull request run** (no evidence head): each node is diffed against `git merge-base
  origin/<base branch> HEAD`, without rename detection, so a file moved from one component to another
  selects both.
- **Later pull request runs**: `scripts/last_green.py` looks up each node's newest green head and passes
  it as `bases.json`; `components.py changed` diffs each node from that head to
  `github.event.pull_request.head.sha`. Master movement after the evidence head is ignored because the
  evidence head is an ancestor of the pull request head.
- **Push to `master`**: every node is selected with `--all`; the Actions API is never called. Ownership
  validation still runs on `github.event.before..HEAD`.
- **API failure**: a non-zero `last_green.py` exit makes `changes` emit
  `::warning::last-green evidence unavailable; selecting every node`, select every node with `--all`
  (reason `fallback` in the summary) and still validate ownership on the full diff.

A node with no usable evidence head falls back to the merge-base diff per node; it runs only when a
path it owns changed against the merge base. A missing or all-zero base, a global path, an unaccounted
path or a base that is not in the history selects every node.

`last_green.py` decides "green" as one complete attempt: a completed `ci.yml` `pull_request` run for an
ancestor of the pull request head that belongs to this pull request (for fork pull requests whose
`pull_requests` list is empty, the head repository and ref must match), whose pinned attempt has every
job in the node's declared `jobs` set with conclusion `success` and no extra `<node> / ...` job.
Skipped, neutral, cancelled, failed, running and missing jobs do not count, and results of different
runs or attempts are never combined. Evidence is used only when the component map's normalised
selection definition at that head equals the current one. The lookup is bounded (20 candidate heads and
100 API calls by default); running out of budget degrades to per-node merge-base selection, not an
error.

`changes` appends `summary.md` to the job summary: one row per node with `run`/`skip`, the evidence head
or `none`, and the reason (`never passed`, `incompatible map`, `changed since <sha>`,
`unchanged since <sha>` or `fallback`).

The rules for each changed path:

| Changed path matches | Selects |
|---|---|
| a node's `paths` | that node (and every other node that lists it) |
| a node's `ci-paths` | that node; these are check-only inputs (lint config, verifier scripts, documentation a gate reads) that never cut a release |
| a node's `release-paths` | nothing in CI; these are release-only inputs (they still count for release attribution) |
| `global-overrides` | exactly the listed nodes instead of every node, or, for a file some node's `paths` already own, instead of those nodes; it applies to global paths and to owned files alike and never changes release attribution |
| `basename-owners` | the listed nodes in addition to the nodes a file's path selects, for any file with that basename in any directory; never changes release attribution |
| `retired-paths` | the listed nodes; a prefix or an exact file name is accounted for validation even when it no longer exists |
| `global` (`.github/`, `gradle/`, the wrapper, `.java-version`) | every node |
| `ci-global` | every node; check-only, never cuts a release |
| `unowned` (`site/`, `LICENSE`, `.gitignore`, ...) | nothing |
| nothing above (unaccounted) | every node, and `changes` fails after writing the outputs |

The root build files (`build.gradle.kts`, `settings.gradle.kts`, `gradle.properties`) are not global: they
are paths of every node except `android` and `docs`, because the docs checks do not
use Gradle.

Current overrides: `.github/components.json` selects `tooling` and `docs`;
`.github/workflows/check-android.yml` and `.github/workflows/build-android.yml` select `android`,
`tooling` and `installer`; `.github/workflows/check-docs.yml` selects `docs` and `tooling`, because the
tooling all-workflow release boundary and `assertDocsCheckWorkflow` own it, the installer suite exempts
it by name, and the remote-code scanner does not scan it; `.github/CODEOWNERS` selects `docs`; every
nested node `AGENTS.md` selects `docs`, so a guidance edit normally selects only `docs`. The exception
is `native-bridge/host/AGENTS.md`, which also selects `native-host` because the host build-contract suite
reads that file. `verify/complexity/baseline.tsv` selects only `complexity`. `spikes/` holds research harnesses that only `complexity` checks, so a change there also selects only `complexity`. `docs/AGENTS.md` and `native-bridge/AGENTS.md` need no override because `docs` owns them
through its `paths`.

`basename-owners` maps `AGENTS.md`, `CLAUDE.md` and `CLAUDE.local.md` to `docs`, so a new nested guidance
file or a `/init` output selects the docs check on its pull request even when no override exists yet.

`docs/checks/` is guarded by the docs node's offline guard, not the remote-code scan: the guard allows
only standard-library imports and `git` subprocesses. `supply-chain` lists `verify/lib/` and every
tracked top-level `verify/` file except `AGENTS.md`, and `verify/complexity/`, in its `paths`, while `verify/test/` belongs to
`tooling` alone; other nodes read some of those files through their own `paths` or `ci-paths`. The file
lists are exact, so a new top-level `verify/` file is unaccounted until the map names it.

A path that a gate reads from a `docs`-owned file is added to the reading node's `ci-paths`, so a
documentation-only edit cannot pass pull request CI and fail on `master`: `docs/reproducible-builds.md`
selects `native-host` in addition to `docs`, and `docs/otp-25-installers.md` selects `installer`.

The same rule covers test inputs: the `android` `ci-paths` name the recorded run of the locked phone that
`LockedPhoneTest` replays, and the `web-extension` `ci-paths` name `android/system-tests/` and the Android
test folders that `coverage.json` names, so the check of the table runs when only one of those tests
changes.

Every node also declares `jobs`, its expected job display names without the `<node> / ` prefix; the
workflow contract suite derives them from the reusable workflow each caller invokes and fails on drift,
on a matrix job and on any shape it cannot derive.

Because every workflow file is under `.github/`, a workflow edit selects every node unless a
`global-overrides` entry names it. The two Android workflows select only `android`, `tooling` and
`installer`, because the tooling workflow contract suite and the installer `scripts-tests` read them.
`check-docs.yml` selects only `docs` and `tooling` for the reason above. Every other workflow, such as
`ci.yml`, `check-rust.yml`, `build-rust.yml` and `publish-release.yml`, stays global and still selects
every node, including `native-host / build-contract` and `installer / scripts-tests`, which own the two
Python build-contract suites.

Node jobs use `if: !cancelled() && needs.changes.outputs.<node> == 'true'`, so when `changes` writes its
outputs and then fails (an unaccounted path), the selected nodes still run and `ci-ok` still fails.

The top-level `permissions` stays `contents: read`. The `changes` job declares `contents: read`,
`actions: read` and `pull-requests: read` (a job-level mapping replaces the inherited one) and uses no
secret, so pull request runs from forks can read their own evidence with the read-only token.

## Last-green kill switch and rollback

Set the repository variable `CI_LAST_GREEN=off` to make every pull request run behave like a first run
(no evidence heads, merge-base selection) without changing the workflow. `scripts/last_green.py` then
returns `null` for every node and exits 0 without calling the API.

To roll back the optimisation entirely, keep `CI_LAST_GREEN=off` or revert the `changes` job commit.
`release-build.yml` keeps its own before-based `components.py changed --base "$BEFORE"` selection and is
unaffected either way.

## ci-ok

`ci-ok` runs with `if: always()` and needs `changes`, every node and `commit-guard`. It fails when
`changes` did not succeed, or when any needed job's result is anything but `success` or `skipped`. That
includes `abandoned`, which GitHub reports when a job never got a runner: rerun that job.

## PR title check

`pr-title.yml` runs on `pull_request` types `opened`, `edited`, `reopened` and `synchronize`. No other
workflow triggers on `edited`, so editing a title re-runs only this check. It:

1. checks out the PR's base commit, not the head;
2. joins the title, a blank line and the body and runs the base commit's
   `.agents/harness/commits/cli.mjs lint --title` on them, with that commit's `.agents/harness.json`;
3. passes the title and body through `env:` (`PR_TITLE`, `PR_BODY`), never interpolated into a script, so
   a title such as ``feat: `rm -rf /` $(id)`` is validated as text.

GitHub appends ` (#<PR number>)` to the squash commit title. The validator does not count one such trailing
suffix towards the 100-character header limit, so a title that passes `pr-title` also passes
`commit-guard` after the merge.

`--title` judges the message as written. The hook's `--file` mode and the tool's `--range` mode accept
git-generated subjects such as `Revert "..."` and `fixup! ...`, so CI uses neither. The message travels as one
argument, so a body near 128 KiB fails the job, as it already did as an environment variable.

The job never runs a validator from the PR head. A pull request must be up to date with `master` before it
merges, so its base commit has the tool.

Limitation: a PR can edit `pr-title.yml` itself. The check protects against mistakes by trusted
collaborators, not against a malicious workflow editor. `commit-guard` is the backstop.

## Commit guard

`ci.yml` groups runs per ref for pull requests and per commit SHA for master pushes (`group: ci-${{
github.event_name == 'pull_request' && github.ref || github.sha }}`) and cancels superseded runs for pull
requests only (`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`). A shared push group would
not be enough: GitHub keeps one pending run per group and drops the older pending one when a newer push
arrives. Each master push therefore runs in its own group and is neither cancelled nor dropped, because the
next push validates only its own range and a skipped `commit-guard` would leave the earlier commits
unchecked. `release-build.yml` uses the same shape (`release-build-` prefix) for its changed-only builds.

On a push to `master`, `commit-guard` runs `.agents/harness/commits/cli.mjs lint --title` on every commit in
`git rev-list "$BEFORE..$AFTER"` (only the pushed head when `before` is missing or all zeros) and fails
with an annotation naming each commit that is not a Conventional Commit. The release planner ignores such
commits.

## Git hooks

`./gradlew installGitHooks` sets `git core.hooksPath=.githooks`, which activates two hook scripts. It is
also wired into `:app:preBuild`, acts only when `core.hooksPath` is unset (otherwise it warns and leaves
the existing value alone, so the hooks are not active) and is skipped when `CI=true`. The same task is
shared by the root and the independent Android build.

`commit-msg` runs `.agents/harness/commits/cli.mjs lint --file` and rejects a message that is not a
Conventional Commit. It needs Node 24 or newer on `PATH` and no Python; without that Node it rejects the
commit and says so. It accepts git-generated subjects, skips comment lines and ignores text below a scissors
line; `commit-guard` judges the whole message.
`pre-commit` scans the staged changes for secrets with gitleaks and the repository's `.gitleaks.toml`,
redacting every value it reports. The binary is the gitleaks version pinned in
`scripts/release-tools.toml`; `./gradlew installGitleaks` installs it into `build/release-tools/gitleaks/`
after checking the archive's SHA-256, and a non-empty `VELES_GITLEAKS` overrides the path. The scan has
four outcomes:

| Outcome | What the hook does |
|---|---|
| A staged value matches a rule | Blocks the commit and names the rule and the file, never the value. Remove the value; if it is a false positive, add the narrowest allowlist entry to `.gitleaks.toml` (or a fingerprint to `.gitleaksignore`) with the reason. `git commit --no-verify` bypasses the scan deliberately. |
| Nothing matches | Exits 0 and the commit proceeds. |
| The binary is missing or not executable | Warns naming `./gradlew installGitleaks` and exits 0, so the commit proceeds unscanned. |
| The scanner fails for another reason | Warns that the scan did not run, naming the exit code, and exits 0. |

Both scanners detect recognised token patterns, not everything secret-shaped: a binary keystore
(`*.jks`, `*.keystore`, `*.p12`, `*.pfx`, `*.bks`) or a weak `storePassword=` in `keystore.properties` is
not reported. Signing keys and their passwords stay protected by the `.gitignore` rules
(`android/config/android_keys/`) and must never be committed.

The enforcement model is GitHub push protection plus this hook, with no CI scan job. The hook is the fast,
local gate and is deliberately advisory when it cannot scan; push protection is the server-side backstop
that refuses a push containing a detected secret. Push protection covers supported provider token patterns
only, and a pusher can bypass it with a stated reason, so the local hook and the `.gitignore` rules remain
part of the defence. `./gradlew scriptsTest` installs the pinned gitleaks
first and passes it to the hook tests through `VELES_GITLEAKS`, so the tooling check exercises the real
scanner.

Follow-ups: cover `.gitleaks.toml` and `.gitleaksignore` in `CODEOWNERS` so the scanner configuration
needs a reviewer, and add an always-run CI scan job, since this model has none.

## Future work

These checks do not exist yet. Adding them is outside the component-tree change:

- **protocol lint**: the protocol node has contract tests only, no format or lint of `protocol/`.
- **Swift / NSIS lint**: the installer's SwiftPM frontend and NSIS scripts are compiled by the installer
  producers but not linted or format-checked.
- **actionlint**: workflows are checked by the contract suites, not by `actionlint`.
- **shellcheck**: shell scripts under `rust/scripts/`, `verify/`, `native-bridge/` and `.githooks/` are not
  linted.
- **ruff**: the stdlib Python under `scripts/` and `native-bridge/*/scripts/` is tested but not linted.
- **coverage**: no node reports or gates test coverage.
