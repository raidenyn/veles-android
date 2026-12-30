//! The folder that holds Chrome's registration on macOS, as an opened handle.
//!
//! The walk from the home folder follows no link, and the manifest is read, replaced and removed
//! relative to the handle it ends with. A folder above that is exchanged for a link afterwards
//! therefore changes nothing: no path is resolved a second time.
//!
//! A name is mutated only while it still denotes the file that the operation created or examined,
//! compared by device and inode directly before. The file stays open until then, so its inode
//! cannot be given to another one. What remains is the moment between the comparison and the
//! mutation, which no call of the OS closes.
//!
//! Compiled for every Unix, so that the portable tests run this code and not a model of it.

use std::ffi::{CString, OsStr, c_char, c_int};
use std::fs::{File, OpenOptions};
use std::io::{self, Read as _, Write as _};
use std::os::fd::{AsRawFd as _, FromRawFd as _};
use std::os::unix::ffi::OsStrExt as _;
use std::os::unix::fs::{MetadataExt as _, OpenOptionsExt as _};
use std::path::{Component, Path};

use super::super::{Registration, foreign_state, io_failure, unsafe_path};
use super::read_back;
use crate::model::{FailureCode, InstallFailure, InstallResult, MAX_DOCUMENT_BYTES};

#[cfg(target_vendor = "apple")]
mod flags {
    use std::ffi::c_int;

    pub(super) const O_RDWR: c_int = 0x2;
    pub(super) const O_NONBLOCK: c_int = 0x4;
    pub(super) const O_CREAT: c_int = 0x200;
    pub(super) const O_EXCL: c_int = 0x800;
    pub(super) const O_NOFOLLOW: c_int = 0x100;
    pub(super) const O_DIRECTORY: c_int = 0x10_0000;
    pub(super) const O_CLOEXEC: c_int = 0x100_0000;
    pub(super) const ELOOP: i32 = 62;
}

/// Only the tests run on Linux; the two architectures swap these values.
#[cfg(not(target_vendor = "apple"))]
mod flags {
    use std::ffi::c_int;

    const ARM: bool = cfg!(any(target_arch = "arm", target_arch = "aarch64"));
    pub(super) const O_RDWR: c_int = 0o2;
    pub(super) const O_NONBLOCK: c_int = 0o4000;
    pub(super) const O_CREAT: c_int = 0o100;
    pub(super) const O_EXCL: c_int = 0o200;
    pub(super) const O_NOFOLLOW: c_int = if ARM { 0o100_000 } else { 0o400_000 };
    pub(super) const O_DIRECTORY: c_int = if ARM { 0o40_000 } else { 0o200_000 };
    pub(super) const O_CLOEXEC: c_int = 0o2_000_000;
    pub(super) const ELOOP: i32 = 40;
}

use flags::{ELOOP, O_CLOEXEC, O_CREAT, O_DIRECTORY, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_RDWR};

const O_RDONLY: c_int = 0;
/// Darwin `RENAME_EXCL`, Linux `RENAME_NOREPLACE`.
const NO_REPLACE: u32 = if cfg!(target_vendor = "apple") { 4 } else { 1 };
const ENOTDIR: i32 = 20;

unsafe extern "C" {
    fn openat(directory: c_int, path: *const c_char, flags: c_int, ...) -> c_int;
    fn mkdirat(directory: c_int, path: *const c_char, mode: u32) -> c_int;
    fn renameat(
        from_directory: c_int,
        from: *const c_char,
        to_directory: c_int,
        to: *const c_char,
    ) -> c_int;
    fn unlinkat(directory: c_int, path: *const c_char, flags: c_int) -> c_int;
    /// The rename that fails with `EEXIST` instead of replacing its destination.
    #[cfg_attr(target_vendor = "apple", link_name = "renameatx_np")]
    #[cfg_attr(not(target_vendor = "apple"), link_name = "renameat2")]
    fn rename_no_replace(
        from_directory: c_int,
        from: *const c_char,
        to_directory: c_int,
        to: *const c_char,
        flags: u32,
    ) -> c_int;
    fn fsync(fd: c_int) -> c_int;
}

/// Whether a walk may make the folders that are missing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Walk {
    Check,
    Create,
}

/// The seam of the tests that change an entry between its examination and the mutation of its name.
#[cfg(test)]
pub(super) mod seam {
    type Hook = Box<dyn FnOnce()>;

    thread_local! {
        static BEFORE_MUTATION: std::cell::RefCell<Option<Hook>> =
            const { std::cell::RefCell::new(None) };
    }

