//! Maintenance and removal operations (Task 7).
//!
//! [`run_operation`] is the single engine entry point the native frontends call:
//! `inspect`, `install`, `repair`, `rollback` and `uninstall`. Every operation
//! goes through the injected [`Platform`] boundary and the committed receipt and
//! journal documents; no operation reaches into a Chrome profile, a browser
//! database, the OS trust store or the network.
//!
//! # Operation rules
//!
//! * **Inspect** is read-only and lock-free. It reports bounded metadata only
//!   (state, the payload identity and a guidance code) and never a path, a
//!   publisher verdict or a local file listing.
//! * **Install** delegates to Task 6's journaled transaction. A same-version
//!   rerun repairs (the specification's "same-version reruns repair"); an older
//!   release is refused there rather than silently downgrading an installed one,
//!   and the incoming policy is composed against the persisted one.
//! * **Repair** restores missing or damaged managed files of the *installed*
//!   payload from an authenticated same-version package and restores the exact
//!   committed registration. A registration this installer does not own is
//!   reported (`ForeignState`) and never overwritten; repair never re-assesses
//!   trust of local content and never trusts the damaged tree.
//! * **Rollback** re-activates the one retained, verified prior version after
//!   authenticating the signed carrier artifact installed *in place* inside that
//!   immutable version directory, after composing its policy with the persisted
//!   one. Denials accumulate: a correctly signed stale package cannot erase a
//!   recorded denial, and its signer must be authorized under both policies. A
//!   supplied package may only select the recorded prior release; it is never
//!   the retained carrier authority.
//! * **Uninstall** removes only paths the committed receipt owns: the
//!   registration first (after ownership and quiescence validation), then files
//!   and finally the emptied directories, then the receipt. A partially removed
//!   installation is journaled, retried idempotently, and reported
//!   `CleanupPending` - never as a completed uninstall while an owned host or a
//!   deferred deletion remains. A terminal quiescence check runs after deletion
//!   and before success; unowned files are preserved and reported as warnings.
//!
//! Nothing here is trust: a receipt authorizes removal of the exact paths it
//! claims and nothing else, and every claim is re-normalized, scope-checked and
//! content-checked before it is touched.

use std::fs;
use std::io;
use std::path::Path;
use std::time::Duration;

use crate::inventory::{PACKAGE_INVENTORY_FILE, SEALED_INVENTORY_FILE};
use crate::journal::{
    JOURNAL_SCHEMA_VERSION, Journal, JournalClaim, JournalState, ManifestSnapshot, Phase,
    PolicyCarrierRefs, Receipt, ReceiptState,
};
use crate::model::{
    Digest, FailureCode, InstallFailure, InstallReport, InstallResult, Operation, WarningCode,
    canonical_json, select_host,
};
use crate::paths::{
    InstallPaths, JOURNAL_FILE, MAINTENANCE_DIR, RECEIPT_FILE, STAGING_DIR, STATE_DIR,
    VERSIONS_DIR, maintenance_engine_file, maintenance_engine_relative,
    maintenance_relative_is_executable,
};
use crate::platform::{
    AuthenticatedPackage, AuthenticatedSource, InstallLock, OWNERSHIP_SCHEMA_VERSION, OwnedClaim,
    OwnedEntry, OwnedKind, OwnershipRecord, PathKind, Platform, QUIESCENCE_TIMEOUT, Registration,
    RegistrationHalf, RegistrationHalves, ValidatedPath, package_carrier_name, read_no_follow,
    registration_is_owned, require_quiescent_within,
};
use crate::policy::{authorize_package_policy, is_no_broader_than};
use crate::removal::{
    RemovalCoordinator, RemovalRequest, cleanup_helper_digest, cleanup_helper_source,
    discard_staging_residue,
};
use crate::retained::{RETAINED_FILE_NAME, RetainedInstall};
use crate::transaction::{
    STATE_INSTALLED, activate_retained, bound_by_replaced_release, committed_registration, install,
    manifest_for, payload_directories, recover, release_is_usable, verify_installed_host,
};

/// Nothing of this product is installed.
pub const STATE_ABSENT: &str = "absent";
/// An installation exists but its managed state no longer verifies.
pub const STATE_DAMAGED: &str = "damaged";
/// The fixed registration is owned by another product.
pub const STATE_FOREIGN: &str = "foreign";
/// A repair restored the managed tree.
pub const STATE_REPAIRED: &str = "repaired";
/// The installation was removed.
pub const STATE_UNINSTALLED: &str = "uninstalled";
/// A pending transaction must be reconciled before another operation runs.
pub const STATE_RECOVERY_REQUIRED: &str = "recovery-required";

/// Run one installer operation.
///
/// `package` is required by install and repair, and ignored by inspect and
/// uninstall. Rollback does not require it: the authenticated carrier and API
/// metadata of the prior release are retained inside its immutable version
/// directory, and a supplied package may only select that already retained
/// prior release. A package never becomes the prior carrier authority.
pub fn run_operation(
    platform: &impl Platform,
    paths: &InstallPaths,
    operation: Operation,
    package: Option<AuthenticatedPackage>,
) -> InstallResult<InstallReport> {
    run_operation_within(platform, paths, operation, package, QUIESCENCE_TIMEOUT)
}

/// [`run_operation`] with an explicit, clamped quiescence bound.
///
/// The bound is clamped to [`QUIESCENCE_TIMEOUT`] by
/// [`require_quiescent_within`], so no caller can extend the installer's wait;
/// the explicit form exists so portable tests exercise the bounded wait without a
/// ten-second stall, exactly like Task 5's tests.
pub fn run_operation_within(
    platform: &impl Platform,
    paths: &InstallPaths,
    operation: Operation,
    package: Option<AuthenticatedPackage>,
    quiescence: Duration,
) -> InstallResult<InstallReport> {
    let result = dispatch(platform, paths, operation, package, quiescence);
    match result {
        // A failure the operation did not classify still owes the frontend the
        // truth about the prior installation: it is read live, never assumed.
        Err(failure) if !failure.prior_usable => {
            Err(failure.with_prior_usable(installation_is_usable(platform, paths)))
        }
        other => other,
    }
}

fn dispatch(
    platform: &impl Platform,
    paths: &InstallPaths,
    operation: Operation,
    package: Option<AuthenticatedPackage>,
    quiescence: Duration,
) -> InstallResult<InstallReport> {
    // A transaction an earlier process left pending is settled before the requested
    // operation runs, from the same authenticated evidence recovery always uses. This
    // is what makes "Retry" true: without it install, repair and rollback refuse the
    // pending journal and nothing else in the product would ever settle it.
    // Inspection stays read-only, and an interrupted removal is finished only by
    // uninstall itself, whose resumable semantics recovery deliberately does not own.
    if matches!(
        operation,
        Operation::Install | Operation::Repair | Operation::Rollback
    ) && !matches!(Journal::load(platform, paths)?, JournalState::None)
    {
        // Foreign, unsupported and ambiguous states are refused exactly as recovery
        // reports them; the requested operation does not run over them.
        recover(platform, paths)?;
    }
    match operation {
        Operation::Inspect => inspect(platform, paths),
        Operation::Install => {
            let package = package.ok_or_else(|| InstallFailure::new(FailureCode::InvalidInput))?;
            // "Same-version reruns repair": the package is the repair source for
            // the release that is installed. A different version is an ordinary
            // install, which itself refuses a downgrade.
            if same_release(platform, paths, &package)? {
                repair(platform, paths, &package, quiescence)
            } else {
                install(platform, paths, package)
            }
        }
        Operation::Repair => {
            let package =
                package.ok_or_else(|| InstallFailure::new(FailureCode::RepairPackageRequired))?;
            repair(platform, paths, &package, quiescence)
        }
        Operation::Rollback => activate_retained(platform, paths, package.as_ref(), quiescence),
        Operation::Uninstall => uninstall(platform, paths, quiescence),
    }
}

