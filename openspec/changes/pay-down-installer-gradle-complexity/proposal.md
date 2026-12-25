## Why

`registerInstallerProducer` in the root `build.gradle.kts` scores 77 on cognitive complexity, five times the repository's limit of 15. It wires every step that turns the source into a Windows or macOS installer, so a mistake there reaches a release. In one function of about 460 lines such a mistake is hard to see in review. This change takes the function off the baseline list.

## What Changes

- Split `registerInstallerProducer` into a class with one function for each task it registers, in the same file and with no behaviour change. Score 77 → every function at 10 or less.
- Let the installer's build contract test follow the two functions that hold the PDB and dSYM code, and let it require that the symbol task runs both.
- Remove the entry from `verify/complexity/baseline.tsv` with the update command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs`.

## Impact

- Code: `build.gradle.kts` and `native-bridge/installer/scripts/test_build_contract.py`. Task names, wiring, commands and outputs stay the same.
- Tooling data: `verify/complexity/baseline.tsv`.
