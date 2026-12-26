//! The central role a watch client needs. It runs only when the controller starts, which the
//! emulator cannot do, so it is compiled and linked but never claimed as executed.

use esp32_nimble::utilities::BleUuid;
use esp32_nimble::{uuid128, BLEDevice, BLEError, BLEScan};
use serde_json::json;

const SERVICE: BleUuid = uuid128!("8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51");
const WRITE: BleUuid = uuid128!("8e400001-8f3c-4d1a-b64a-8e3c9b0d2a51");
const NOTIFY: BleUuid = uuid128!("8e400002-8f3c-4d1a-b64a-8e3c9b0d2a51");
const MTU: u16 = 247;
const SCAN_MS: i32 = 10_000;

/// Scan for the Veles service, connect, subscribe and write one full payload.
pub async fn round_trip() -> Result<(), BLEError> {
    let device = BLEDevice::take();
    spike_core::emit(json!({"event": "radio-up"}));
    device.set_preferred_mtu(MTU)?;
    let mut scan = BLEScan::new();
    let found = scan
        .active_scan(true)
        .interval(100)
        .window(99)
        .start(device, SCAN_MS, |peer, data| {
            data.is_advertising_service(&SERVICE).then(|| *peer)
        })
        .await?;
    let Some(peer) = found else {
        return Ok(());
    };
    let mut client = device.new_client();
    client.connect(&peer.addr()).await?;
    let service = client.get_service(SERVICE).await?;
    let notify = service.get_characteristic(NOTIFY).await?;
    notify.on_notify(|_| {}).subscribe_notify(false).await?;
    let write = service.get_characteristic(WRITE).await?;
    write
        .write_value(&[0; MTU as usize - 3], false)
        .await?;
    client.disconnect()
}
