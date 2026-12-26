//! Runs the committed SPAKE2 vectors on a target and measures a client login.

mod api;
mod emit;
mod measure;
mod vectors;

use serde_json::{json, Value};

#[cfg(test)]
mod test_support;

pub use emit::{emit, emit_done};
pub use measure::CountingAllocator;

#[cfg(test)]
#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

/// What a front end knows about the target it runs on.
pub struct Platform {
    pub target: &'static str,
    pub idf: String,
    /// The measured thread's peak stack use, called from that thread.
    pub stack_peak: fn() -> Option<u32>,
    pub free_heap_min: fn() -> Option<u32>,
}

pub struct Outcome {
    pub passed: u32,
    pub failed: u32,
}

const SAMPLES: usize = 5;
/// Stack of the thread that runs the timed logins.
pub const MEASURE_STACK: usize = 32 * 1024;
const OPERATIONS: [&str; 4] = ["start", "exchange", "confirm", "finish"];

fn run_vectors(fixtures: &Value) -> Outcome {
    let mut outcome = Outcome {
        passed: 0,
        failed: 0,
    };
    for (id, result) in vectors::run_all(fixtures) {
        let word = match result {
            Ok(()) => {
                outcome.passed += 1;
                "pass"
            }
            Err(reason) => {
                outcome.failed += 1;
                println!("vector {id}: {reason}");
                "fail"
            }
        };
        emit(json!({"event": "vector", "id": id, "result": word}));
    }
    outcome
}

type Measured = (Vec<measure::Sample>, Option<u32>);

/// The samples and the stack peak, taken in a thread that does nothing else.
fn measured(fixtures: &Value, stack_peak: fn() -> Option<u32>) -> Result<Measured, String> {
    let setup = measure::Setup::from_fixtures(fixtures)?;
    let thread = std::thread::Builder::new()
        .stack_size(MEASURE_STACK)
        .spawn(move || {
            let samples: Result<Vec<_>, _> = (0..SAMPLES).map(|_| measure::login(&setup)).collect();
            samples.map(|samples| (samples, stack_peak()))
        })
        .map_err(|error| error.to_string())?;
    thread.join().map_err(|_| "the thread panicked")?
}

fn emit_samples(samples: &[measure::Sample]) {
    for (number, sample) in samples.iter().enumerate() {
        let login: u64 = sample.ns.iter().sum();
        let timings = OPERATIONS.iter().zip(sample.ns).chain([(&"login", login)]);
        for (op, ns) in timings {
            emit(json!({"event": "timing", "op": op, "sample": number, "ns": ns}));
        }
    }
}

fn report_measurements(platform: &Platform, fixtures: &Value) {
    let (samples, stack_peak) = match measured(fixtures, platform.stack_peak) {
        Ok(measured) => measured,
        Err(reason) => return println!("measurement failed: {reason}"),
    };
    emit_samples(&samples);
    let peak = |of: fn(&measure::Sample) -> usize| samples.iter().map(of).max().unwrap_or(0);
    emit(json!({
        "event": "memory",
        "peak_heap": peak(|s| s.peak_heap),
        "peak_heap_absolute": peak(|s| s.peak_heap_absolute),
        "stack_peak": stack_peak,
        "free_heap_min": (platform.free_heap_min)(),
    }));
}

/// Prints `boot`, one `vector` line per fixture, the timing samples and `memory`, but not `done`.
pub fn run(platform: &Platform) -> Outcome {
    emit(json!({"event": "boot", "target": platform.target, "idf": platform.idf}));
    let fixtures = vectors::fixtures();
    let outcome = run_vectors(&fixtures);
    report_measurements(platform, &fixtures);
    outcome
}