    pub(in super::super) fn set(hook: impl FnOnce() + 'static) {
        BEFORE_MUTATION.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
    }

    pub(super) fn run() {
        if let Some(hook) = BEFORE_MUTATION.with(|slot| slot.borrow_mut().take()) {
            hook();
        }
    }
}

/// The opened registration folder.
#[derive(Debug)]
pub(crate) struct RegistrationFolder(File);

/// A manifest that was read, and the open file that it was read from.
#[derive(Debug)]
pub(crate) struct Examined {
    pub(crate) registration: Registration,
    file: File,
}

fn c_name(name: &OsStr) -> InstallResult<CString> {
    CString::new(name.as_bytes()).map_err(|_| unsafe_path())
}

/// Opens `name` in `directory`. The mode is read only by a creating open.
fn open_in(directory: &File, name: &OsStr, flags: c_int) -> io::Result<File> {
    let name = CString::new(name.as_bytes()).map_err(io::Error::other)?;
    let flags = flags | O_NOFOLLOW | O_CLOEXEC;
    // SAFETY: the descriptor is live and `name` is NUL-terminated and outlives the call.
    let fd = unsafe { openat(directory.as_raw_fd(), name.as_ptr(), flags, 0o600_u32) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: `fd` was just opened and is owned here.
    Ok(unsafe { File::from_raw_fd(fd) })
}

/// Opens one folder of the walk; `None` when it is not there. A link or a non-folder is
/// `UnsafePath`.
fn open_folder(parent: &File, name: &OsStr) -> InstallResult<Option<File>> {
    match open_in(parent, name, O_RDONLY | O_DIRECTORY) {
        Ok(folder) => Ok(Some(folder)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) if matches!(error.raw_os_error(), Some(ELOOP | ENOTDIR)) => Err(unsafe_path()),
        Err(_) => Err(io_failure()),
    }
}

/// Makes one folder, private to the user, and opens it. Something that appeared meanwhile has to
/// pass the same open.
fn create_folder(parent: &File, name: &OsStr) -> InstallResult<File> {
    let c_name = c_name(name)?;
    // SAFETY: the descriptor is live and `c_name` is NUL-terminated.
    if unsafe { mkdirat(parent.as_raw_fd(), c_name.as_ptr(), 0o700) } != 0
        && io::Error::last_os_error().kind() != io::ErrorKind::AlreadyExists
    {
        return Err(io_failure());
    }
    open_folder(parent, name)?.ok_or_else(io_failure)
}

/// Walks from `home` to `parent` one folder at a time and refuses a link or a non-folder, which
/// is `UnsafePath`. `home` itself is not checked: the system chooses it. `None` when a folder is
/// missing in [`Walk::Check`]; [`Walk::Create`] makes the missing ones.
pub(crate) fn open_registration_folder(
    home: &Path,
    parent: &Path,
    walk: Walk,
) -> InstallResult<Option<RegistrationFolder>> {
    let below = parent.strip_prefix(home).map_err(|_| unsafe_path())?;
    let mut folder = match OpenOptions::new()
        .read(true)
        .custom_flags(O_DIRECTORY)
        .open(home)
    {
        Ok(home) => home,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(unsafe_path()),
        Err(_) => return Err(io_failure()),
    };
    for component in below.components() {
        let Component::Normal(name) = component else {
            return Err(unsafe_path());
        };
        folder = match open_folder(&folder, name)? {
            Some(next) => next,
            None if walk == Walk::Check => return Ok(None),
            None => create_folder(&folder, name)?,
        };
    }
    Ok(Some(RegistrationFolder(folder)))
}

impl RegistrationFolder {
    /// The manifest `name`, or `None` when absent. A link or a non-file is foreign.
    pub(crate) fn read(&self, name: &OsStr) -> InstallResult<Option<Examined>> {
        // `O_NONBLOCK`: a pipe at this name must not hold the open.
        let mut file = match open_in(&self.0, name, O_RDONLY | O_NONBLOCK) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) if error.raw_os_error() == Some(ELOOP) => return Err(foreign_state()),
            Err(_) => return Err(io_failure()),
        };
        if !file.metadata().map_err(|_| io_failure())?.is_file() {
            return Err(foreign_state());
        }
        let mut bytes = Vec::new();
        (&mut file)
            .take(MAX_DOCUMENT_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| io_failure())?;
        let registration = Registration::new(bytes).map_err(|_| foreign_state())?;
        Ok(Some(Examined { registration, file }))
    }

    /// Writes `bytes` to the new file `staging`, then renames it onto `name`, which must still
    /// be `examined`: that file, or nothing.
    pub(crate) fn replace(
        &self,
        name: &OsStr,
        examined: Option<&Examined>,
        staging: &OsStr,
        bytes: &[u8],
    ) -> InstallResult<()> {
        let mut file = match open_in(&self.0, staging, O_RDWR | O_CREAT | O_EXCL) {
            Ok(file) => file,
            // A fresh one-shot name is occupied: refuse without touching it.
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                return Err(InstallFailure::new(FailureCode::CleanupPending));
            }
            Err(_) => return Err(io_failure()),
        };
        let published = write_all_back(&mut file, bytes)
            .and_then(|()| self.publish(staging, &file, name, examined));
        // Only the file that this call created is discarded.
        if published.is_err() && self.denotes(staging, &file) {
            let _ = self.unlink(staging);
        }
        published?;
        self.flush()
    }

    /// Removes the examined manifest `name`; another entry there stays.
    pub(crate) fn remove(&self, name: &OsStr, examined: &Examined) -> InstallResult<()> {
        #[cfg(test)]
        seam::run();
        if !self.denotes(name, &examined.file) {
            return Err(unsafe_path());
        }
        self.unlink(name)?;
        self.flush()
    }

    /// The rename of a publication, with both names compared directly before it.
    fn publish(
        &self,
        staging: &OsStr,
        staged: &File,
        name: &OsStr,
        examined: Option<&Examined>,
    ) -> InstallResult<()> {
        #[cfg(test)]
        seam::run();
        let unchanged = match examined {
            Some(examined) => self.denotes(name, &examined.file),
            None => self.is_absent(name),
        };
        if !unchanged {
            return Err(unsafe_path());
        }
        if !self.denotes(staging, staged) {
            return Err(InstallFailure::new(FailureCode::CleanupPending));
        }
        match examined {
            Some(_) => self.rename(staging, name),
            None => self.rename_new(staging, name),
        }
    }

    /// The rename onto a name that was absent: an entry made there since then stays.
    pub(crate) fn rename_new(&self, from: &OsStr, to: &OsStr) -> InstallResult<()> {
        let (from, to) = (c_name(from)?, c_name(to)?);
        let fd = self.0.as_raw_fd();
        // SAFETY: the descriptor is live and both names are NUL-terminated.
        if unsafe { rename_no_replace(fd, from.as_ptr(), fd, to.as_ptr(), NO_REPLACE) } == 0 {
            return Ok(());
        }
        match io::Error::last_os_error().kind() {
            io::ErrorKind::AlreadyExists => Err(unsafe_path()),
            _ => Err(io_failure()),
        }
    }

    /// Whether the entry `name`, no link followed, is the file that `held` is open on.
    fn denotes(&self, name: &OsStr, held: &File) -> bool {
        let entry = open_in(&self.0, name, O_RDONLY | O_NONBLOCK).and_then(|file| file.metadata());
        match (entry, held.metadata()) {
            (Ok(entry), Ok(held)) => (entry.dev(), entry.ino()) == (held.dev(), held.ino()),
            _ => false,
        }
    }

    fn is_absent(&self, name: &OsStr) -> bool {
        open_in(&self.0, name, O_RDONLY | O_NONBLOCK)
            .is_err_and(|error| error.kind() == io::ErrorKind::NotFound)
    }

    fn rename(&self, from: &OsStr, to: &OsStr) -> InstallResult<()> {
        let (from, to) = (c_name(from)?, c_name(to)?);
        let fd = self.0.as_raw_fd();
        // SAFETY: the descriptor is live and both names are NUL-terminated.
        if unsafe { renameat(fd, from.as_ptr(), fd, to.as_ptr()) } != 0 {
            return Err(io_failure());
        }
        Ok(())
    }

    fn unlink(&self, name: &OsStr) -> InstallResult<()> {
        let name = c_name(name)?;
        // SAFETY: the descriptor is live and `name` is NUL-terminated.
        if unsafe { unlinkat(self.0.as_raw_fd(), name.as_ptr(), 0) } != 0 {
            return Err(io_failure());
        }
        Ok(())
    }

    fn flush(&self) -> InstallResult<()> {
        // SAFETY: the descriptor is live for this call.
        if unsafe { fsync(self.0.as_raw_fd()) } != 0 {
            return Err(io_failure());
        }
        Ok(())
    }
}

/// Writes, flushes and reads the exact bytes back.
fn write_all_back(file: &mut File, bytes: &[u8]) -> InstallResult<()> {
    file.write_all(bytes).map_err(|_| io_failure())?;
    file.sync_all().map_err(|_| io_failure())?;
    read_back(file, bytes).map_err(|_| io_failure())
}
