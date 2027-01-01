# supply-chain-policy Specification

## Purpose

What the repository checks in the dependencies and scripts that a release is built from.

## Requirements

### Requirement: Every build script of a Rust dependency is checked
The supply-chain check MUST read the build script of each locked Rust crate from its archive, after the archive's checksum matched the lock file, whatever file name the crate gives it. A missing archive, a wrong checksum
or a named script that is missing MUST fail the check. A script that names a web address or a download tool outside comments MUST fail unless this exact file was reviewed.

#### Scenario: Script with another name
- **WHEN** a locked crate names `src-rs/build.rs` as its build script and this file downloads something
- **THEN** the check fails and names crate and file

#### Scenario: Unpacked copy was changed
- **WHEN** the unpacked copy of a crate differs from its archive in any file, a module beside the build script included, or holds a file that the archive does not
- **THEN** the check fails and names the crate, so that the copy cargo builds is never taken for the checked one

#### Scenario: Comment sign inside a string
- **WHEN** a script holds a string with `/*` and a download after it
- **THEN** the download is found

### Requirement: All install hooks of an npm package are reviewed
For each npm package with install hooks, the check MUST compare the full set of `preinstall`, `install`, `postinstall` and the implicit native build with the reviewed set.

#### Scenario: Second hook
- **WHEN** a package has a reviewed `install` hook and a `postinstall` hook that nobody reviewed
- **THEN** the check fails and names the package and the hook

### Requirement: The search for remote code covers everything a release runs
The remote-code check MUST read the extension's `package.json` and each local workflow that the release workflow calls. A called workflow that is not in its list MUST fail a test.

#### Scenario: Download in a package script
- **WHEN** a script in the extension's `package.json` downloads and runs code
- **THEN** the check fails and names the file

#### Scenario: New called workflow
- **WHEN** the release workflow calls a workflow that the check does not list
- **THEN** a test fails and names the workflow