/// Whether `package` is exactly the release the committed receipt names.
fn same_release(
    platform: &impl Platform,
    paths: &InstallPaths,
    package: &AuthenticatedPackage,
) -> InstallResult<bool> {
    let descriptor = package.descriptor();
    let Ok(state) = Receipt::load(platform, paths) else {
        return Ok(false);
    };
    let ReceiptState::Committed(receipt) = state else {
        return Ok(false);
    };
    Ok(receipt.version == descriptor.version && receipt.payload_id == descriptor.payload_id)
}

/// The report of a layout that has no committed receipt. A pointer left alone is nothing
/// installed: install and uninstall both handle it.
fn inspect_without_receipt(halves: RegistrationHalves) -> InstallReport {
    if halves.has_foreign() {
        return foreign_report(None);
    }
    // An owned manifest without a receipt is ambiguous state.
    if halves.manifest == RegistrationHalf::Owned {
        return report(
            Operation::Inspect,
            STATE_RECOVERY_REQUIRED,
            None,
            false,
            Some(FailureCode::RecoveryRequired),
        );
    }
    report(Operation::Inspect, STATE_ABSENT, None, false, None)
}

fn foreign_report(active: Option<Digest>) -> InstallReport {
    report(
        Operation::Inspect,
        STATE_FOREIGN,
        active,
        false,
        Some(FailureCode::ForeignState),
    )
}

/// What the live registration says about the committed release.
fn inspect_registration(
    platform: &impl Platform,
    paths: &InstallPaths,
    receipt: &Receipt,
    halves: RegistrationHalves,
) -> InstallResult<InstallReport> {
    let active = Some(receipt.payload_id);
    if halves.has_foreign() {
        return Ok(foreign_report(active));
    }
    let damaged = |guidance| {
        report(
            Operation::Inspect,
            STATE_DAMAGED,
            active,
            false,
            Some(guidance),
        )
    };
    let live = platform.read_registration(paths)?;
    if live
        .as_ref()
        .is_some_and(|live| live.manifest_digest() != receipt.manifest_sha256)
    {
        return Ok(damaged(FailureCode::RecoveryRequired));
    }
    let Some(live) = live.filter(|_| halves.manifest == halves.pointer) else {
        return Ok(damaged(FailureCode::RepairPackageRequired));
    };
    // The one shared predicate: claims, resources, launch permission and the executable the
    // manifest actually selects.
    Ok(
        if release_is_usable(platform, paths, receipt, Some(&live)) {
            report(Operation::Inspect, STATE_INSTALLED, active, true, None)
        } else {
            damaged(FailureCode::RepairPackageRequired)
        },
    )
}

/// Read-only inspection of the installed state.
///
/// It acquires no lock and mutates nothing: inspection must be safe on a machine
/// where another installer process is running and on a layout that does not exist
/// yet.
fn inspect(platform: &impl Platform, paths: &InstallPaths) -> InstallResult<InstallReport> {
    let journal = Journal::load(platform, paths)?;
    let receipt = match Receipt::load(platform, paths)? {
        ReceiptState::None => None,
        ReceiptState::Committed(receipt) => Some(*receipt),
        ReceiptState::Unreadable => {
            return Ok(report(
                Operation::Inspect,
                STATE_RECOVERY_REQUIRED,
                None,
                false,
                Some(FailureCode::RecoveryRequired),
            ));
        }
        ReceiptState::Unsupported => {
            return Ok(report(
                Operation::Inspect,
                STATE_RECOVERY_REQUIRED,
                None,
                false,
                Some(FailureCode::UnsupportedState),
            ));
        }
    };
    // A pending transaction is reported as guidance, never guessed at. A
    // partially removed installation is "damaged, cleanup pending": the frontend
    // resumes the uninstall, which is the only operation that owns removal.
    if matches!(journal, JournalState::Unsupported) {
        return Ok(report(
            Operation::Inspect,
            STATE_RECOVERY_REQUIRED,
            receipt.as_ref().map(|receipt| receipt.payload_id),
            false,
            Some(FailureCode::UnsupportedState),
        ));
    }
    let journal_guidance = match &journal {
        JournalState::None | JournalState::Unsupported => None,
        JournalState::Unreadable => Some(None),
        JournalState::Pending(journal) if journal.operation == Operation::Uninstall => {
            Some(Some(FailureCode::CleanupPending))
        }
        JournalState::Pending(_) => Some(None),
    };
    if let Some(guidance) = journal_guidance {
        return Ok(report(
            Operation::Inspect,
            if guidance == Some(FailureCode::CleanupPending) {
                STATE_DAMAGED
            } else {
                STATE_RECOVERY_REQUIRED
            },
            receipt.as_ref().map(|receipt| receipt.payload_id),
            false,
            guidance.or(Some(FailureCode::RecoveryRequired)),
        ));
    }

    let halves = platform.registration_halves(paths)?;
    match receipt {
        None => Ok(inspect_without_receipt(halves)),
        Some(receipt) => inspect_registration(platform, paths, &receipt, halves),
    }
}

