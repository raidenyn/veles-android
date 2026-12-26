//! One machine-readable line per event.

use std::io::Write;

use serde_json::{json, Value};

use crate::Outcome;

pub fn emit(event: Value) {
    println!("@@otp26 {event}");
    let _ = std::io::stdout().flush();
}

pub fn emit_done(outcome: &Outcome) {
    emit(json!({"event": "done", "passed": outcome.passed, "failed": outcome.failed}));
}
