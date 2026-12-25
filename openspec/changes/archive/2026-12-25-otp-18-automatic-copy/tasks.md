Every task that adds a test file also adds it to the `test` script of `web-extension/package.json`, which lists its files one by one, and ends with `npm test`, `npm run typecheck` and `npm run lint` passing.

## 1. Copy path

- [x] 1.1 Add the stored setting and let the worker, the coordinator and the hidden page copy every valid code, with a separate message for automatic copies that is refused while the setting is off (design D1, D4); tests prove the accepted and refused codes and settings, a setting turned off between request and admission, and that the diagnostic copy ignores the setting (evidence: npm test, typecheck, lint, build, test:bundle at 5801536)
- [x] 1.2 Let `PullClient` report the code to copy (design D2); tests prove newest and tie, repeated pull, first pull, expired, blocked, empty and cleared answers, new, repeated and known pushes, and that the acknowledgement does not depend on it (evidence: npm test, typecheck, lint at 9da77f5)

## 2. Page

- [x] 2.1 Add `AutomaticCopy` (design D3); tests with an injected clock prove the default, load, save order, failed saves, turning off during a copy, late and missing answers, and the result after a manual copy (evidence: npm test, typecheck, lint at 7790596)
- [x] 2.2 Connect it in the app and the production bootstrap; app tests prove copies for pull and push of two phones, no copy when off, and that a failure keeps sessions, history and acknowledgements (evidence: npm test, typecheck, lint; complexity at f85e6e7)
- [x] 2.3 Add the section, the tab title and the announcements (design D5); component tests prove texts, button states, that no text holds a code, one announcement per result that leaves the one of the new code in place, and that a second tab hides the section (evidence: npm test, typecheck, lint, format, build, test:bundle at 8d03e35; the second-tab case is proved by the history browser proof at d855976)

## 3. Packaged extension in Chromium

- [x] 3.1 Extend `scripts/test-history-browser.mjs` (runs in CI) with the setting and the real worker path, and `scripts/test-connector-browser.mjs` with automatic copy of a pull and a push from a background tab and a failed copy that ends no connection; both scripts pass, the second at least as far as on the base commit (evidence: test-history-browser passes, test-connector-browser stops where the base commit does; mutated worker fails the off check at 03da4ad)

## 4. Documentation

- [x] 4.1 Describe automatic copy in `docs/otp-07-connector.md` and `docs/otp-08-background-clipboard.md`; the docs checks pass (evidence: check_offline, check_agent_files, check_site, rule-engine check at 9cc0d44)

Not a task here: the page `docs/dev/specs/otp-automatic-copy.mdx` and its entry in `docs.json` are added right after the archive step, on the same branch, because the site check rejects a page whose main spec does not exist yet. `plan.md` has the content.

## 5. Verification

- [x] 5.1 Run all checks of the `web-extension` and `docs` nodes and the verify gate; all pass (evidence: npm format, lint, typecheck, test, build, test:bundle, test:browser, package; openspec validate --all; verify-gate turn-end at 9cc0d44)
- [x] 5.2 Run the device scenarios of `plan.md` in Chrome on Windows with two real phones, including the timed background run, the refused clipboard and the storage scan; record the results for the pull request (evidence: Windows 11, Chrome 159, OnePlus 6T and NE2215, all 12 scenarios and the scan passed at 2653c66)
- [x] 5.3 Run the short device scenario of `plan.md` in Chrome on macOS with a real phone, including the timed background run; record the results for the pull request (evidence: macOS 26.5.2, Chrome 159, NE2215, short scenario with timed run, refused clipboard and scan passed; screen was locked, so the background tab was inactive but reported visible at 2653c66)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