/// Repair the installed release from an authenticated same-version package.
///
/// A repair creates no path, moves no activation point and never changes the
/// installation identity, so it journals nothing: the committed receipt remains
/// authoritative throughout and a crash leaves the same repairable state (each
/// restored file is written, flushed and read back through the platform, and the
/// registration - if it had to be restored - is published last). Every write is
/// still preceded by claim validation and a quiescence check, so a repair never
/// touches a path the receipt does not own.
fn repair(
    platform: &impl Platform,
    paths: &InstallPaths,
    package: &AuthenticatedPackage,
    quiescence: Duration,
) -> InstallResult<InstallReport> {
    let _lock = platform.lock(paths)?;

    match Journal::load(platform, paths)? {
        JournalState::None => {}
        JournalState::Pending(_) | JournalState::Unreadable => {
            return Err(recovery_required());
        }
        JournalState::Unsupported => return Err(unsupported_state()),
    }

    let mut receipt = match Receipt::load(platform, paths)? {
        ReceiptState::None => {
            // Nothing is installed: there is nothing to repair, and no local
            // content may be trusted. Ask for the signed installer.
            return Err(InstallFailure::new(FailureCode::RepairPackageRequired));
        }
        ReceiptState::Committed(receipt) => *receipt,
        ReceiptState::Unreadable => return Err(recovery_required()),
        ReceiptState::Unsupported => return Err(unsupported_state()),
    };

    let descriptor = package.descriptor();
    descriptor.validate()?;
    if descriptor.target != paths.target() {
        return Err(InstallFailure::new(FailureCode::UnsupportedTarget));
    }
    if descriptor.channel != paths.channel() {
        return Err(origin_rejected());
    }
    // A repair source is the installed release, not "some signed package".
    if descriptor.version != receipt.version || descriptor.payload_id != receipt.payload_id {
        return Err(InstallFailure::new(FailureCode::RepairPackageRequired));
    }
    let version = descriptor.parsed_version()?;

    // The composed policy may only tighten, and a package that denies the
    // installed payload cannot repair it.
    let policy = authorize_package_policy(package, &receipt.release_policy, Operation::Repair)?;
    if policy.denies(&receipt.payload_id) {
        return Err(InstallFailure::new(FailureCode::PolicyDenied));
    }

    let executable = select_host(
        descriptor.target,
        package.payload().iter(),
        |source| source.relative(),
        |source| source.executable(),
    )?;

    // A live registration that is foreign, or ours but not the committed one, is
    // a conflict: report it and touch nothing. The damaged managed tree is
    // repaired only on top of unambiguous ownership.
    if platform.registration_halves(paths)?.has_foreign() {
        return Err(foreign_state());
    }
    let live = platform.read_registration(paths)?;
    if let Some(live) = live.as_ref() {
        check_committed_registration(paths, live, receipt.manifest_sha256)?;
    }

    let version_relative = paths.version_dir_relative(&version, receipt.payload_id);
    // Validate every claim this repair may touch before the first mutation, so a
    // package path the receipt does not own can never be written.
    let plan = RepairPlan::prepare(paths, package, &receipt, &version_relative)?;

    // The policy this repair composed against is an editable receipt field. The
    // plan has just proven the package carries the installed release's own
    // descriptor (it must match the retained document the receipt claims and the
    // carrier digest it records), and that descriptor was authenticated through the
    // package: it is the installed release's signed policy, so it bounds the
    // receipt's. A rollback-produced receipt is additionally bounded by the replaced
    // release, authenticated in place. Neither being shown is `RecoveryRequired`
    // with nothing written; repair never persists a policy it composed against
    // unauthenticated state.
    if !is_no_broader_than(&receipt.release_policy, &descriptor.policy) {
        return Err(recovery_required());
    }
    bound_by_replaced_release(platform, paths, &receipt)?;

    // A repair mutates the installed tree, so it requires quiescence first.
    require_quiescent_within(platform, paths, quiescence)?;
    plan.restore(platform, paths, package.package().path())?;

    // The restored host is what Chrome will launch. Package-form approval was an
    // assessment of the *package* copy; the installed form is assessed here, under
    // the composed policy, before any registration is published and before success
    // can be reported - including a repair that publishes nothing.
    verify_installed_host(
        platform,
        paths,
        &version_relative,
        executable.relative(),
        descriptor,
        &policy,
    )?;

    publish_missing_half(
        platform,
        paths,
        live.as_ref().map(Registration::manifest_digest),
        receipt.manifest_sha256,
        || {
            manifest_for(
                paths,
                &paths
                    .version_dir(&version, receipt.payload_id)
                    .join(executable.relative()),
                &descriptor.extension_id,
            )
        },
    )?;

    // Persist a strictly tighter composed policy: denials accumulate even across
    // a repair, so a later rollback cannot claim the erased eligibility. The
    // installation identity and transaction are unchanged.
    if policy != receipt.release_policy {
        let refs = PolicyCarrierRefs::new(
            Digest::of(&canonical_json(descriptor)?),
            Digest::of(package.proof().carrier()),
            package.signer(),
            package.assessment(),
            policy.epoch,
        )?;
        receipt.policy = refs;
        receipt.release_policy = policy;
        receipt.write(platform, paths)?;
    }

    Ok(report(
        Operation::Repair,
        STATE_REPAIRED,
        Some(receipt.payload_id),
        true,
        None,
    ))
}

/// Publishes whichever half of the committed registration a repair found missing.
///
/// Publication is conditional on the observed preimage. A registration that appeared, disappeared
/// or changed during the quiescence wait is a conflict: it is reported and never published over on
/// the strength of a stale observation.
fn publish_missing_half(
    platform: &impl Platform,
    paths: &InstallPaths,
    observed: Option<Digest>,
    committed: Digest,
    rebuild: impl FnOnce() -> InstallResult<ManifestSnapshot>,
) -> InstallResult<()> {
    let current = platform.read_registration(paths)?;
    let halves = platform.registration_halves(paths)?;
    if halves.has_foreign() || current.as_ref().map(Registration::manifest_digest) != observed {
        return Err(foreign_state());
    }
    match current {
        // The exact committed manifest is live, and so is the pointer: nothing to publish.
        Some(_) if halves.pointer == RegistrationHalf::Owned => return Ok(()),
        Some(live) => platform.publish_registration(paths, &live)?,
        None => {
            let manifest = rebuild()?;
            if manifest.sha256() != committed {
                return Err(foreign_state());
            }
            let registration = Registration::new(manifest.bytes().to_vec())?;
            platform.publish_manifest(paths, &registration)?;
            platform.publish_registration(paths, &registration)?;
        }
    }
    let restored = platform.read_registration(paths)?.ok_or_else(io_failure)?;
    if restored.manifest_digest() != committed
        || platform.registration_halves(paths)?.pointer != RegistrationHalf::Owned
    {
        return Err(io_failure());
    }
    Ok(())
}

/// Where a repair takes the exact bytes of one managed file.
enum RepairSource<'a> {
    /// The same-version authenticated package itself.
    Package(&'a AuthenticatedSource),
    /// A retained copy inside an immutable version directory (an older or newer
    /// release the receipt still owns, used when the persistent maintenance asset
    /// belongs to a release other than the one being repaired).
    Retained { relative: String },
    /// The package's own signed carrier image, for the persistent engine.
    PackageImage { relative: String },
}

/// One managed file a repair may restore, bound to its exact identity.
struct RepairedFile<'a> {
    relative: String,
    sha256: Digest,
    size: u64,
    executable: bool,
    source: RepairSource<'a>,
}

/// The exact paths and bytes a repair may write, validated before any mutation.
struct RepairPlan<'a> {
    /// Claimed directories of the active version, parents first.
    directories: Vec<String>,
    files: Vec<RepairedFile<'a>>,
    inventory_relative: String,
    inventory: Vec<u8>,
    sealed_relative: String,
    sealed: Option<Vec<u8>>,
    retained_relative: String,
    retained: Vec<u8>,
}

