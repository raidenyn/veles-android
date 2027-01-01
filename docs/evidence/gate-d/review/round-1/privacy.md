# Gate D review: Android and Chrome privacy surfaces

**Release verdict: not accepted.** At `63d39d6b745d1ab6942964d140e4b497d272be00`, the Chrome release workflow packages development trust tools even though its production guard passes. The review also found failures in OTP retention, clipboard admission, and Android notification handling.

I confirmed the checkout was clean before and after the review. In a temporary copy, I built the unsigned Android release APK, ran the release permission and debug-hook guards, and ran **170 Android JVM tests**. I built the extension with locally generated WASM, inspected the release-workflow ZIP and the separate production guard bundle, and ran **449 existing extension tests** and one focused clipboard-admission check. No device or remote service was used. The signing decisions, placeholder installer ID, and issues #267 and #268 are excluded.

## Findings

### D-01 — High: The release workflow packages the development trust tools

[Release caller:265](.github/workflows/publish-release.yml:265) · [Extension build:55](.github/workflows/build-web-extension.yml:55) · [Channel selection:22](web-extension/vite.config.ts:22) · [Debug trust repository:143](web-extension/src/debug/probe.ts:143)

A normal release supplies a version but no production config. Vite therefore selects development, the guard tests a different output directory, and the packager ZIPs the development build. **Run:** all ten bundle checks passed while the ZIP contained `probe` and `pairing-panel`. The probe exposes `velesDebug` in the connector context and can use an accept-all verifier to insert active trust into the same durable store used by normal sessions. This is a release integrity failure; the review did not find a route from an ordinary website to that API. **Fix/test:** require a validated production config in the release job and inspect the exact ZIP the publisher consumes. Assert that a missing config fails the release and that the resulting ZIP contains neither debug chunk nor entry point.

### D-02 — Medium: The Android Test screen writes pasted bank messages to disk

[Test screen prompt:101](android/app/src/main/res/values/strings.xml:101) · [Edit handler:42](android/app/src/main/java/me/nagaev/veles/testing/viewmodel/TestViewModel.kt:42) · [Preferences:12](android/app/src/main/java/me/nagaev/veles/common/TestInputPreferences.kt:12)

The release UI invites the user to paste a bank message. Each edit saves the entire text in plaintext app preferences, even if the user never presses Send. The next process reloads it; there is no expiry. Backup exclusions keep the file out of the configured backup and transfer paths but do not address on-device retention. **Evidence:** verified the path by reading and confirmed the preference keys in the release DEX. **Fix/test:** keep user-entered test text in memory and delete the old preference on upgrade. Paste a synthetic bank message, recreate the process, and verify it is absent from both disk and the reopened screen.

### D-03 — Medium: An unrelated Android app can supply a “bank” code

[Notification ingress:131](android/app/src/main/java/me/nagaev/veles/otp/NotificationListener.kt:131) · [Text-only matching:14](android/app/src/main/java/me/nagaev/veles/otp/handlers/RegexMessageHandler.kt:14) · [Delivery fan-out:16](android/app/src/main/java/me/nagaev/veles/delivery/DeliveringOtpMessageHandler.kt:16)

A local app with permission to post notifications can post text matching a stock bank template. Veles receives the Android-supplied source package but does not use it to authorize the match. The fabricated code appears in a Veles notification and, when sharing and policy allow, on the paired desktop. It can replace the clipboard with auto-copy enabled or crowd genuine events out of the five-event history. **Evidence:** source review from ingress through the shipped templates and delivery wiring; no device demonstration. **Fix/test:** bind enabled templates to user-approved notification sources, including the chosen SMS app where applicable. Post identical synthetic messages from an approved source and an unrelated package; only the approved one should enter local OTP handling or desktop history.

### D-04 — Medium: The replacement notification drops the source’s lock-screen privacy

[Source handling:140](android/app/src/main/java/me/nagaev/veles/otp/NotificationListener.kt:140) · [Replacement notification:49](android/app/src/main/java/me/nagaev/veles/otp/handlers/OtpNotificationBuilder.kt:49) · [Copy receiver repost:42](android/app/src/main/java/me/nagaev/veles/otp/CopyDataReceiver.kt:42)

When a matched bank notification is marked `VISIBILITY_SECRET`, Veles does not carry that setting forward. Its replacement and post-copy notification include the code in the body and action label and use default visibility. On a phone configured to show notification content on the lock screen, this can reveal a code that the source notification hid. The desktop **Unlocked only** setting does not govern this local notification. **Evidence:** source review; lock-screen rendering was not tested. **Fix/test:** make OTP notifications secret, including the repost after copy. Verify the built notification’s visibility and check a locked phone configured to show ordinary notification content.

### D-05 — Medium: Queued Chrome automatic copies outlive their event

