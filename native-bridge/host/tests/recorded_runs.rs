//! The host's half of device cases: recorded runs of real devices (`docs/evidence`) replayed
//! through the core with the fake backend. The requests of the record go in as frames, what the
//! Bluetooth stack reported goes in as backend events, and the events that the core writes are
//! compared with the recorded ones. What the core decides itself (refusals, a shutdown) is not
//! injected, only compared.

mod support;

use std::collections::HashMap;
use std::time::Duration;

use serde_json::{Value, json};
use support::*;
use veles_ble_host::backend::{BackendEvent, Discovered, Token};
use veles_ble_host::core::Input;
use veles_ble_host::fragment::LinkCapacity;

const FOLLOW_UP: &str = "otp07-follow-up";
const GATE_C: &str = "gate-c/7707b4f131b477c084bce02d0acbb4189cecf519/computers";
const HANDLES: [&str; 3] = ["connection_handle", "device_handle", "scan_handle"];
/// Answers to different requests that are closer than this may change places.
const SAME_MOMENT: i64 = 20;

/// One event of the host, as the comparison sees it.
#[derive(Clone, Debug, PartialEq)]
struct Seen {
    at: i64,
    request: String,
    what: String,
}

fn text(value: &Value, field: &str) -> String {
    value[field].as_str().unwrap_or("-").to_string()
}

fn seen(at: i64, event: &Value) -> Seen {
    let what = ["type", "code", "stage", "status"].map(|field| text(event, field));
    Seen {
        at,
        request: text(event, "request_id"),
        what: what.join(" "),
    }
}

/// The first difference of the two lists, with the position in the record. `None` when they match,
/// apart from answers of one moment that changed places.
fn difference(want: &[Seen], got: &[Seen]) -> Option<String> {
    let mut want = want.to_vec();
    for (position, answer) in got.iter().enumerate() {
        match place(&mut want, position, answer) {
            true => {}
            false => return Some(describe(&want, got, position)),
        }
    }
    (want.len() != got.len()).then(|| describe(&want, got, got.len()))
}

fn same(left: &Seen, right: &Seen) -> bool {
    left.request == right.request && left.what == right.what
}

/// Moves the recorded answer to `position` when it is there, or close enough behind it.
fn place(want: &mut [Seen], position: usize, answer: &Seen) -> bool {
    let Some(first) = want.get(position).cloned() else {
        return false;
    };
    let found = want[position..].iter().position(|candidate| {
        same(candidate, answer)
            && candidate.at - first.at < SAME_MOMENT
            && (candidate.request != first.request || same(candidate, &first))
    });
    let Some(offset) = found else { return false };
    want[position..=position + offset].rotate_right(1);
    true
}

fn describe(want: &[Seen], got: &[Seen], position: usize) -> String {
    format!(
        "event {position}\n  recorded {:?}\n  written  {:?}",
        want.get(position),
        got.get(position)
    )
}

/// The record of one run.
struct Record {
    name: String,
    rows: Vec<Value>,
}

impl Record {
    fn read(name: &str) -> Self {
        let path = format!(
            "{}/../../docs/evidence/{name}/log.jsonl",
            env!("CARGO_MANIFEST_DIR")
        );
        let content = std::fs::read_to_string(&path).unwrap_or_else(|error| {
            panic!("{path}: {error}");
        });
        let rows = content
            .lines()
            .map(|line| serde_json::from_str(line).expect("a JSON line"))
            .collect();
        Self {
            name: name.to_string(),
            rows,
        }
    }

    fn ports(&self) -> u64 {
        self.rows
            .iter()
            .filter_map(|row| row["port"].as_u64())
            .max()
            .expect("a port")
    }

    /// The addresses that the recorded host could not read.
    fn unreadable(&self) -> Vec<String> {
        self.rows
            .iter()
            .filter(|row| row["data"]["stage"] == "unsupported_target")
            .filter_map(|answer| self.request_of(answer))
            .filter_map(|request| request["data"]["platform_hint"].as_str())
            .map(str::to_string)
            .collect()
    }

    /// Whether the recorded host still held the link of this event: the next connect to its
    /// address was refused as already connected. CoreBluetooth then never reported the release.
    fn still_held_after(&self, position: usize) -> bool {
        let event = &self.rows[position];
        let Some(address) = self.address_of(event) else {
            return false;
        };
        self.rows[position..]
            .iter()
            .filter(|row| row["dir"] == "out" && row["port"] == event["port"])
            .find(|row| row["data"]["platform_hint"] == *address)
            .is_some_and(|next| self.answer_of(next).is_some_and(|code| code == "busy"))
    }