impl<'a> RepairPlan<'a> {
    fn prepare(
        paths: &InstallPaths,
        package: &'a AuthenticatedPackage,
        receipt: &Receipt,
        version_relative: &str,
    ) -> InstallResult<Self> {
        receipt.ownership.validate(paths)?;
        let claimed =
            |relative: &str, kind: OwnedKind, sha256: Option<Digest>| {
                receipt.ownership.owned.iter().any(|claim| {
                    claim.kind == kind && claim.path == relative && claim.sha256 == sha256
                })
            };

        // The installed `inventory.json` is the unsigned canonical payload
        // identity: a package whose canonical inventory is not the committed
        // payload is not a repair source for this installation.
        let inventory = package.canonical_inventory().to_vec();
        if Digest::of(&inventory) != receipt.payload_id {
            return Err(foreign_state());
        }
        let sealed = package.sealed_inventory().map(<[u8]>::to_vec);
        let sealed_relative = format!("{version_relative}/{SEALED_INVENTORY_FILE}");
        if let Some(sealed) = sealed.as_ref()
            && !claimed(&sealed_relative, OwnedKind::File, Some(Digest::of(sealed)))
        {
            return Err(foreign_state());
        }
        let inventory_relative = format!("{version_relative}/{PACKAGE_INVENTORY_FILE}");
        if !claimed(
            &inventory_relative,
            OwnedKind::File,
            Some(receipt.payload_id),
        ) {
            return Err(foreign_state());
        }

        let directories = payload_directories(package, version_relative);
        for directory in &directories {
            if !claimed(directory, OwnedKind::Directory, None) {
                return Err(foreign_state());
            }
        }

        let retained_relative = format!("{version_relative}/{RETAINED_FILE_NAME}");
        let retained =
            RetainedInstall::from_package(paths, version_relative, package)?.to_bytes()?;
        if !claimed(
            &retained_relative,
            OwnedKind::File,
            Some(Digest::of(&retained)),
        ) {
            return Err(foreign_state());
        }

        // The installed carrier artifact is not restored by a repair: it is
        // installed once, in place, by the platform boundary, and only that
        // boundary can reinstall it with its signature-bearing metadata intact.
        // A replaced carrier therefore stays unverifiable and rollback reports
        // `NoRollback` instead of a repair silently claiming success.
        if Digest::of(package.proof().carrier()) != receipt.policy.carrier_sha256 {
            return Err(foreign_state());
        }

        let mut files = Vec::with_capacity(package.payload().len());
        for source in package.payload() {
            let relative = format!("{version_relative}/{}", source.relative());
            if !claimed(&relative, OwnedKind::File, Some(source.sha256())) {
                return Err(foreign_state());
            }
            files.push(RepairedFile {
                relative,
                sha256: source.sha256(),
                size: source.size(),
                executable: source.executable(),
                source: RepairSource::Package(source),
            });
        }
        files.extend(claimed_maintenance_files(paths, package, receipt)?);

        Ok(Self {
            directories,
            files,
            inventory_relative,
            inventory,
            sealed_relative,
            sealed,
            retained_relative,
            retained,
        })
    }

    /// Create a missing claimed directory, verify an existing one, then restore
    /// only the files whose exact bytes are missing or damaged.
    fn restore(
        &self,
        platform: &impl Platform,
        paths: &InstallPaths,
        package_root: &Path,
    ) -> InstallResult<()> {
        for directory in &self.directories {
            match fs::symlink_metadata(paths.root().join(directory)) {
                Ok(_) => {
                    ValidatedPath::new(paths, Path::new(directory), PathKind::Directory)?;
                }
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    let handle =
                        ValidatedPath::new(paths, Path::new(directory), PathKind::NewDirectory)?;
                    platform.create_directory(&handle)?;
                }
                Err(_) => return Err(io_failure()),
            }
        }
        for file in &self.files {
            let bytes =
                repair_source_bytes(paths, package_root, &file.source, file.size, file.sha256)?;
            restore_bytes(
                platform,
                paths,
                &file.relative,
                file.size,
                file.sha256,
                &bytes,
            )?;
            // Intact bytes with a lost launch permission are damage too: the
            // authenticated inventory's `executable` bit is re-applied through
            // the file's own handle.
            let handle = ValidatedPath::new(paths, Path::new(&file.relative), PathKind::File)?;
            if platform
                .check_launch_permissions(&handle, file.executable)
                .is_err()
            {
                platform.apply_launch_permissions(&handle, file.executable)?;
            }
        }
        restore_bytes(
            platform,
            paths,
            &self.inventory_relative,
            self.inventory.len() as u64,
            Digest::of(&self.inventory),
            &self.inventory,
        )?;
        if let Some(sealed) = self.sealed.as_ref() {
            restore_bytes(
                platform,
                paths,
                &self.sealed_relative,
                sealed.len() as u64,
                Digest::of(sealed),
                sealed,
            )?;
        }
        restore_bytes(
            platform,
            paths,
            &self.retained_relative,
            self.retained.len() as u64,
            Digest::of(&self.retained),
            &self.retained,
        )?;
        Ok(())
    }
}

/// Write `bytes` durably unless the managed path already holds exactly them.
fn restore_bytes(
    platform: &impl Platform,
    paths: &InstallPaths,
    relative: &str,
    size: u64,
    sha256: Digest,
    bytes: &[u8],
) -> InstallResult<()> {
    let absolute = paths.root().join(relative);
    let handle = match fs::symlink_metadata(&absolute) {
        Ok(metadata) => {
            if !metadata.is_file() {
                // A directory, link or special file at an owned file path is
                // never replaced by a repair.
                return Err(unsafe_path());
            }
            let intact = metadata.len() == size
                && read_no_follow(&absolute, size)
                    .map(|current| Digest::of(&current) == sha256)
                    .unwrap_or(false);
            if intact {
                return Ok(());
            }
            ValidatedPath::new(paths, Path::new(relative), PathKind::File)?
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            ValidatedPath::new(paths, Path::new(relative), PathKind::NewFile)?
        }
        Err(_) => return Err(io_failure()),
    };
    // Never truncate an existing inode: a managed path replaced by a hard link
    // must not rewrite the linked data. `replace_durable` stages new bytes into a
    // fresh sibling and renames it over the target.
    platform.replace_durable(&handle, bytes)
}

/// The bytes one managed file is restored from, re-read immediately before the write.
fn repair_source_bytes(
    paths: &InstallPaths,
    package_root: &Path,
    source: &RepairSource<'_>,
    size: u64,
    sha256: Digest,
) -> InstallResult<Vec<u8>> {
    let needed = || InstallFailure::new(FailureCode::RepairPackageRequired);
    let bytes = match source {
        RepairSource::Package(source) => return read_source(source),
        RepairSource::Retained { relative } => {
            read_no_follow(&paths.root().join(relative), size).map_err(|_| needed())?
        }
        RepairSource::PackageImage { relative } => {
            read_no_follow(&package_root.join(relative), size).map_err(|_| needed())?
        }
    };
    if bytes.len() as u64 != size || Digest::of(&bytes) != sha256 {
        return Err(needed());
    }
    Ok(bytes)
}

/// The persistent maintenance files a repair restores.
///
/// The files both frontends invoke are owned claims of the receipt too. They are
/// restored from the same-version package when it carries the claimed bytes,
/// otherwise from the retained copy of the release that published them (a rollback
/// never downgrades them).
fn claimed_maintenance_files<'a>(
    paths: &InstallPaths,
    package: &'a AuthenticatedPackage,
    receipt: &Receipt,
) -> InstallResult<Vec<RepairedFile<'a>>> {
    let mut files = Vec::new();
    for claim in &receipt.ownership.owned {
        if claim.kind != OwnedKind::File || !claim.path.starts_with(&format!("{MAINTENANCE_DIR}/"))
        {
            continue;
        }
        let sha256 = claim.sha256.ok_or_else(foreign_state)?;
        let (source, size, executable) =
            maintenance_repair_source(paths, package, receipt, &claim.path, sha256)?;
        files.push(RepairedFile {
            relative: claim.path.clone(),
            sha256,
            size,
            executable,
            source,
        });
    }
    Ok(files)
}