[Automatic-copy request:3038](web-extension/src/connector.ts:3038) · [Worker admission:74](web-extension/src/background/services.ts:74) · [Clipboard queue:14](web-extension/src/background/clipboard.ts:14)

If a copy waits for the helper while its event expires or its phone is removed, the request still contains the code. Execution admission checks the connector document and the auto-copy setting, but has no event ID, peer identity, or deadline to check. The stale operation can overwrite the OS clipboard after the UI has dropped the event. **Run:** a focused worker test removed the synthetic event before the helper’s commit; the worker still admitted the write. Actual OS clipboard behavior was not exercised. **Fix/test:** bind each queued request to the event, its deadline and its delivery generation, and check them at commit. Pause helper creation, expire the event or revoke its phone, and assert no clipboard write occurs.

### D-06 — Medium: Connector teardown leaves OTPs in session storage

[Connector teardown:3345](web-extension/src/connector.ts:3345) · [History restore:1033](web-extension/src/connector.ts:1033) · [Store/notify ordering:80](web-extension/src/delivery/history-mirror.ts:80) · [Expiry scheduling:135](web-extension/src/background/history-badge.ts:135)

Closing the connector stops history mirroring before it disconnects the Native Messaging port. The worker drops the badge but keeps the stored OTPs. Reopening can show a previous code before a fresh authenticated pull, including when the host now fails to start. There is also a cleanup gap: if the tab ends after the first storage write but before notifying the worker, the worker need not have armed an expiry alarm. This conflicts with the [RFC’s port-closure rule:1080](docs/rfcs/2026-08-21-otp-external-devices.md:1080). **Run:** existing tests confirmed that stopping the mirror and ending badge ownership preserve stored codes. Restore and the missed-alarm ordering were verified by reading. **Fix/test:** make the worker clear the ended owner’s history under the storage lock and reject stale-generation writes. Test close, freeze and discard with a storage write in flight; reopening with the host unavailable must show no old codes.

### D-07 — Low: The production-channel bundle still has a raw-message-triggered clipboard test

[Connector HTML:407](web-extension/connector.html:407) · [Unconditional wiring:3338](web-extension/src/connector.ts:3338) · [Trigger:46](web-extension/src/connector/synthetic-copy.ts:46)

After the user arms the diagnostic control, the next raw record can overwrite the clipboard with a fixed test value, even with auto-copy disabled. The test does not copy record contents. **Run:** the production guard bundle contained both buttons and their handler. The worker unit suite confirmed the diagnostic copy route works with auto-copy off. **Fix/test:** move the controls and the corresponding worker route to development-only code. Assert their absence in the actual release ZIP.

### D-08 — Low: The extension requests all-HTTPS site access for an empty script

[Manifest:117](web-extension/src/manifest.ts:117) · [Content script:1](web-extension/src/content.ts:1)

The package registers an injected script on every HTTPS site without a feature that uses it. The shipped script reads nothing; the failure is requiring site access for a local-only extension. **Run:** inspected the ZIP and confirmed `content.js` consisted of a newline. **Fix/test:** remove the registration and entry point. Assert the packaged manifest requests no site access and the connector and clipboard tests still pass.

### D-09 — Low: Unused Android widget dependencies add permissions and components

[Glance dependencies:437](android/app/build.gradle.kts:437) · [Permission guard allowlist:269](android/app/build.gradle.kts:269)

The release includes Glance and transitive WorkManager even though the application implements no widget and schedules no WorkManager jobs. The merged manifest requests `ACCESS_NETWORK_STATE`, `RECEIVE_BOOT_COMPLETED`, and `WAKE_LOCK`, and adds library components and startup initialization for those unused features. **Run:** the manifest merger report identified the contributors; the guard passed with all three permissions. `ACCESS_NETWORK_STATE` does not grant Internet access. **Fix/test:** remove the unused dependencies, update the allowlist, and rebuild. Verify the permissions and library components disappear while sharing and notification tests still pass.

## Chrome Web Store disclosure facts