    /// The address of a failed connect or of a lost link.
    fn address_of(&self, event: &Value) -> Option<&Value> {
        let link = &event["data"]["connection_handle"];
        let about = match link.is_null() {
            true => self.request_of(event)?,
            false => self.rows.iter().find(|row| {
                row["port"] == event["port"]
                    && row["data"]["type"] == "connected"
                    && row["data"]["connection_handle"] == *link
            })?,
        };
        Some(&about["data"]["platform_hint"]).filter(|hint| !hint.is_null())
    }

    fn answer_of(&self, request: &Value) -> Option<&Value> {
        self.rows
            .iter()
            .find(|row| {
                row["dir"] == "in"
                    && row["port"] == request["port"]
                    && row["data"]["request_id"] == request["data"]["request_id"]
            })
            .map(|row| &row["data"]["code"])
    }

    fn request_of(&self, answer: &Value) -> Option<&Value> {
        self.rows.iter().find(|row| {
            row["dir"] == "out"
                && row["port"] == answer["port"]
                && row["data"]["request_id"] == answer["data"]["request_id"]
        })
    }
}

/// The host of one port, and what joins the record's names to the core's.
struct Host {
    rig: Rig,
    unreadable: Vec<String>,
    handles: HashMap<String, String>,
    /// Backend tokens by request id, and later by the handle's recorded name.
    links: HashMap<String, Token>,
    scans: HashMap<String, Token>,
    transaction: u8,
    /// The stack does not report the release of the link of the current event.
    held: bool,
    want: Vec<Seen>,
    got: Vec<Seen>,
}

impl Host {
    fn new(unreadable: Vec<String>) -> Self {
        Self {
            rig: Rig::new(),
            unreadable,
            handles: HashMap::new(),
            links: HashMap::new(),
            scans: HashMap::new(),
            transaction: 0,
            held: false,
            want: Vec::new(),
            got: Vec::new(),
        }
    }

    fn row(&mut self, at: i64, row: &Value) {
        let data = &row["data"];
        match row["dir"].as_str() {
            Some("out") => self.request(data),
            Some("in") => {
                self.want.push(seen(at, data));
                self.result(data);
            }
            _ => {}
        }
        self.collect(at, row);
    }

    /// The recorded request with the core's handles and record bytes of the recorded size.
    fn translate(&self, data: &Value) -> Value {
        let mut request = data.clone();
        if let Some(size) = data["record_base64"]["size"].as_u64() {
            request["record_base64"] = json!(zeros(size as usize));
        }
        for field in HANDLES {
            if let Some(name) = data[field].as_str() {
                let handle = self.handles.get(name).expect("a handle that was given");
                request[field] = json!(handle);
            }
        }
        let hint = data["platform_hint"].as_str();
        if hint.is_some_and(|hint| self.unreadable.iter().any(|other| other == hint)) {
            // The fake backend refuses a hint that is only an observation.
            request["platform_hint"] = json!(alias("", "unreadable"));
        }
        request
    }

    fn request(&mut self, data: &Value) {
        let before = self.rig.calls().len();
        let request = self.translate(data);
        self.rig.frame(request);
        let id = text(data, "request_id");
        for call in &self.rig.calls()[before..] {
            match call {
                Call::Connect(token, _) => self.links.insert(id.clone(), *token),
                Call::StartScan(token, _) => self.scans.insert(id.clone(), *token),
                _ => None,
            };
        }
    }

    /// Reports what the Bluetooth stack did to cause this recorded event.
    fn result(&mut self, data: &Value) {
        match data["type"].as_str() {
            Some("connected") => self.connected(data),
            Some("disconnected") => self.disconnected(data),
            Some("error") => self.error(data),
            Some("scan_state") => self.scan_state(data),
            Some("device_found") => self.found(data),
            Some("sent") => self.written(),
            Some("message") => self.notified(data),
            Some("shutdown_complete") => self.rig.inject(BackendEvent::ShutdownComplete),
            _ => {}
        }
    }

    fn link(&self, data: &Value) -> Token {
        self.links[data["connection_handle"].as_str().expect("a link")]
    }

    fn scan(&self, data: &Value) -> Token {
        self.scans[data["scan_handle"].as_str().expect("a scan")]
    }

    /// A release is reported without the assertion that the core still waits for it.
    fn release(&mut self, event: BackendEvent) {
        let _ = self.rig.inject_status(event);
        self.rig.pump_ingress();
    }

    fn connected(&mut self, data: &Value) {
        self.rig.inject(BackendEvent::Connected {
            conn: self.links[&text(data, "request_id")],
            capacity: LinkCapacity::AttMtu(517),
            platform_hint: data["platform_hint"].as_str().map(str::to_string),
        });
    }

