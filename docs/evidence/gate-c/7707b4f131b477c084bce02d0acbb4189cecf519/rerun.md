# Gate C rerun: no expired code after a restart on Windows

Commit `7707b4f131b477c084bce02d0acbb4189cecf519`, 2026-12-27, because the first run of
`W.no-expired-code-after-restart` left no record. Windows 11 Pro 26300.10251, Chrome for Testing 159 with a new test
profile, the NE2215 with the second build of the debug app. `rerun/windows-no-expired-code.txt` holds the step lines, without two
error messages of a process-list command and two empty lines of the raw output.

- The phone and the test browser were paired again. A code was posted and seen on the page at 15:38:49 UTC.
- At 15:51:27, 12.6 minutes later, the browser was ended, which also ended the bridge (no host process left), and
  started again. A new bridge process started at 15:51:44 and the page connected to the phone.
- At 15:52:10 the page showed no recent code, and neither the code nor its merchant name anywhere: **pass**.

The programs were built again from the frozen commit. The host's hash is
`46e6ca71e425e1cb660ad799bb446aabd258f19972ca8cf7164204cc95a4238c`. The extension's sorted file hashes give
`d917a1de69020f3fd5dce36acd28b8b0f56e25c647d2af1b8a0f53c9e7678c34`, which differs from the value in `manifest.json`
although the source did not change; the cause is not established.