/// The first retained copy of a persistent maintenance file, named `tail` inside its
/// version directory, that still holds the claimed bytes.
fn retained_repair_source(
    paths: &InstallPaths,
    receipt: &Receipt,
    relative: &str,
    tail: &str,
    sha256: Digest,
) -> Option<(RepairSource<'static>, u64, bool)> {
    let suffix = format!("/{tail}");
    for claim in &receipt.ownership.owned {
        if claim.kind != OwnedKind::File
            || claim.sha256 != Some(sha256)
            || !claim.path.starts_with(&format!("{VERSIONS_DIR}/"))
            || !claim.path.ends_with(&suffix)
        {
            continue;
        }
        match read_no_follow(
            &paths.root().join(&claim.path),
            crate::model::MAX_INVENTORY_BYTES,
        ) {
            Ok(bytes) if Digest::of(&bytes) == sha256 => {
                let size = bytes.len() as u64;
                let executable = maintenance_relative_is_executable(paths.target(), relative);
                return Some((
                    RepairSource::Retained {
                        relative: claim.path.clone(),
                    },
                    size,
                    executable,
                ));
            }
            // A retained copy that no longer verifies is not a repair source; a
            // later copy, the package image or the signed download may still be.
            _ => continue,
        }
    }
    None
}

/// Where the exact claimed bytes of one persistent maintenance file live.
///
/// Preference: the same-version package's authenticated payload, then a retained
/// copy of any release the receipt still owns (a rollback keeps the newer engine),
/// then the package's own signed carrier image (the persistent engine on a fresh
/// installation). No source means a fresh signed download is required.
fn maintenance_repair_source<'a>(
    paths: &InstallPaths,
    package: &'a AuthenticatedPackage,
    receipt: &Receipt,
    relative: &str,
    sha256: Digest,
) -> InstallResult<(RepairSource<'a>, u64, bool)> {
    if let Some(source) = package
        .payload()
        .iter()
        .find(|source| source.relative() == relative && source.sha256() == sha256)
    {
        return Ok((
            RepairSource::Package(source),
            source.size(),
            source.executable(),
        ));
    }
    let engine = relative == maintenance_engine_relative(paths.target());
    let tail = if engine {
        match paths.target() {
            crate::model::Target::WindowsX64 => package_carrier_name(paths.target()).to_owned(),
            crate::model::Target::MacosArm64 => format!(
                "{}/Contents/MacOS/{}",
                package_carrier_name(paths.target()),
                maintenance_engine_file(paths.target())
            ),
        }
    } else {
        relative.to_owned()
    };
    if let Some(retained) = retained_repair_source(paths, receipt, relative, &tail, sha256) {
        return Ok(retained);
    }
    if engine {
        let package_relative = match paths.target() {
            crate::model::Target::WindowsX64 => package_carrier_name(paths.target()).to_owned(),
            crate::model::Target::MacosArm64 => tail.clone(),
        };
        if let Ok(bytes) = read_no_follow(
            &package.package().path().join(&package_relative),
            crate::model::MAX_INVENTORY_BYTES,
        ) && Digest::of(&bytes) == sha256
        {
            let size = bytes.len() as u64;
            return Ok((
                RepairSource::PackageImage {
                    relative: package_relative,
                },
                size,
                true,
            ));
        }
    }
    Err(InstallFailure::new(FailureCode::RepairPackageRequired))
}

/// Re-read an authenticated package source immediately before restoring it.
///
/// A repair source that disappeared or no longer matches its authenticated
/// identity is not damaged local content and is not trust: the correct guidance
/// is a fresh signed download, with the prior installation untouched.
fn read_source(source: &AuthenticatedSource) -> InstallResult<Vec<u8>> {
    // One bounded handle read bound to the authenticated identity.
    let bytes = source
        .read_verified()
        .map_err(|_| InstallFailure::new(FailureCode::RepairPackageRequired))?;
    Ok(bytes)
}

/// The durable intent an uninstall resumes or starts from: the journal of an
/// interrupted uninstall and the committed receipt.
fn load_removal_intent(
    platform: &impl Platform,
    paths: &InstallPaths,
) -> InstallResult<(Option<Journal>, Option<Receipt>)> {
    // A partial uninstall is resumable; every other pending transaction must be
    // reconciled first.
    let pending = match Journal::load(platform, paths)? {
        JournalState::None => None,
        JournalState::Pending(journal) if journal.operation == Operation::Uninstall => {
            Some(*journal)
        }
        JournalState::Pending(_) | JournalState::Unreadable => return Err(recovery_required()),
        JournalState::Unsupported => return Err(unsupported_state()),
    };
    let receipt = match Receipt::load(platform, paths)? {
        ReceiptState::None => None,
        ReceiptState::Committed(receipt) => Some(*receipt),
        ReceiptState::Unreadable => return Err(recovery_required()),
        ReceiptState::Unsupported => return Err(unsupported_state()),
    };

    // The durable removal intent: the journal of an interrupted uninstall, or
    // the committed receipt. A receipt that no longer names the journaled
    // transaction means another installation appeared: reconcile first.
    if let (Some(journal), Some(receipt)) = (&pending, &receipt)
        && receipt.transaction_id != journal.transaction_id
    {
        return Err(recovery_required());
    }
    Ok((pending, receipt))
}

/// The report of a completed uninstall; foreign content left in place is a warning.
fn uninstalled(leftover: bool) -> InstallReport {
    report_with_warnings(
        Operation::Uninstall,
        STATE_UNINSTALLED,
        None,
        false,
        None,
        if leftover {
            vec![WarningCode::LeftoverFiles]
        } else {
            Vec::new()
        },
    )
}

/// Uninstall a layout that neither a receipt nor an interrupted uninstall claims.
fn uninstall_without_receipt(
    platform: &impl Platform,
    paths: &InstallPaths,
    lock: InstallLock,
    quiescence: Duration,
) -> InstallResult<InstallReport> {
    let halves = platform.registration_halves(paths)?;
    if halves.has_foreign() {
        // Another product's registration is preserved and reported.
        return Err(foreign_state());
    }
    // An owned manifest without a receipt is ambiguous state.
    if halves.manifest == RegistrationHalf::Owned {
        return Err(recovery_required());
    }
    // Nothing is installed, but a removal is only established after the terminal inspection: an
    // owned host may still be executing a payload that no receipt can claim.
    require_quiescent_within(platform, paths, quiescence).map_err(deferred)?;
    remove_lone_pointer(platform, paths)?;
    let leftover = remove_private_layout(platform, paths, lock)?;
    Ok(uninstalled(leftover))
}

/// Removes a registry pointer that is left without a manifest and without a receipt. One step
/// without a journal: nothing else can be left half done.
fn remove_lone_pointer(platform: &impl Platform, paths: &InstallPaths) -> InstallResult<()> {
    let halves = platform.registration_halves(paths)?;
    if halves.pointer != RegistrationHalf::Owned || halves.manifest != RegistrationHalf::Absent {
        return Ok(());
    }
    // It names our manifest path, where no manifest is; the bytes only have to differ from any
    // manifest that could appear there, which the adapter then refuses.
    let path = paths
        .registration_path()
        .to_str()
        .ok_or_else(recovery_required)?;
    platform.remove_registration(paths, &Registration::new(path.as_bytes().to_vec())?)
}

