mod support;
use std::collections::HashMap;
use std::time::Duration;
use serde_json::{Value, json};
use support::*;
use veles_ble_host::backend::{BackendEvent, Discovered};
use veles_ble_host::fragment::LinkCapacity;

const RUNS: &[&str] = &[
    "otp07-follow-up/34c2a40/macos/radio-off-links-160s",
    "otp07-follow-up/34c2a40/windows/f4/kill-open",
    "otp07-follow-up/273add6/windows/close/closeport-2",
    "otp07-follow-up/34c2a40/macos/f4/unusable",
    "otp07-follow-up/273add6/windows/f4/stop-app",

    "otp07-follow-up/273add6/windows/close/shutdown-1",
    "otp07-follow-up/34c2a40/windows/f4/kill-scheduled",
    "otp07-follow-up/34c2a40/windows/radio-off-links",
    "otp07-follow-up/34c2a40/macos/radio-off-search",
    "otp07-follow-up/273add6/windows/f4/unusable",
    "otp07-follow-up/273add6/windows/service-held",
    "gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/computers/windows/ambiguous-address",
];
fn zeros(n: usize) -> String {
    let full = "AAAA".repeat(n / 3);
    match n % 3 { 0 => full, 1 => full + "AA==", _ => full + "AAA=" }
}
fn key(v: &Value) -> String {
    let f = |k: &str| v[k].as_str().unwrap_or("-").to_string();
    format!("{} {} {} {} {}", f("type"), f("request_id"), f("code"), f("stage"), f("status"))
}
fn replay(run: &str) {
    let path = format!("{}/../../docs/evidence/{run}/log.jsonl", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(path).unwrap();
    let rows: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    let refused: Vec<String> = rows.iter().filter(|r| r["data"]["stage"] == "unsupported_target")
        .filter_map(|e| rows.iter().find(|r| r["dir"] == "out" && r["port"] == e["port"] && r["data"]["request_id"] == e["data"]["request_id"]))
        .map(|r| r["data"]["platform_hint"].as_str().unwrap().to_string()).collect();
    let last = rows.iter().map(|r| r["port"].as_u64().unwrap()).max().unwrap();
    for port in 1..=last {
        let mut rig = Rig::new();
        let mut alias: HashMap<String, String> = HashMap::new();
        let mut conns: HashMap<String, u64> = HashMap::new(); // request or alias -> token
        let mut scans: HashMap<String, u64> = HashMap::new();
        let (mut want, mut got) = (vec![], vec![]);
        let mut at = 0i64; let mut tx = 0u8;
        for r in rows.iter().filter(|r| r["port"] == port) {
            let d = &r["data"]; let t = r["at"].as_i64().unwrap();
            if at == 0 { at = t; }
            if t > at { rig.advance(Duration::from_millis((t - at) as u64)); at = t; }
            let id = d["request_id"].as_str().unwrap_or("").to_string();
            let kind = d["type"].as_str().unwrap_or("");
            match r["dir"].as_str().unwrap() {
                "out" => {
                    let mut v = d.clone();
                    if let Some(n) = d["record_base64"]["size"].as_u64() { v["record_base64"] = json!(zeros(n as usize)); }
                    for k in ["connection_handle", "device_handle", "scan_handle"] {
                        if let Some(a) = d[k].as_str() { v[k] = json!(alias.get(a).unwrap_or_else(|| panic!("{run} {a}"))); }
                    }
                    if let Some(h) = d["platform_hint"].as_str() { if refused.iter().any(|x| x == h) { v["platform_hint"] = json!("#other"); } }
                    let before = rig.calls().len();
                    rig.frame(v);
                    for c in &rig.calls()[before..] {
                        match c {
                            Call::Connect(t, _) => { conns.insert(id.clone(), *t); }
                            Call::StartScan(t, _) => { scans.insert(id.clone(), *t); }
                            _ => {}
                        }
                    }
                }
                "in" => {
                    want.push(key(d));
                    match (kind, id.as_str(), d["code"].as_str().unwrap_or("")) {
                        ("connected", ..) => rig.inject(BackendEvent::Connected { conn: conns[&id], capacity: LinkCapacity::AttMtu(517), platform_hint: d["platform_hint"].as_str().map(str::to_string) }),
                        ("error", _, "connect_failed") => { let c = conns[&id]; rig.inject(BackendEvent::ConnectFailed { conn: c, failure: failure(Box::leak(d["stage"].as_str().unwrap().to_string().into_boxed_str()), d["recoverability"] == "retryable") }); let _ = rig.inject_status(BackendEvent::LinkReleased { conn: c }); rig.pump_ingress(); }
                        ("error", _, "scan_failed") if !id.is_empty() => { let s = scans[&id]; rig.inject(BackendEvent::ScanFailed { scan: s, failure: failure("radio_off", true) }); let _ = rig.inject_status(BackendEvent::ScanReleased { scan: s }); rig.pump_ingress(); }
                        ("scan_state", i, _) if d["status"] == "started" => rig.inject(BackendEvent::ScanStarted { scan: scans[i] }),
                        ("error", "", "scan_failed") => { let c = scans[d["scan_handle"].as_str().unwrap()]; let _ = rig.inject_status(BackendEvent::ScanFailed { scan: c, failure: failure("radio_off", true) }); let _ = rig.inject_status(BackendEvent::ScanReleased { scan: c }); rig.pump_ingress(); }
                        ("scan_state", i, _) if !i.is_empty() => { let c = scans[d["scan_handle"].as_str().unwrap()]; let _ = rig.inject_status(BackendEvent::ScanReleased { scan: c }); rig.pump_ingress(); }
                        ("disconnected", "", _) => { let c = conns[d["connection_handle"].as_str().unwrap()]; let _ = rig.inject_status(BackendEvent::LinkLost { conn: c }); let _ = rig.inject_status(BackendEvent::LinkReleased { conn: c }); rig.pump_ingress(); }
                        ("disconnected", ..) => { let c = conns[d["connection_handle"].as_str().unwrap()]; let _ = rig.inject_status(BackendEvent::LinkReleased { conn: c }); rig.pump_ingress(); }
                        ("sent", ..) => { let (c, s, _) = rig.last_write(); rig.inject(BackendEvent::WriteDone { conn: c, send: s }); }
                        ("message", ..) => { tx = tx.wrapping_add(1); let c = conns[d["connection_handle"].as_str().unwrap()]; rig.inbound(c, &vec![0; d["record_base64"]["size"].as_u64().unwrap() as usize], 517, tx); }
                        ("device_found", ..) => { let s = scans[d["scan_handle"].as_str().unwrap()]; rig.inject(BackendEvent::Advertisement { scan: s, device: Discovered { platform_hint: d["platform_hint"].as_str().unwrap_or(d["device_handle"].as_str().unwrap()).to_string(), label: "phone".into(), advertisement: None } }); }
                        ("shutdown_complete", ..) => rig.inject(BackendEvent::ShutdownComplete),
                        _ => {}
                    }
                }
                _ => {}
            }
            for e in rig.events() {
                got.push(key(&e));
                if r["dir"] == "in" {
                    for k in ["connection_handle", "device_handle", "scan_handle"] {
                        if let (Some(a), Some(x)) = (d[k].as_str(), e[k].as_str()) { alias.insert(a.into(), x.into()); 
                            if k == "connection_handle" && kind == "connected" { let t = conns[&id]; conns.insert(a.into(), t); }
                            if k == "scan_handle" && d["status"] == "started" { let t = scans[&id]; scans.insert(a.into(), t); } }
                    }
                }
            }
        }
        let same = want == got;
        eprintln!("{run} port {port}: {} want {} got {}", if same {"SAME"} else {"DIFF"}, want.len(), got.len());
        if !same { let i = want.iter().zip(&got).position(|(a, b)| a != b).unwrap_or(want.len().min(got.len()));
            eprintln!("  at {i}\n  want {:?}\n  got  {:?}", &want[i.saturating_sub(1)..(i+4).min(want.len())], &got[i.saturating_sub(1)..(i+4).min(got.len())]); }
    }
}
#[test]
fn probe() { for r in RUNS { let _ = std::panic::catch_unwind(|| replay(r)); } }
