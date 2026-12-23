## MODIFIED Requirements

### Requirement: Workflow contract suites move with the workflows
Every change that adds, moves, renames or deletes a workflow SHALL update, in the same commit, `verify/test/workflow-contracts.test.mjs`, both `test_build_contract.py` suites and the workflow scopes of `verify/check-remote-code.mjs`, preserving their negative tests. The exception is a workflow listed in the installer suite's `TOOLING_OWNED_WORKFLOWS` tuple: today only `check-docs.yml`, a workflow that `workflow-contracts.test.mjs` pins to a closed command allow-list. Selection by `tooling` alone does not put a workflow on that list. It MUST be covered by `workflow-contracts.test.mjs` and its all-workflow release boundary, and it MUST be exempt by exact name from the installer suite's all-workflows release boundary and absent from the scanner's scopes. The tooling all-workflow release boundary MUST reject every signing name, release environment and publishing command that the installer suite's all-workflows boundary rejects, and a tooling test MUST read those terms from the installer suite's source, failing when it cannot extract them.

#### Scenario: Retired workflow name
- **WHEN** `build-native-host.yml` is deleted
- **THEN** no suite or scanner scope refers to it and the equivalent checks target `check-native-host.yml` and `check-installer.yml`

#### Scenario: New docs workflow
- **WHEN** `check-docs.yml` is added or changed
- **THEN** `verify/test/workflow-contracts.test.mjs` covers it, with negative tests that fail when the workflow installs any package from a registry at run time (including the OpenSpec CLI), declares any `environment:`, or runs `git push`, and neither `check-docs.yml` nor `docs/checks/` is a scope of `verify/check-remote-code.mjs`

#### Scenario: Docs workflow outside the installer boundary
- **WHEN** the installer suite's all-workflows release boundary runs
- **THEN** it skips `check-docs.yml` by exact name and still rejects a signing credential added to any other workflow except `publish-release.yml`

#### Scenario: Installer boundary gains a term
- **WHEN** the installer suite's all-workflows boundary gains a signing name that the tooling signing check does not reject, or its publishing pattern stops matching the tooling one
- **THEN** the tooling suite fails
