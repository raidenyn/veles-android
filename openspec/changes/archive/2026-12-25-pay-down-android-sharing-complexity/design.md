## Context

The decisions, their evidence and the constraints are in `brainstorm.md`. `SharingGattServer` receives Bluetooth
callbacks on a binder thread and does its work on the main looper; `stateLock` guards the generations, the send
queue and the flights. `SessionHost` runs one worker per connection and handles each step under that connection's
mutex. `GattTransport` is synchronized on itself.

## Goals / Non-Goals

**Goals:**

- The six functions and every function split from them score 15 or less.
- The same observable behaviour, debug evidence included.

**Non-Goals:**

- Other entries of the baseline, the sharing device tests included (#221).
- New classes, new files, or a different lock boundary.

## Decisions

The approach and the alternative are in `brainstorm.md`. These rules keep the behaviour equal:

- **Thread.** What ran in the binder callback stays there: the debug receipt, the oversize check and the capture of the arrival generation. What ran on the main looper stays inside `post` or `postValue`.
- **Lock.** `resolveNotificationLocked` and `resolveFlightLocked` run with `stateLock` held and touch no platform object. `pump`, `disconnect`, the listener and `finishCloseIfDrained` run after the lock is released.
- **Order in a received fragment.** Transport, evidence, disconnect, then the record. The transport's buffer is erased before the listener is called.
- **Admission.** `receiveFragment` and `delegateRecord` return true only after `listener.onRecord` returned; in every other case, an exception included, `process` releases the slot.
- **Order of a CCCD write.** The subscription is applied before the response is sent.
- **Frame checks.** In `GattTransport.openPartial` the conflict check comes before the length check, and that before the allocation check.
- **Session steps.** `tickQueued` is cleared before the mutex is taken. An inbound record is erased also when the generation has ended.

## Risks / Trade-offs

- [A branch without a test changes] → four tests are written and pass before the split; the diff is compared with the rules above in review; the flow runs on a phone.
- [Debug evidence reaches a release build] → every call keeps its `BuildConfig.DEBUG` guard, and `:app:releaseHookGuard` runs.
- [`master` changes the same functions first] → the patches do not apply; make the same split by hand by the interfaces in `plan.md`.

## Migration Plan

None. A revert of the commits is the rollback.

## Open Questions

None.
