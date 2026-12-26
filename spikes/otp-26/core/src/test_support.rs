use std::sync::{Mutex, MutexGuard, PoisonError};

/// The allocator counters and the core's eight handles belong to the process.
pub fn serial() -> MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}
