## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `verify/verify-supply-chain.sh` runs the checkers one
after the other. Each throws at the first violation: an error with `exitCode` 1 is a mismatch, any other error ends with 2.
`workflow-contracts.test.mjs` checks the GitHub workflows as text and proves its own rules with altered workflows.

## Goals / Non-Goals

**Goals:**

- The 17 functions and every function split from them score 15 or less.
- The same observable behaviour: results, messages, exit codes, reports, and which violation is reported first.

**Non-Goals:**

- Other functions, new files, or a stricter or wider policy.
- Functions of `scripts/`, `protocol/` and `build.gradle.kts` that are still on the list.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Order.** Every check runs in the old order, since the first violation is the one that is reported.
- **Exports.** Exported functions keep their names, parameters and results. New functions are private to their file.
- **Comment strippers.** In `codeWithoutStringsAndComments` a string becomes spaces, one for an escape sequence, and a block comment becomes one space. In `codeWithoutComments` a string stays and a block comment leaves nothing. A line comment leaves its newline in both. A comment that never ends cuts the text there.
- **Remote code scan.** The rules run in the order `npx`, piped download, remote CSP, updater, floating download.
- **Cargo build scripts.** A source without a readable checksum file is skipped. A checksum file that holds the JSON value `null` is not: it still fails when it is used. So "not readable" is `undefined`, never `null`.
- **Npm install scripts.** When the installed copy cannot be read, only an optional package falls back to its locked archive.
- **Vendored crate.** The order is recorded hashes, reverse patch, upstream checksum, crate metadata, tree manifest, host manifest and lock. The temporary folder is removed on every exit.
- **SBOMs.** The root's `purl` stays in the set of known references even when it is missing, because a dependency without a `ref` is then accepted, as today.
- **Flow mappings.** A value ends at a comma of its own level, at the closing brace of its mapping or at the end of the line. Quotes hide all three.

## Risks / Trade-offs

- [A policy check silently accepts more than before] → old and new code were compared on input that violates each rule, with planted faults as the proof that the comparison sees them.
- [A check that only runs on real data changes] → the real checkers run on this repository with the old and the new code, and their reports are compared.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
