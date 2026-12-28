//! Records what the bridge writes last, for the acceptance cases whose end Chrome hides (design D7).
//!
//! Configuration: `relay.conf` beside this executable, line 1 the bridge, line 2 the log folder.
//! Each start makes its own `start-<n>` there with `events.jsonl` (written line by line, at once)
//! and `stdout.bin`. Both directions pass through unchanged. Exit code: the bridge's, or 70 when it
//! could not be started. No part of a product build.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::exit;
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const EXIT_NO_BRIDGE: i32 = 70;

struct Log {
    file: Mutex<File>,
    started: Instant,
}

impl Log {
    /// One `write_all` for each line, without a buffer, so a killed relay loses nothing already logged.
    fn event(&self, kind: &str, extra: &str) {
        let wall = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis());
        let mono = self.started.elapsed().as_micros();
        let line =
            format!("{{\"kind\":\"{kind}\"{extra},\"wall_ms\":{wall},\"mono_us\":{mono}}}\n");
        if let Ok(mut file) = self.file.lock() {
            let _ = file.write_all(line.as_bytes());
        }
    }
}

/// The bridge with the ends of its pipes and a way to learn how it ended.
struct Bridge {
    pid: u32,
    input: Box<dyn Write + Send>,
    output: Box<dyn Read>,
    wait: Box<dyn FnOnce() -> Ending>,
}

enum Ending {
    Code(i32),
    #[cfg_attr(windows, expect(dead_code, reason = "Windows has no signals"))]
    Signal(i32),
}

#[cfg(not(target_os = "macos"))]
mod spawn {
    use super::{Bridge, Ending};
    use std::io;
    use std::process::{Command, ExitStatus, Stdio};

    pub fn bridge(program: &str, args: &[String]) -> io::Result<Bridge> {
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let (input, output) = (child.stdin.take(), child.stdout.take());
        let pid = child.id();
        match (input, output) {
            (Some(input), Some(output)) => Ok(Bridge {
                pid,
                input: Box::new(input),
                output: Box::new(output),
                wait: Box::new(move || child.wait().map_or(Ending::Code(-1), ending)),
            }),
            _ => Err(io::Error::other("no pipes")),
        }
    }

    #[cfg(unix)]
    fn ending(status: ExitStatus) -> Ending {
        use std::os::unix::process::ExitStatusExt;
        match status.code() {
            Some(code) => Ending::Code(code),
            None => Ending::Signal(status.signal().unwrap_or(0)),
        }
    }

    #[cfg(not(unix))]
    fn ending(status: ExitStatus) -> Ending {
        Ending::Code(status.code().unwrap_or(-1))
    }
}

/// macOS asks for the Bluetooth permission of the responsible process. The bridge is started as its
/// own responsible process, so that it is asked for its own permission, as when Chrome starts it.
#[cfg(target_os = "macos")]
mod spawn {
    use super::{Bridge, Ending};
    use std::ffi::{CString, c_char, c_int, c_short, c_void};
    use std::fs::File;
    use std::io;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::ptr;

    type Handle = *mut c_void;
    type Disclaim = unsafe extern "C" fn(*mut Handle, c_int) -> c_int;

    const RTLD_DEFAULT: Handle = -2isize as Handle;
    const SETSIGDEF: c_short = 0x04;
    const CLOEXEC_DEFAULT: c_short = 0x4000;
    const SIGPIPE_MASK: u32 = 1 << (13 - 1);

    unsafe extern "C" {
        fn pipe(fds: *mut c_int) -> c_int;
        fn dlsym(handle: Handle, symbol: *const c_char) -> Handle;
        fn _NSGetEnviron() -> *mut *const *mut c_char;
        fn posix_spawn_file_actions_init(actions: *mut Handle) -> c_int;
        fn posix_spawn_file_actions_adddup2(
            actions: *mut Handle,
            fd: c_int,
            new_fd: c_int,
        ) -> c_int;
        fn posix_spawn_file_actions_addinherit_np(actions: *mut Handle, fd: c_int) -> c_int;
        fn posix_spawnattr_init(attributes: *mut Handle) -> c_int;
        fn posix_spawnattr_setflags(attributes: *mut Handle, flags: c_short) -> c_int;
        fn posix_spawnattr_setsigdefault(attributes: *mut Handle, signals: *const u32) -> c_int;
        fn posix_spawn(
            pid: *mut c_int,
            path: *const c_char,
            actions: *const Handle,
            attributes: *const Handle,
            argv: *const *mut c_char,
            envp: *const *mut c_char,
        ) -> c_int;
        fn waitpid(pid: c_int, status: *mut c_int, options: c_int) -> c_int;
    }

