# Gate D round 8 — native host and connector port

Reviewed `c5e49ed8659b699512616cd1d8d5ea72906320cd` against `23f520e55579203b5c90bae92cac68efbef02ca6`.

The host process tests serialize child creation (including the nested Cargo invocation) to avoid pipe inheritance on macOS. On Unix the broken-stdout fixture now shuts down the socket's write direction before spawning, and tests the case where a reader remains open; Windows retains the pipe fixture. Host production code and Native Messaging port code did not change. The browser fixture now supplies the extension worker's additional automatic-copy lifetime field; that message stays inside the extension. The shared host/installer no-network policy is assessed in `round8-installer.md`.

No new host runtime or harness findings. The two broken-stdout tests passed using the existing Linux test binary; it was not rebuilt.

Limits: No macOS or Windows process-test runs, live Chrome launch, BLE, or unchanged host production paths were reassessed. The complete Rust suite was not rerun.

Verdict: 0 critical, 0 high, 0 medium, 0 low
