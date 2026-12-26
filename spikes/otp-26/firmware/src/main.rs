//! The SPAKE2 vectors and the BLE central on the ESP32-S3.

mod central;
mod platform;

use esp_idf_svc::hal::task::block_on;
use esp_idf_svc::sys;
use serde_json::json;
use spike_core::{emit, emit_done, CountingAllocator};

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

/// Stands in for the ADC calibration that never ends under QEMU.
#[cfg(feature = "qemu")]
#[no_mangle]
extern "C" fn __wrap_adc_calc_hw_calibration_code(_unit: i32, _attenuation: i32) -> u32 {
    0
}

fn main() {
    sys::link_patches();
    let outcome = spike_core::run(&platform::platform());
    emit(json!({"event": "ble-linked", "crate": "esp32-nimble 0.14.0"}));
    emit_done(&outcome);
    // Past `done` nothing changes the verdict: the controller start is only recorded.
    emit(json!({"event": "radio-attempt"}));
    if let Err(error) = block_on(central::round_trip()) {
        println!("central: {error}");
    }
}