/// The registration this uninstall removes: the live manifest or, when only the registry pointer
/// is left, the recorded bytes of the manifest it stands for.
fn removal_registration(
    platform: &impl Platform,
    paths: &InstallPaths,
    pending: Option<&Journal>,
    receipt: Option<&Receipt>,
    manifest_sha256: Digest,
) -> InstallResult<Option<Registration>> {
    let halves = platform.registration_halves(paths)?;
    if halves.has_foreign() {
        return Err(foreign_state());
    }
    if let Some(live) = platform.read_registration(paths)? {
        check_committed_registration(paths, &live, manifest_sha256)?;
        return Ok(Some(live));
    }
    if halves.pointer != RegistrationHalf::Owned {
        return Ok(None);
    }
    match (pending, receipt) {
        (Some(journal), _) => Registration::new(journal.manifest.bytes().to_vec()).map(Some),
        (None, Some(receipt)) => committed_registration(paths, receipt).map(Some),
        (None, None) => Err(recovery_required()),
    }
}

/// The outside-root coordinator is staged before the first removal: it copies
/// the signed cleanup helper and a launcher image outside the removable root,
/// so an owned file the running engine cannot delete (a mapped maintenance
/// image) can still be removed, and its removal observed. A release without a
/// cleanup helper, or a host that cannot stage one, leaves this `None`; a
/// removal that then fails is reported as pending, never as clean.
fn stage_coordinator(
    paths: &InstallPaths,
    claims: &[OwnedClaim],
    signer: &str,
    transaction: &str,
) -> InstallResult<Option<RemovalCoordinator>> {
    let helper_sha256 = cleanup_helper_digest(paths, claims);
    let coordinator = match cleanup_helper_source(paths, claims)? {
        Some((source, sha256)) => RemovalCoordinator::stage(
            paths,
            &RemovalRequest {
                helper_source: &source,
                helper_sha256: sha256,
                publisher: signer,
                transaction,
            },
        )?,
        None => None,
    };
    // A retry may find the installed helper already removed by the interrupted
    // in-process pass while the outside-root stage from that run survives. The
    // stage identity is durable (the transaction and the claimed helper digest),
    // so reconcile and observe it before any success can be reported: a surviving
    // stage is not clean. A stage that cannot be identified is preserved.
    if coordinator.is_none()
        && let Some(helper_sha256) = helper_sha256
    {
        discard_staging_residue(paths, transaction, helper_sha256).map_err(deferred_removal)?;
    }
    Ok(coordinator)
}

/// Finish the file removal through the staged coordinator: dispose of its residue, or
/// let it remove the files the in-process pass could not.
fn finish_file_removal(
    platform: &impl Platform,
    paths: &InstallPaths,
    coordinator: Option<RemovalCoordinator>,
    failed: &[OwnedEntry],
) -> InstallResult<()> {
    if failed.is_empty() {
        // Every in-process removal succeeded. If a coordinator was staged, its
        // outside-root residue is still ours: dispose of it through the observed
        // path, never the best-effort destructor.
        if let Some(coordinator) = coordinator.as_ref() {
            coordinator.discard_observed().map_err(deferred_removal)?;
        }
    } else {
        // An owned file the in-process removal could not delete: only the
        // outside-root helper may finish it, and only its authenticated
        // completion plus the observed absence of every entry is a clean result.
        let coordinator =
            coordinator.ok_or_else(|| InstallFailure::new(FailureCode::CleanupPending))?;
        coordinator
            .complete(platform, paths, failed)
            .map_err(deferred_removal)?;
    }
    Ok(())
}

/// Prove that no owned file or link claim is left on disk.
fn require_leaves_absent(paths: &InstallPaths, claims: &[OwnedClaim]) -> InstallResult<()> {
    for claim in claims {
        match claim.kind {
            // An owned leaf (file or link) that is still there was not removed:
            // keep the durable intent and report the deletion as pending.
            OwnedKind::File | OwnedKind::Symlink => match OwnedEntry::from_claim(paths, claim) {
                Ok(Some(_)) | Err(_) => {
                    return Err(InstallFailure::new(FailureCode::CleanupPending));
                }
                Ok(None) => {}
            },
            OwnedKind::Directory => {}
        }
    }
    Ok(())
}

/// Uninstall this product's registration, payload and receipts.
fn uninstall(
    platform: &impl Platform,
    paths: &InstallPaths,
    quiescence: Duration,
) -> InstallResult<InstallReport> {
    let lock = platform.lock(paths)?;

    let (pending, receipt) = load_removal_intent(platform, paths)?;
    let (manifest_sha256, root, claims, signer, transaction) = match (&pending, &receipt) {
        (Some(journal), _) => (
            journal.manifest.sha256(),
            journal.root.clone(),
            journal.created.iter().map(JournalClaim::as_owned).collect(),
            journal.policy.signer.clone(),
            journal.transaction_id.clone(),
        ),
        (None, Some(receipt)) => (
            receipt.manifest_sha256,
            receipt.root.clone(),
            receipt.ownership.owned.clone(),
            receipt.policy.signer.clone(),
            receipt.transaction_id.clone(),
        ),
        (None, None) => {
            return uninstall_without_receipt(platform, paths, lock, quiescence);
        }
    };

    // The claim set is untrusted input: re-normalize, scope-check and bound it
    // before a single path is removed. A claim that escapes the layout is
    // `RecoveryRequired` (the receipt is uninterpretable), never a delete.
    let record = OwnershipRecord {
        schema: OWNERSHIP_SCHEMA_VERSION,
        target: paths.target(),
        channel: paths.channel(),
        root,
        manifest_sha256,
        owned: claims,
    };
    record.validate(paths)?;

    // Validate every owned path before the first mutation: a present path whose
    // kind or content no longer matches is left alone and reported.
    let mut entries = Vec::with_capacity(record.owned.len());
    for claim in &record.owned {
        if let Some(entry) = OwnedEntry::from_claim(paths, claim)? {
            entries.push(entry);
        }
    }

    // A registration that cannot be removed refuses the uninstall before anything waits.
    let removable = |platform| {
        removal_registration(
            platform,
            paths,
            pending.as_ref(),
            receipt.as_ref(),
            manifest_sha256,
        )
    };
    removable(platform)?;

    // An initially active host defers the whole removal: the receipt and the
    // committed state stay durable and the frontend is told cleanup is pending,
    // never a bare `HostActive` that reads like a different failure.
    require_quiescent_within(platform, paths, quiescence).map_err(deferred)?;
    // Ownership is rechecked immediately before removal.
    let live = removable(platform)?;

    // Journal the removal before the first mutation whenever removing the
    // registration changes observable state. Without a live registration there
    // is no pre-payload mutation and the receipt - kept until the end - is the
    // durable intent.
    let journal = match (pending, live.as_ref()) {
        (Some(journal), _) => Some(journal),
        (None, Some(live)) => {
            let receipt = receipt.as_ref().ok_or_else(recovery_required)?;
            let journal = uninstall_journal(paths, receipt, live)?;
            journal.write(platform, paths)?;
            Some(journal)
        }
        (None, None) => None,
    };

    let coordinator = stage_coordinator(paths, &record.owned, &signer, &transaction)?;

    // Remove the registration first, only after ownership and quiescence were
    // validated.
    if let Some(live) = live.as_ref() {
        platform.remove_registration(paths, live)?;
    }
    if let Some(journal) = journal.as_ref() {
        journal
            .with_phase(Phase::CleanupPending)
            .write(platform, paths)?;
    }

    // Recheck immediately before deleting payload a late host may be executing.
    if let Err(failure) = require_quiescent_within(platform, paths, quiescence) {
        return Err(deferred(failure));
    }
    let failed = remove_owned_files(platform, &entries)?;
    finish_file_removal(platform, paths, coordinator, &failed)?;

    // Every owned *file* claim must be gone before any directory that contains
    // it may be removed.
    require_leaves_absent(paths, &record.owned)?;

    // Only now are the validated owned directories retried, deepest-first. The
    // first pass ran before the helper for leaves that were still present; a
    // directory it could not empty then may be empty now. A directory that still
    // exists here can only retain foreign content, which is preserved and
    // reported rather than treated as a pending owned deletion (N3).
    let mut leftover = remove_owned_directories(platform, &entries)?;
    for claim in &record.owned {
        if claim.kind == OwnedKind::Directory
            && !matches!(OwnedEntry::from_claim(paths, claim), Ok(None))
        {
            leftover = true;
        }
    }

    // Terminal quiescence: a host may have (re)launched while the payload was
    // being deleted. Removal is established only after the last inspection, and
    // a late launch defers the completion with the durable intent retained.
    if let Err(failure) = require_quiescent_within(platform, paths, quiescence) {
        return Err(deferred(failure));
    }

    // The private layout is torn down only after every owned claim is observed
    // gone: the staging artifact, the intent documents, the lock, the fixed
    // directories and the root itself. An owned artifact that cannot be removed is
    // `CleanupPending` (the durable intent is then still intact); foreign content
    // is preserved and reported.
    leftover |= remove_private_layout(platform, paths, lock)?;

    Ok(uninstalled(leftover))
}