    /// A lost link says nothing but its handle; an asked one is only released.
    fn disconnected(&mut self, data: &Value) {
        let conn = self.link(data);
        if data["request_id"].is_null() {
            self.release(BackendEvent::LinkLost { conn });
        }
        self.released(conn);
    }

    fn released(&mut self, conn: Token) {
        if !self.held {
            self.release(BackendEvent::LinkReleased { conn });
        }
    }

    /// `busy`, `unsupported_target`, `internal` and `negotiation` are the core's own answers.
    fn error(&mut self, data: &Value) {
        match data["code"].as_str() {
            Some("connect_failed") => self.connect_failed(data),
            Some("scan_failed") => self.scan_failed(data),
            _ => {}
        }
    }

    fn connect_failed(&mut self, data: &Value) {
        let conn = self.links[&text(data, "request_id")];
        let stage = text(data, "stage").leak();
        let retryable = data["recoverability"] == "retryable";
        self.rig.inject(BackendEvent::ConnectFailed {
            conn,
            failure: failure(stage, retryable),
        });
        self.released(conn);
    }

    /// With a request, the search failed to start; without one, a running search ended.
    fn scan_failed(&mut self, data: &Value) {
        let failure = failure(text(data, "stage").leak(), true);
        let started = data["request_id"].as_str();
        let scan = match started {
            Some(request) => self.scans[request],
            None => self.scan(data),
        };
        self.release(match started {
            Some(_) => BackendEvent::ScanFailed { scan, failure },
            None => BackendEvent::ScanEnded {
                scan,
                failure: Some(failure),
            },
        });
        self.release(BackendEvent::ScanReleased { scan });
    }

    fn scan_state(&mut self, data: &Value) {
        if data["status"] == "started" {
            let scan = self.scans[&text(data, "request_id")];
            self.rig.inject(BackendEvent::ScanStarted { scan });
            return;
        }
        let scan = self.scan(data);
        if data["request_id"].is_null() {
            // It ended by itself; after an error it is already gone.
            self.release(BackendEvent::ScanEnded {
                scan,
                failure: None,
            });
        }
        self.release(BackendEvent::ScanReleased { scan });
    }

    fn found(&mut self, data: &Value) {
        let platform_hint = data["platform_hint"]
            .as_str()
            .or(data["device_handle"].as_str())
            .expect("a device");
        self.rig.inject(BackendEvent::Advertisement {
            scan: self.scan(data),
            device: Discovered {
                platform_hint: platform_hint.to_string(),
                label: "phone".into(),
                advertisement: None,
            },
        });
    }

    fn written(&mut self) {
        let (conn, send, _) = self.rig.last_write();
        self.rig.inject(BackendEvent::WriteDone { conn, send });
    }

    fn notified(&mut self, data: &Value) {
        self.transaction = self.transaction.wrapping_add(1);
        let size = data["record_base64"]["size"].as_u64().expect("a size");
        let record = vec![0; size as usize];
        self.rig
            .inbound(self.link(data), &record, 517, self.transaction);
    }

    /// Takes what the core wrote, and learns which handle stands for which recorded name.
    fn collect(&mut self, at: i64, row: &Value) {
        for event in self.rig.events() {
            self.got.push(seen(at, &event));
            if row["dir"] == "in" {
                self.learn(&row["data"], &event);
            }
        }
    }

    fn learn(&mut self, recorded: &Value, written: &Value) {
        for field in HANDLES {
            let (Some(name), Some(handle)) = (recorded[field].as_str(), written[field].as_str())
            else {
                continue;
            };
            self.handles.insert(name.into(), handle.into());
        }
        let request = text(recorded, "request_id");
        if let (Some("connected"), Some(name)) = (
            recorded["type"].as_str(),
            recorded["connection_handle"].as_str(),
        ) {
            self.links.insert(name.into(), self.links[&request]);
        }
        if let (Some("started"), Some(name)) = (
            recorded["status"].as_str(),
            recorded["scan_handle"].as_str(),
        ) {
            self.scans.insert(name.into(), self.scans[&request]);
        }
    }
}

fn zeros(size: usize) -> String {
    let full = "AAAA".repeat(size / 3);
    match size % 3 {
        0 => full,
        1 => full + "AA==",
        _ => full + "AAA=",
    }
}

/// Replays one port of a record and returns the host as the record left it.
fn replay_port(record: &Record, port: u64) -> Host {
    let mut host = Host::new(record.unreadable());
    let mut last = None;
    for (position, row) in record.rows.iter().enumerate() {
        if row["port"] != port {
            continue;
        }
        host.held = record.still_held_after(position);
        let at = row["at"].as_i64().expect("a time");
        let passed = at - last.unwrap_or(at);
        if passed > 0 {
            host.rig.advance(Duration::from_millis(passed as u64));
        }
        last = Some(at.max(last.unwrap_or(at)));
        host.row(at, row);
    }
    host
}