    fn check(result: c_int) -> io::Result<()> {
        if result == 0 {
            Ok(())
        } else {
            Err(io::Error::from_raw_os_error(result))
        }
    }

    fn pipe_pair() -> io::Result<(OwnedFd, OwnedFd)> {
        let mut fds = [0 as c_int; 2];
        // SAFETY: `fds` has room for the two descriptors that `pipe` writes, and each is owned once.
        unsafe {
            if pipe(fds.as_mut_ptr()) != 0 {
                return Err(io::Error::last_os_error());
            }
            Ok((OwnedFd::from_raw_fd(fds[0]), OwnedFd::from_raw_fd(fds[1])))
        }
    }

    fn attributes() -> io::Result<Handle> {
        let name = CString::new("responsibility_spawnattrs_setdisclaim")?;
        // SAFETY: a symbol is only called after `dlsym` resolved it, with its documented signature.
        unsafe {
            let symbol = dlsym(RTLD_DEFAULT, name.as_ptr());
            if symbol.is_null() {
                return Err(io::Error::other(
                    "this macOS cannot disclaim responsibility",
                ));
            }
            let disclaim: Disclaim = std::mem::transmute::<Handle, Disclaim>(symbol);
            let mut attributes: Handle = ptr::null_mut();
            check(posix_spawnattr_init(&mut attributes))?;
            check(posix_spawnattr_setsigdefault(
                &mut attributes,
                &SIGPIPE_MASK,
            ))?;
            check(posix_spawnattr_setflags(
                &mut attributes,
                SETSIGDEF | CLOEXEC_DEFAULT,
            ))?;
            check(disclaim(&mut attributes, 1))?;
            Ok(attributes)
        }
    }

    fn start(program: &str, args: &[String], input: c_int, output: c_int) -> io::Result<c_int> {
        let words = std::iter::once(program)
            .chain(args.iter().map(String::as_str))
            .map(CString::new)
            .collect::<Result<Vec<_>, _>>()?;
        let mut argv: Vec<*mut c_char> = words.iter().map(|w| w.as_ptr().cast_mut()).collect();
        argv.push(ptr::null_mut());
        let attributes = attributes()?;
        let mut pid = 0;
        // SAFETY: all pointers outlive the call, `argv` and the environment end with a null entry.
        unsafe {
            let mut actions: Handle = ptr::null_mut();
            check(posix_spawn_file_actions_init(&mut actions))?;
            check(posix_spawn_file_actions_adddup2(&mut actions, input, 0))?;
            check(posix_spawn_file_actions_adddup2(&mut actions, output, 1))?;
            check(posix_spawn_file_actions_addinherit_np(&mut actions, 2))?;
            check(posix_spawn(
                &mut pid,
                words[0].as_ptr(),
                &actions,
                &attributes,
                argv.as_ptr(),
                *_NSGetEnviron(),
            ))?;
        }
        Ok(pid)
    }

    fn ending(pid: c_int) -> Ending {
        let mut status = 0;
        // SAFETY: `status` is a valid place for the result of the child that this process started.
        let waited = unsafe { waitpid(pid, &mut status, 0) };
        match (waited == pid, status & 0x7f) {
            (false, _) => Ending::Code(-1),
            (true, 0) => Ending::Code((status >> 8) & 0xff),
            (true, signal) => Ending::Signal(signal),
        }
    }

    pub fn bridge(program: &str, args: &[String]) -> io::Result<Bridge> {
        let (child_input, input) = pipe_pair()?;
        let (output, child_output) = pipe_pair()?;
        let pid = start(
            program,
            args,
            child_input.as_raw_fd(),
            child_output.as_raw_fd(),
        )?;
        Ok(Bridge {
            pid: pid.unsigned_abs(),
            input: Box::new(File::from(input)),
            output: Box::new(File::from(output)),
            wait: Box::new(move || ending(pid)),
        })
    }
}

/// `(bridge, log folder)` from the file beside this executable.
fn configuration() -> io::Result<(String, PathBuf)> {
    let own = std::env::current_exe()?;
    let text = fs::read_to_string(own.with_file_name("relay.conf"))?;
    let mut lines = text.lines();
    match (lines.next(), lines.next()) {
        (Some(bridge), Some(logs)) => Ok((bridge.to_string(), PathBuf::from(logs))),
        _ => Err(io::Error::other(
            "relay.conf needs the bridge and the log folder",
        )),
    }
}