/// Tear down the installer's private layout after every owned claim is gone.
///
/// Order matters. The staging artifact and the intent documents go first (the
/// receipt before the journal, so a crash in between leaves a journal whose claims
/// are all absent and the retry finishes idempotently). The lock file is unlinked
/// while this process still holds its handle, then the guard is released and only
/// empty-directory removal remains. Every deletion goes through a validated handle
/// ([`OwnedEntry::private_layout`]) that revalidates its full ancestry immediately
/// before the unlink; a swapped ancestor fails closed and its content is preserved
/// as foreign leftovers. A non-empty fixed directory holds foreign content and is
/// reported, never recursed into.
///
/// Residual: the lock file is unlinked while the lock is held, so a concurrent
/// installer that creates a new lock file in that window is not serialized against
/// the final empty-directory removal (no payload or registration mutation happens
/// after this point).
fn remove_private_layout(
    platform: &impl Platform,
    paths: &InstallPaths,
    lock: InstallLock,
) -> InstallResult<bool> {
    remove_private_file(
        platform,
        paths,
        &format!("{STATE_DIR}/{STAGING_DIR}/registration.json"),
    )?;
    remove_private_file(platform, paths, &format!("{STATE_DIR}/{RECEIPT_FILE}"))?;
    remove_private_file(platform, paths, &format!("{STATE_DIR}/{JOURNAL_FILE}"))?;
    lock.remove()?;

    let mut leftover = false;
    for relative in [
        format!("{STATE_DIR}/{STAGING_DIR}"),
        STATE_DIR.to_owned(),
        VERSIONS_DIR.to_owned(),
        MAINTENANCE_DIR.to_owned(),
    ] {
        leftover |= remove_empty_private_directory(platform, paths, &relative)?;
    }
    leftover |= remove_empty_root(paths)?;
    Ok(leftover)
}

/// Remove one fixed private directory when it is provably empty.
fn remove_empty_private_directory(
    platform: &impl Platform,
    paths: &InstallPaths,
    relative: &str,
) -> InstallResult<bool> {
    if private_path_has_entries(&paths.root().join(relative)) {
        return Ok(true);
    }
    match OwnedEntry::private_layout(paths, relative, OwnedKind::Directory) {
        Ok(None) => Ok(false),
        Ok(Some(entry)) => match platform.remove_owned(&entry) {
            Ok(()) => Ok(false),
            // An entry that appeared between the check and the removal is foreign
            // content: preserved and reported.
            Err(failure) if private_path_has_entries(&paths.root().join(relative)) => {
                let _ = failure;
                Ok(true)
            }
            Err(failure) => Err(deferred_removal(failure)),
        },
        Err(failure) if failure.code == FailureCode::UnsafePath => Ok(true),
        Err(failure) => Err(deferred_removal(failure)),
    }
}

/// Remove the private install root itself when nothing remains inside it.
fn remove_empty_root(paths: &InstallPaths) -> InstallResult<bool> {
    let root = paths.root();
    match fs::symlink_metadata(root) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(InstallFailure::new(FailureCode::CleanupPending)),
        Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => Ok(true),
        Ok(_) => {
            let empty = fs::read_dir(root)
                .map(|mut entries| entries.next().is_none())
                .map_err(|_| InstallFailure::new(FailureCode::CleanupPending))?;
            if !empty {
                return Ok(true);
            }
            match fs::remove_dir(root) {
                Ok(()) => Ok(false),
                // A foreign entry appeared while removing: preserved and reported.
                Err(_) => match fs::read_dir(root) {
                    Ok(entries) => {
                        if entries.into_iter().next().is_some() {
                            Ok(true)
                        } else {
                            Err(InstallFailure::new(FailureCode::CleanupPending))
                        }
                    }
                    Err(_) => Err(InstallFailure::new(FailureCode::CleanupPending)),
                },
            }
        }
    }
}

/// Remove one fixed installer-private file, if it is still ours.
fn remove_private_file(
    platform: &impl Platform,
    paths: &InstallPaths,
    relative: &str,
) -> InstallResult<()> {
    match OwnedEntry::private_layout(paths, relative, OwnedKind::File) {
        Ok(None) => Ok(()),
        Ok(Some(entry)) => platform.remove_owned(&entry).map_err(deferred_removal),
        // The path (or its ancestry) is no longer the installer's own file: it
        // is foreign content now, preserved and reported rather than deleted.
        Err(failure) if failure.code == FailureCode::UnsafePath => Ok(()),
        Err(failure) => {
            // A staging path replaced by a regular file makes the artifact
            // unreachable (`ENOTDIR`) rather than absent. It is foreign content
            // the leftover report describes, not a deferred owned deletion.
            let unreachable = matches!(
                fs::symlink_metadata(paths.root().join(relative)),
                Err(error)
                    if error.kind() == io::ErrorKind::NotFound
                        || error.kind() == io::ErrorKind::NotADirectory
            );
            if unreachable {
                Ok(())
            } else {
                Err(deferred_removal(failure))
            }
        }
    }
}

/// Whether `path` is absent-or-an-empty directory, and provably so.
///
/// A path replaced by a regular file, a symlink (even one pointing at an empty
/// directory) or a special file is foreign content and is reported. So is a
/// directory whose listing fails: "cannot read" is never "empty".
fn private_path_has_entries(path: &Path) -> bool {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => match fs::read_dir(path) {
            Ok(mut entries) => entries.next().is_some(),
            Err(_) => true,
        },
        // A symlink to an empty directory is still a symlink, not an empty
        // installer-owned directory.
        Ok(_) => true,
        Err(error) if error.kind() == io::ErrorKind::NotFound => false,
        Err(_) => true,
    }
}

/// Require the live registration to be exactly the committed one.
///
/// A registration another product owns is `ForeignState`; one of ours that is not
/// the committed manifest is ambiguous state and `RecoveryRequired`. Neither is
/// overwritten or removed.
fn check_committed_registration(
    paths: &InstallPaths,
    live: &Registration,
    expected: Digest,
) -> InstallResult<()> {
    if !registration_is_owned(paths, live) {
        return Err(foreign_state());
    }
    if live.manifest_digest() != expected {
        return Err(recovery_required());
    }
    Ok(())
}