/// Every port of the record gets the events that the recorded host wrote.
fn assert_as_recorded(name: String) {
    let record = Record::read(&name);
    for port in 1..=record.ports() {
        let host = replay_port(&record, port);
        if let Some(found) = difference(&host.want, &host.got) {
            panic!("{}, port {port}: {found}", record.name);
        }
    }
}

macro_rules! as_recorded {
    ($($test:ident => $folder:expr, $run:literal;)+) => {$(
        #[test]
        fn $test() {
            assert_as_recorded(format!("{}/{}", $folder, $run));
        }
    )+};
}

as_recorded! {
    ambiguous_address_answers_busy_as_recorded => GATE_C, "windows/ambiguous-address";
    service_held_refuses_the_held_phone_as_recorded => FOLLOW_UP, "273add6/windows/service-held";
    unusable_address_is_refused_as_recorded_on_windows => FOLLOW_UP, "273add6/windows/f4/unusable";
    unusable_address_is_refused_as_recorded_on_macos => FOLLOW_UP, "34c2a40/macos/f4/unusable";
    stopped_app_loses_its_link_as_recorded => FOLLOW_UP, "273add6/windows/f4/stop-app";
    radio_off_with_links_answers_as_recorded_on_windows => FOLLOW_UP, "34c2a40/windows/radio-off-links";
    radio_off_with_links_answers_as_recorded_on_macos => FOLLOW_UP, "34c2a40/macos/radio-off-links";
    radio_off_for_160_s_answers_as_recorded => FOLLOW_UP, "34c2a40/macos/radio-off-links-160s";
    radio_off_during_a_search_answers_as_recorded_on_windows => FOLLOW_UP, "34c2a40/windows/radio-off-search";
    radio_off_during_a_search_answers_as_recorded_on_macos => FOLLOW_UP, "34c2a40/macos/radio-off-search";
    shutdown_with_an_open_connect_answers_as_recorded => FOLLOW_UP, "273add6/windows/close/shutdown-1";
    closed_port_answers_as_recorded => FOLLOW_UP, "273add6/windows/close/closeport-2";
    killed_host_with_an_open_connect_answers_as_recorded => FOLLOW_UP, "34c2a40/windows/f4/kill-open";
    killed_host_with_a_scheduled_connect_answers_as_recorded => FOLLOW_UP, "34c2a40/windows/f4/kill-scheduled";
}

#[test]
fn the_comparison_takes_answers_of_one_moment_in_either_order() {
    let seen = |at, request: &str, what: &str| Seen {
        at,
        request: request.into(),
        what: what.into(),
    };
    let recorded = [seen(100, "c1", "a"), seen(105, "c2", "b")];
    let swapped = [seen(100, "c2", "b"), seen(100, "c1", "a")];
    assert_eq!(difference(&recorded, &swapped), None);
    let far = [seen(100, "c1", "a"), seen(200, "c2", "b")];
    assert!(difference(&far, &swapped).is_some());
    let other = [seen(100, "c1", "a"), seen(105, "c2", "other")];
    assert!(difference(&recorded, &other).is_some());
    assert!(difference(&recorded, &swapped[..1]).is_some());
}

/// Every link and scan that is open or opening when the input ends is given back to the backend.
fn assert_end_of_input_releases(name: String, rows: usize, open: usize) {
    let record = Record::read(&name);
    let mut host = Host::new(record.unreadable());
    for row in record.rows.iter().take(rows) {
        let at = row["at"].as_i64().expect("a time");
        host.row(at, row);
    }
    let links: std::collections::HashSet<Token> = host.links.values().copied().collect();
    assert_eq!(links.len(), open, "links of the record so far");
    host.rig.input(Input::StdinEof);
    let calls = host.rig.calls();
    let all = calls.contains(&Call::Shutdown);
    for conn in links {
        assert!(all || calls.contains(&Call::Disconnect(conn)), "{conn:?}");
    }
    for scan in host.scans.values() {
        assert!(all || calls.contains(&Call::StopScan(*scan)), "{scan:?}");
    }
}

#[test]
fn end_of_input_releases_both_links() {
    let name = format!("{FOLLOW_UP}/34c2a40/windows/f4/kill-open");
    assert_end_of_input_releases(name, 28, 2);
}

#[test]
fn end_of_input_releases_an_open_connect() {
    let name = format!("{FOLLOW_UP}/34c2a40/windows/f4/kill-open");
    assert_end_of_input_releases(name, 9, 2);
}