/// A new `start-<n>` folder; `create_dir` fails for a taken number, so two starts never share one.
fn new_folder(logs: &Path) -> io::Result<PathBuf> {
    for n in 1..=10_000 {
        let folder = logs.join(format!("start-{n}"));
        match fs::create_dir(&folder) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            result => return result.map(|()| folder),
        }
    }
    Err(io::Error::other("no free start folder"))
}

fn new_file(path: PathBuf) -> io::Result<File> {
    OpenOptions::new().write(true).create_new(true).open(path)
}

/// Chrome to bridge. The end of the input closes the bridge's input, which is how the bridge sees it.
fn forward_input(mut to: Box<dyn Write + Send>, log: Arc<Log>) {
    std::thread::spawn(move || {
        let mut buffer = [0u8; 65536];
        let mut from = io::stdin().lock();
        log.event(pass_input(&mut from, &mut to, &mut buffer), "");
        drop(to);
    });
}

/// Passes the input on until it ends; the word says whether it ended or failed.
fn pass_input(from: &mut impl Read, to: &mut impl Write, buffer: &mut [u8]) -> &'static str {
    loop {
        match next_chunk(from, buffer) {
            Ok(0) => return "in_eof",
            Ok(n) if to.write_all(&buffer[..n]).and_then(|()| to.flush()).is_ok() => {}
            _ => return "in_error",
        }
    }
}

fn next_chunk(from: &mut impl Read, buffer: &mut [u8]) -> io::Result<usize> {
    loop {
        match from.read(buffer) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            result => return result,
        }
    }
}

/// Bridge to Chrome. When Chrome no longer reads, the bridge's output is still read to its end.
fn forward_output(mut from: Box<dyn Read>, mut copy: File, log: &Log) {
    let mut buffer = [0u8; 65536];
    let (mut total, mut chrome_reads) = (0u64, true);
    let mut to = io::stdout().lock();
    let end = loop {
        let n = match next_chunk(&mut from, &mut buffer) {
            Ok(0) => break "out_eof",
            Ok(n) => n,
            Err(_) => break "out_error",
        };
        total += n as u64;
        let _ = copy.write_all(&buffer[..n]);
        log.event("out", &format!(",\"bytes\":{n},\"total\":{total}"));
        if chrome_reads
            && to
                .write_all(&buffer[..n])
                .and_then(|()| to.flush())
                .is_err()
        {
            chrome_reads = false;
            log.event("chrome_gone", "");
        }
    };
    log.event(end, "");
}

fn run() -> io::Result<i32> {
    let (program, logs) = configuration()?;
    let folder = new_folder(&logs)?;
    let log = Arc::new(Log {
        file: Mutex::new(new_file(folder.join("events.jsonl"))?),
        started: Instant::now(),
    });
    let copy = new_file(folder.join("stdout.bin"))?;
    let args: Vec<String> = std::env::args().skip(1).collect();
    let bridge = spawn::bridge(&program, &args)?;
    log.event("start", &format!(",\"child_pid\":{}", bridge.pid));
    forward_input(bridge.input, Arc::clone(&log));
    forward_output(bridge.output, copy, &log);
    let code = match (bridge.wait)() {
        Ending::Code(code) => {
            log.event("exit", &format!(",\"code\":{code}"));
            code
        }
        Ending::Signal(signal) => {
            log.event("exit", &format!(",\"signal\":{signal}"));
            128 + signal
        }
    };
    Ok(code)
}

fn main() {
    match run() {
        Ok(code) => exit(code),
        Err(error) => {
            eprintln!("pipe relay: {error}");
            exit(EXIT_NO_BRIDGE);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Broken;

    impl Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::Error::other("broken"))
        }
    }

    #[test]
    fn a_read_error_is_not_logged_as_the_end_of_the_output() {
        let folder = std::env::temp_dir().join(format!("relay-test-{}", std::process::id()));
        fs::create_dir(&folder).unwrap();
        let log = Log {
            file: Mutex::new(new_file(folder.join("events")).unwrap()),
            started: Instant::now(),
        };
        forward_output(
            Box::new(Broken),
            new_file(folder.join("copy")).unwrap(),
            &log,
        );
        let events = fs::read_to_string(folder.join("events")).unwrap();
        fs::remove_dir_all(&folder).unwrap();
        assert!(events.contains("out_error"), "{events}");
        assert!(!events.contains("out_eof"), "{events}");
    }
}
