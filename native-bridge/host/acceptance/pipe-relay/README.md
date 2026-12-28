# Pipe relay

A test tool of the acceptance cases, not part of a product build. Chrome starts it in place of the
bridge for the cases whose last output Chrome hides. It starts the bridge with its own arguments,
copies both directions unchanged and records the bridge's output, its end and its exit code.

Build it on the computer that uses it, with the toolchain that this folder's host pins:

```bash
cd native-bridge/host && rustc --edition 2024 -D warnings -o <folder>/relay acceptance/pipe-relay/relay.rs
```

Put `relay.conf` beside the executable: line 1 the absolute path of the bridge, line 2 an existing
log folder. Each start makes `start-<n>` there with `events.jsonl` and `stdout.bin`; `stdout.bin`
holds protocol bytes and stays private. Exit code: the bridge's, or 70 when it could not be started.

A relay run does not show Chrome's pipes at the bridge itself, or how the bridge behaves when its
output cannot be written. The run without the relay covers the launch.
