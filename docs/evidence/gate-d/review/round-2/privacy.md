# Gate D round 2 — privacy

Reviewed `63d39d6b..ebc45f56`, with `ebc45f5602e8cf626f18e34613cacf34657e6a4a` as the release candidate.

## Earlier findings

| Finding | Verdict | Evidence |
|---|---|---|
| PRIV-01 | fixed | `.github/workflows/build-web-extension.yml:57` invokes `package:release`. `web-extension/scripts/package-release.mjs:10` forces the production build, checks it, packages that same folder, and compares the ZIP with it byte for byte. Fresh `npm run package:release` and the reusable-workflow contract in `verify/test/workflow-contracts.test.mjs` passed. |
| PRIV-02 | fixed | `android/app/src/main/java/me/nagaev/veles/testing/viewmodel/TestViewModel.kt:28` holds edited text in its `StateFlow`; `VelesApplication.kt:21` in the same app package deletes the retired store on startup. `RetiredStoresTest` verified no file contains the edit, a new view model does not restore it, and deletion of the previous preference is idempotent. |
| PRIV-03 | rejection accepted (owner decision) | `docs/gate-d/decisions.md:75` closes this finding. Source-app admission is unchanged and was not re-reviewed; no source-admission test is claimed. |
| PRIV-04 | fixed | `android/app/src/main/java/me/nagaev/veles/otp/NotificationListener.kt:155` passes the source visibility through to `otp/handlers/OtpNotificationBuilder.kt:65`. `RegexMessageHandlerTest`, `OtpNotificationBuilderTest`, `UserNotifierOtpMessageHandlerTest`, and `CopyDataReceiverTest` cover propagation, initial visibility, and preservation after copy. |
| PRIV-05 | not fixed | `web-extension/test/background-services.test.ts` and `web-extension/test/delivery/connector-copy.test.ts` passed: the worker now refuses requests expired or cancelled before admission, and the connector cancels on history removal. A write can still happen after the event expires if approval is in transit. See P2-01. |
| PRIV-06 | rejection not accepted | Keeping **live** codes on connector close is correct (`openspec/specs/otp-chrome-history/spec.md:115`); `web-extension/test/background-history-badge.test.ts` checks that behavior. Round 1 also identified the missed-alarm window, which remains and violates the same spec's 35-second removal requirement. See P2-02. |
| PRIV-07 | fixed | The diagnostic UI and worker route are development-only (`web-extension/src/connector.ts:3412`, `web-extension/src/background/services.ts:153`). The release bundle checks passed and that checked folder matches the newly produced ZIP. The development bundle served as a positive control. |
| PRIV-08 | fixed | `web-extension/src/manifest.ts:133` has no content-script registration and `web-extension/vite.config.ts:40` has no content entry. `manifest-guard.test.ts` and `release-bundle.test.ts` passed; the checked ZIP has neither site access nor the removed script. |
| PRIV-09 | fixed | `android/app/build.gradle.kts:433` removes Glance, and the exact allowlist at line 274 excludes the three retired permissions. Fresh `:app:releasePermissionGuard` passed; the generated release manifest had no `ACCESS_NETWORK_STATE`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, Glance or WorkManager entries. |

## Findings still open

### P2-01 — Medium: An approved automatic copy can execute after expiry (PRIV-05)

`web-extension/src/background/services.ts:174` checks liveness when responding to commit. `web-extension/src/offscreen.ts:23–33` then uses the returned boolean to perform the copy, without checking the deadline in the offscreen context. If Chrome delivers the approval just after the deadline, the helper writes an expired code. Confirmed against the fresh production helper with a fake DOM and a delayed approval: approval at time 99, deadline 100, clipboard call at 101. The worker's post-write check can suppress the result without undoing that write. The worker also receives only the wall-clock deadline (`web-extension/src/delivery/history.ts:117–123`, `web-extension/src/background/automatic-copies.ts:15–22`); it depends on timely connector cancellation if the monotonic deadline comes first.

### P2-02 — Medium: The first history write can miss expiry scheduling (PRIV-06, carried over)

`web-extension/src/delivery/history-mirror.ts:80–93` persists history before notifying the worker; notification is skipped when the mirror has stopped. `web-extension/src/background/history-badge.ts:86–94` drops badge ownership on connector teardown without scheduling a sweep. Starting with no codes and thus no alarm, if the connector closes or is frozen just after the first storage write and before notification, the browser-session record can outlive the required 35-second removal window until a later sweep or browser shutdown. Source-confirmed. The browser check at `web-extension/scripts/test-history-browser.mjs:193–207` waits for a populated badge before closing, so it covers cleanup after the worker has already processed a change, not this ordering.

### P2-03 — Low: The Chrome Web Store text overpromises deletion on connector close

`docs/dev/chrome-web-store.mdx:33` says stored codes are kept until “the connection to the installed program ends.” A user who closes the connector also ends its Native Messaging connection, but that path deliberately retains live history (`web-extension/src/connector.ts:3422–3435`); the cards can reappear on reopening even if the bridge is unavailable. Distinguish a ready bridge connection failing while the page is active from closure/reload of the connector itself. The same data row omits stored event IDs and receipt times (`web-extension/src/delivery/records.ts:14–25`). The store-text test checks permission rows and headings, not data disclosures.

## Verification and limits

- Offline at the pinned commit: 94 focused Android JVM tests, the release permission guard, 185 focused extension tests, 44 bundle tests, the fresh production package and ZIP comparison, and 66 workflow-contract tests passed. The extension builds reused the existing generated WASM.
- No physical device, real Chrome/OS clipboard, or store submission was used. Android lock-screen rendering, OS clipboard persistence/sync, and the artifact actually uploaded by a release were not verified. PRIV-03 was left to the owner decision. Cryptographic correctness, protocol security, and Native Bridge internals were outside this part.

Verdict: 0 critical, 0 high, 2 medium, 1 low
