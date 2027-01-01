# Gate D round 8 — privacy

Reviewed `c5e49ed8659b699512616cd1d8d5ea72906320cd` against `6e55135e511fda2cb30b97198f2f61675a74acff`.

The automatic-copy comment now states the previously reviewed rollback allowance from the page's lifetime sample to worker receipt; the handoff and admission code are unchanged from this base. The D.store-texts check now covers the permission, data, and remote-code sections, tests selected persisted fields, and inspects the built release folder. The Android ABI and shared no-network check are covered in `round8-installer.md`.

## New findings

- **Medium — The release check does not tie the OTP history key to session storage.** `web-extension/test/store-texts.ts:49–76,82–88,110–124` accepts both Chrome storage areas used by the extension and recognises the history key wherever it appears. `web-extension/test/store-texts.test.ts:154–175` checks the serializer separately, without the real storage wiring. A routine refactor that moves the history area in the connector and worker to `storage.local` would still leave both API names in the bundle (lifecycle uses session storage), while the same approved key and shape could survive browser closure. The release checks therefore cannot verify the store statement's storage-area and browser-close promises. Exercise a production-wired history write and assert where the key is and is not present.
- **Low — The stored-field assertion checks only the nested event.** `web-extension/test/store-texts.test.ts:169–174` ignores properties on the saved snapshot and entry, which `web-extension/src/delivery/history-store.ts:45–57` constructs separately. If a future serializer adds diagnostic sender data beside the event and the parser is updated to accept it, the stored-field check can still pass with the data table unchanged. Assert the snapshot and entry keys as well, distinguishing existing bookkeeping from OTP data.

Verification: 172 tests passed across seven focused extension suites, including store-texts and automatic-copy tests. The bundle tests used the existing local release build. I did not rebuild or inspect a signed package or store listing, or exercise real Chrome scheduling, Android, the system clipboard, or Bluetooth.

Verdict: 0 critical, 0 high, 1 medium, 1 low