/// The durable intent of an uninstall, before the registration is removed.
fn uninstall_journal(
    paths: &InstallPaths,
    receipt: &Receipt,
    live: &Registration,
) -> InstallResult<Journal> {
    Ok(Journal {
        schema: JOURNAL_SCHEMA_VERSION,
        // The uninstall is identified by the transaction it undoes.
        transaction_id: receipt.transaction_id.clone(),
        operation: Operation::Uninstall,
        phase: Phase::Prepared,
        target: paths.target(),
        channel: paths.channel(),
        root: receipt.root.clone(),
        version: receipt.version.clone(),
        payload_id: receipt.payload_id,
        old_version: None,
        old_payload_id: None,
        old_carrier_sha256: None,
        manifest: ManifestSnapshot::new(live.manifest().to_vec())?,
        old_manifest: None,
        preimage: None,
        policy: receipt.policy.clone(),
        release_policy: receipt.release_policy.clone(),
        created: receipt.ownership.owned.iter().map(removal_claim).collect(),
        // An uninstall only removes; it publishes no maintenance file.
        maintenance: Vec::new(),
    })
}

/// The journal claim of one receipt claim, for a removal that needs no size.
fn removal_claim(claim: &crate::platform::OwnedClaim) -> JournalClaim {
    JournalClaim {
        path: claim.path.clone(),
        kind: claim.kind,
        sha256: claim.sha256,
        size: None,
        incomplete: false,
    }
}

/// Remove owned files and links. A leaf that cannot be removed is returned to the
/// caller instead of aborting: the outside-root cleanup helper may still remove
/// it, and only an observed removal (or an explicit pending verdict) may end the
/// uninstall. An unsafe path or an uninterpretable claim fails closed at once.
///
/// Directories are deliberately not touched here: they are removed only after
/// every owned leaf has been observed gone, including by the helper.
fn remove_owned_files(
    platform: &impl Platform,
    entries: &[OwnedEntry],
) -> InstallResult<Vec<OwnedEntry>> {
    let mut failed: Vec<OwnedEntry> = Vec::new();
    let mut files: Vec<&OwnedEntry> = entries
        .iter()
        .filter(|entry| !entry.claim().kind.is_directory())
        .collect();
    files.sort_by(|left, right| left.claim().path.cmp(&right.claim().path));
    for entry in files {
        match platform.remove_owned(entry) {
            Ok(()) => {}
            Err(failure)
                if matches!(
                    failure.code,
                    FailureCode::UnsafePath | FailureCode::RecoveryRequired
                ) =>
            {
                return Err(failure);
            }
            Err(_) => failed.push(entry.clone()),
        }
    }
    Ok(failed)
}

/// Remove validated owned directories deepest-first, after every owned leaf is
/// gone.
///
/// A directory that cannot be removed because it still has content keeps foreign
/// content and is reported as a leftover. A path replaced by a link or another
/// kind is no longer ours to delete and is preserved the same way.
fn remove_owned_directories(
    platform: &impl Platform,
    entries: &[OwnedEntry],
) -> InstallResult<bool> {
    let mut leftover = false;
    let mut directories: Vec<&OwnedEntry> = entries
        .iter()
        .filter(|entry| entry.claim().kind.is_directory())
        .collect();
    directories.sort_by(|left, right| {
        path_depth(&right.claim().path)
            .cmp(&path_depth(&left.claim().path))
            .then_with(|| right.claim().path.cmp(&left.claim().path))
    });
    for entry in directories {
        match platform.remove_owned(entry) {
            Ok(()) => {}
            // Non-empty through foreign content: preserve it and report it.
            Err(failure) if failure.code == FailureCode::CleanupPending => leftover = true,
            // Replaced by a link/other kind: not ours to delete any more.
            Err(failure) if failure.code == FailureCode::UnsafePath => leftover = true,
            Err(failure) => return Err(deferred_removal(failure)),
        }
    }
    Ok(leftover)
}

/// Classify a failed removal of an owned path.
///
/// An owned path that cannot be removed means cleanup is not established: it is
/// reported as `CleanupPending` with the durable receipt/journal retained, never
/// as a completed uninstall. Paths that are no longer the owned content are
/// classified separately by the caller as preserved foreign leftovers.
fn deferred_removal(failure: InstallFailure) -> InstallFailure {
    match failure.code {
        FailureCode::UnsafePath | FailureCode::RecoveryRequired => failure,
        _ => InstallFailure::new(FailureCode::CleanupPending),
    }
}

/// A removal that could not complete is deferred visibly, never reported as a
/// completed uninstall.
fn deferred(failure: InstallFailure) -> InstallFailure {
    match failure.code {
        FailureCode::HostActive | FailureCode::InspectionDenied | FailureCode::CleanupPending => {
            InstallFailure::new(FailureCode::CleanupPending)
        }
        _ => failure,
    }
}

/// Whether the committed installation is live, whole and launchable.
///
/// A live read, never an assumption: this is what `prior_usable` means for a
/// failure that happened before the operation could classify it. It is the same
/// predicate recovery and `inspect` use ([`release_is_usable`]): the registration
/// is ours and is the committed manifest, every claimed file verifies by content,
/// the executable carries its launch permission and is the one the manifest
/// selects. It performs no OS trust assessment (see that function).
fn installation_is_usable(platform: &impl Platform, paths: &InstallPaths) -> bool {
    let Ok(ReceiptState::Committed(receipt)) = Receipt::load(platform, paths) else {
        return false;
    };
    let Ok(Some(live)) = platform.read_registration(paths) else {
        return false;
    };
    registration_is_owned(paths, &live)
        && live.manifest_digest() == receipt.manifest_sha256
        && release_is_usable(platform, paths, &receipt, Some(&live))
}

fn report(
    operation: Operation,
    state: &str,
    active_payload: Option<Digest>,
    prior_usable: bool,
    failure: Option<FailureCode>,
) -> InstallReport {
    InstallReport {
        operation,
        state: state.to_owned(),
        prior_usable,
        active_payload,
        failure,
        warnings: Vec::new(),
    }
}

fn report_with_warnings(
    operation: Operation,
    state: &str,
    active_payload: Option<Digest>,
    prior_usable: bool,
    failure: Option<FailureCode>,
    warnings: Vec<WarningCode>,
) -> InstallReport {
    report(operation, state, active_payload, prior_usable, failure).with_warnings(warnings)
}

fn path_depth(path: &str) -> usize {
    path.matches('/').count()
}

fn unsafe_path() -> InstallFailure {
    InstallFailure::new(FailureCode::UnsafePath)
}

fn io_failure() -> InstallFailure {
    InstallFailure::new(FailureCode::Io)
}

fn foreign_state() -> InstallFailure {
    InstallFailure::new(FailureCode::ForeignState)
}

fn unsupported_state() -> InstallFailure {
    InstallFailure::new(FailureCode::UnsupportedState)
}

fn recovery_required() -> InstallFailure {
    InstallFailure::new(FailureCode::RecoveryRequired)
}

fn origin_rejected() -> InstallFailure {
    InstallFailure::new(FailureCode::OriginRejected)
}
