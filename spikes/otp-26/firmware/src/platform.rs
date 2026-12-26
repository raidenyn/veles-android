//! What the core cannot know about the chip.

use std::ffi::CStr;

use esp_idf_svc::sys;
use spike_core::{Platform, MEASURE_STACK};

/// The calling task's peak stack use; ESP-IDF counts the high-water mark in bytes.
fn stack_peak() -> Option<u32> {
    // SAFETY: a null handle names the calling task.
    let unused = unsafe { sys::uxTaskGetStackHighWaterMark(std::ptr::null_mut()) };
    u32::try_from(MEASURE_STACK).ok()?.checked_sub(unused)
}

fn free_heap_min() -> Option<u32> {
    // SAFETY: no arguments, reads a counter.
    Some(unsafe { sys::esp_get_minimum_free_heap_size() })
}

pub fn platform() -> Platform {
    // SAFETY: ESP-IDF returns a static NUL-terminated string.
    let idf = unsafe { CStr::from_ptr(sys::esp_get_idf_version()) };
    Platform {
        target: "esp32s3",
        idf: idf.to_string_lossy().into_owned(),
        stack_peak,
        free_heap_min,
    }
}
