//! Client login measurements: time per operation and the heap the login needs.

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::time::Instant;

use serde_json::Value;

use crate::api::{Session, ROLE_A, ROLE_B};
use crate::vectors::output;

static CURRENT: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);
static PAUSED: AtomicBool = AtomicBool::new(false);

fn note_peak() {
    if !PAUSED.load(Relaxed) {
        PEAK.fetch_max(CURRENT.load(Relaxed), Relaxed);
    }
}

fn grew(bytes: usize) {
    CURRENT.fetch_add(bytes, Relaxed);
    note_peak();
}

/// Counts the bytes Rust holds; the front ends install it with `#[global_allocator]`.
pub struct CountingAllocator;

// SAFETY: every call goes to the system allocator; only the sizes are counted.
unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let pointer = System.alloc(layout);
        if !pointer.is_null() {
            grew(layout.size());
        }
        pointer
    }

    unsafe fn dealloc(&self, pointer: *mut u8, layout: Layout) {
        System.dealloc(pointer, layout);
        CURRENT.fetch_sub(layout.size(), Relaxed);
    }

    unsafe fn realloc(&self, pointer: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        let moved = System.realloc(pointer, layout, size);
        if !moved.is_null() {
            CURRENT.fetch_sub(layout.size(), Relaxed);
            grew(size);
        }
        moved
    }
}

/// The code and context of the timed logins.
pub struct Setup {
    code: &'static [u8],
    context: Vec<u8>,
}

impl Setup {
    pub fn from_fixtures(fixtures: &Value) -> Result<Self, String> {
        let base = fixtures
            .as_array()
            .and_then(|all| all.iter().find(|f| f["id"] == "veles-pairing-code-000000"))
            .ok_or("no pairing fixture")?;
        Ok(Self {
            code: b"000000",
            context: output(base, "ctx")?,
        })
    }
}

/// One login: the four client operations in nanoseconds and the heap it needed.
pub struct Sample {
    pub ns: [u64; 4],
    pub peak_heap: usize,
    pub peak_heap_absolute: usize,
}

fn timed<T>(ns: &mut u64, work: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    let begin = Instant::now();
    let result = work();
    *ns = u64::try_from(begin.elapsed().as_nanos()).unwrap_or(u64::MAX);
    result
}

/// The server's part: in the increase of held bytes, but not a peak of its own.
fn untracked<T>(work: impl FnOnce() -> T) -> T {
    PAUSED.store(true, Relaxed);
    let result = work();
    PAUSED.store(false, Relaxed);
    note_peak();
    result
}

pub fn login(setup: &Setup) -> Result<Sample, String> {
    let server = Session::start(ROLE_A, setup.code, &setup.context)?;
    let baseline = CURRENT.load(Relaxed);
    PEAK.store(baseline, Relaxed);
    let mut ns = [0; 4];
    let client = timed(&mut ns[0], || {
        Session::start(ROLE_B, setup.code, &setup.context)
    })?;
    let confirmation = untracked(|| server.exchange(&client.point))?;
    timed(&mut ns[1], || client.exchange(&server.point))?;
    timed(&mut ns[2], || client.confirm(&confirmation))?;
    timed(&mut ns[3], || client.finish())?;
    let peak = PEAK.load(Relaxed);
    Ok(Sample {
        ns,
        peak_heap: peak.saturating_sub(baseline),
        peak_heap_absolute: peak,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::serial;

    #[test]
    fn peak_heap_counts_only_the_login() {
        let _guard = serial();
        let held = crate::vectors::fixtures();
        let setup = Setup::from_fixtures(&held).unwrap();
        let first = login(&setup).unwrap();
        let second = login(&setup).unwrap();
        assert!(first.peak_heap > 0 && first.peak_heap < 32 * 1024);
        assert!(first.peak_heap.abs_diff(second.peak_heap) < 1024);
        assert!(first.peak_heap_absolute > first.peak_heap);
    }
}