| Item | What the disclosure must say, based on this candidate |
|---|---|
| `storage` | Stores recent codes in browser-session memory; keeps pairing metadata and the auto-copy setting in local, non-sync extension storage. The worker also holds browser-session tab/document IDs and lifecycle state for connector ownership and invalidation. [History:3025](web-extension/src/connector.ts:3025) · [Trust:11](web-extension/src/trust/storage.ts:11) · [Lifecycle:54](web-extension/src/background/lifecycle.ts:54) |
| `nativeMessaging` | Opens the separately installed, per-user Veles Native Bridge from the connector tab. The local host handles OS BLE discovery and transport, including discovery results and platform hints, and carries protected record bytes. The connector handles plaintext OTPs and holds pairing trust. [Host name:18](web-extension/src/connector/protocol.ts:18) · [Launch:3273](web-extension/src/connector.ts:3273) · [Host contract:1746](protocol/docs/veles-v1.md:1746) |
| `offscreen` | Opens a clipboard-only helper so an opt-in background copy can work without focusing the connector. The helper gets the immediate code and operation ID, clears its temporary field, and owns no history or pairing store. [Worker:39](web-extension/src/background/services.ts:39) · [Helper:60](web-extension/src/background/clipboard.ts:60) |
| `clipboardWrite` | Writes the selected code on manual copy, or a delivered code on automatic copy, which defaults off. It does not read the clipboard. A copied code is subject to OS clipboard history and sync settings; the extension does not expire the OS copy. This candidate also has the fixed-value diagnostic copy described in D-07. [Manual copy:1100](web-extension/src/connector.ts:1100) · [Default:11](web-extension/src/delivery/copy-setting.ts:11) · [Clipboard helper:60](web-extension/src/background/clipboard.ts:60) |
| `alarms` | Wakes the service worker to sweep session history and refresh the toolbar count when codes expire. [Alarm creation:18](web-extension/src/background/services.ts:18) · [Sweep:135](web-extension/src/background/history-badge.ts:135) |
| HTTPS site access | This candidate registers an empty script on all HTTPS pages. There is no site feature, page-content collection, or justification for that access. Remove it before submission. [Manifest:111](web-extension/src/manifest.ts:111) · [Script:1](web-extension/src/content.ts:1) |
| Data and retention | Receives the OTP, merchant, amount and currency, receipt time, remaining lifetime, phone installation ID and event ID from paired phones. History is capped at five across all phones, with a ten-minute maximum **intended** lifetime in browser-session memory; this candidate can keep entries past connector closure or expiry as described in D-06. The installation ID and non-extractable private key persist locally in IndexedDB; the separate local trust store holds peer IDs, labels, public keys, fingerprints, pairing state, timestamps and the last successful platform hint. [Event fields:14](web-extension/src/delivery/records.ts:14) · [History bounds:125](web-extension/src/delivery/history-store.ts:125) · [Identity:85](web-extension/src/trust/identity.ts:85) · [Peer metadata:1](web-extension/src/trust/model.ts:1) |
| Network and diagnostics | Veles has no account, cloud relay, product-data upload, third-party sync, telemetry, analytics or remote crash reporting. Pairing WASM is bundled with the extension. Local diagnostics record status, timing, transient handles and byte counts; the optional bridge-download link opens GitHub without attaching OTP data. [Privacy contract:280](docs/rfcs/2026-08-21-otp-external-devices.md:280) · [WASM loader:42](web-extension/src/pairing/core.ts:42) · [Diagnostics:12](web-extension/src/connector/diagnostics.ts:12) · [Download link:295](web-extension/connector.html:295) |

## Surface disposition

| Surface | What I read or ran | Verdict | What I could not check |
|---|---|---|---|
| Android manifest, permissions, exported components and services | Inspected merged release manifest and APK; permission guard passed. No `INTERNET` permission. Launcher opens UI; sharing and copy entry points are private; merged exported library components are permission-gated. | accepted after fixes | OEM-specific service restoration and permission revocation |
| Android companion association and notification access | Read role request, notification service binding and handler dispatch. Association is separate from desktop trust. | accepted after fixes | Android 15/OEM redaction and role behavior on hardware |
| Android lock-state delivery and memory-only buffer | Read phone-state source, coordinator, pull and push paths. Ran JVM policy, buffer, locked-phone and service tests. | accepted | Physical lock transitions, BLE interference and timing |
| Android backup, emitted notifications, clipboard, logs and release debug controls | Read backup rules, Keystore/no-backup trust storage, notification and clipboard code, build gates; inspected release DEX and ran clipboard/log tests. Background clipboard clearing is best effort and can fail when Android withholds the current clip. The release APK contained no tested raw-log UI or debug transport markers. | accepted after fixes | Device transfer, lock-screen and platform clipboard behavior |
| Chrome manifest, permissions, content script, CSP and WASM | Inspected both bundles. Reviewed local-only code loading and found no application-data network sink in the reviewed runtime source. The script CSP is not a general network-denial policy for hostile packaged code. | accepted after fixes | Live Chrome isolation, browser traffic and hostile build input |
| Chrome page/worker/offscreen messaging and clipboard | Read sender, document and generation checks, helper commit and cleanup. Ran lifecycle, ownership, background, offscreen and clipboard tests. | accepted after fixes | OS clipboard and sync behavior on Windows and macOS |
| Chrome trust storage, history and diagnostics | Reviewed origin-local identity storage, trusted-context access, session history, alarms and diagnostics. Ran trust, history, badge and revocation tests. | accepted after fixes | Physical freeze/discard, sleep and host crash timing |
| Chrome release debug/test modules and disclosure | Compared packaged release-workflow ZIP with the production guard bundle; traced the publisher’s artifact selection. | not accepted | Official uploaded artifact and Web Store review |

Verdict: 0 critical, 1 high, 5 medium, 3 low
