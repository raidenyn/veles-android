# installer-package-trust Specification

## Purpose

Which files an installer may run and register, and where it may write on the computer of a user.

## Requirements

### Requirement: Programs come only from files that were checked
The installer MUST check the signature of the package files again after it copied them into the installation, and before it takes any program from them. The files MUST have the signer and the content that were accepted at
the start. Any difference MUST end the installation, remove the copied files and leave an earlier installation as it was.

#### Scenario: Package changes after the first check
- **WHEN** a file of the package is replaced after the first signature check and before it is copied
- **THEN** the installation is refused, no maintenance program and no registration is written, and an earlier version still works

#### Scenario: Unchanged package
- **WHEN** the package does not change
- **THEN** the installed programs are the ones covered by the signature check

### Requirement: Both halves of the registration are kept in order
On Windows the installer MUST look at the manifest file and at the registry value separately. It MUST change or remove only a half that is its own, and MUST refuse when a half belongs to somebody else. When the content of a removed half
cannot be proved, uninstall MUST change nothing and ask for a recovery.

#### Scenario: Registry value is missing
- **WHEN** the registry value was deleted and the manifest file is there
- **THEN** the installation is reported as damaged, and repair writes the value again

#### Scenario: Manifest file is missing
- **WHEN** the manifest file was deleted and the own registry value is there
- **THEN** repair writes the file again, and uninstall removes the value

#### Scenario: Registry value of another program
- **WHEN** the registry value points to a file that is not the installer's
- **THEN** repair and uninstall do not change it

### Requirement: Registration stays inside the user's own folders
On macOS the installer MUST check each folder from the user's home folder to Chrome's registration folder and MUST refuse a link in place of one, for writing, reading and removing. It MUST tell the user the reason.

#### Scenario: Linked Chrome folder
- **WHEN** one of these folders is a link to another place
- **THEN** install and uninstall are refused with the reason, and the other place is unchanged

#### Scenario: Folders do not exist yet
- **WHEN** Chrome was never started and the folders are missing
- **THEN** the installer creates them and installs

### Requirement: A production package names only the production extension
The build of a production installer MUST accept only the alias of the production extension, and MUST refuse the alias of another channel and every raw id. That this alias holds a placeholder until the store id exists MUST be visible as an open row of Gate D.

#### Scenario: Another channel
- **WHEN** a production build names the test alias, the development alias or a raw id
- **THEN** the build fails

#### Scenario: Placeholder
- **WHEN** a production build names the production alias while it holds the development id
- **THEN** the build works, and the Gate D row for the store id is not run
