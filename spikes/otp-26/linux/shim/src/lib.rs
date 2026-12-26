//! The entry that the ESP-IDF `linux` application calls.

use std::ffi::{c_char, c_int, CStr};

use spike_core::{CountingAllocator, Platform};

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

/// Returns 0 only when no vector failed.
///
/// # Safety
/// `idf_version` is a NUL-terminated string.
#[no_mangle]
pub unsafe extern "C" fn otp26_spike_run(idf_version: *const c_char) -> c_int {
    let outcome = spike_core::run(&Platform {
        target: "linux",
        idf: CStr::from_ptr(idf_version).to_string_lossy().into_owned(),
        stack_peak: || None,
        free_heap_min: || None,
    });
    spike_core::emit_done(&outcome);
    c_int::from(outcome.failed > 0)
}
