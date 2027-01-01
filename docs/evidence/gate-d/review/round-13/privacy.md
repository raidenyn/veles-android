# Gate D round 13 — privacy

Reviewed `0c50792c7484ec506f59406f66f15f82027c9641` against `57a71163` for the `.github/` and `verify/` changes, using Gate D decisions D5 and D12 and the round 12 privacy report.

## Findings

None.

- `.github/workflows/build-web-extension.yml:27–34` checks out the same commit both callers already request: the PR head for labeled builds and the event SHA for master pushes and release dispatches. A mismatch stops the job before dependency setup, build, or upload. The guard itself emits no output; GitHub Actions may display `REQUESTED_SHA` in the step metadata, repeating the commit identifier already used by checkout.
- `.github/workflows/build-web-extension.yml:63–75` still runs `package:release` and uploads only the resulting ZIP, its checksum sidecar, and `SHA256SUMS`. `web-extension/scripts/package-release.mjs:10–23` still builds in production mode, checks the bundle for development-only code and network access, and compares the ZIP with the checked directory file by file and byte by byte. The diff adds no runtime logging, network destination, or upload path.
- `verify/verify-sboms.mjs:22–29` changes only how expected npm package URLs are escaped during validation. The old and new code produced identical results for all 209 extension and 8 protocol lockfile entries. The change does not write or upload SBOM data.

## Verification and limits

The focused workflow contract test and diff whitespace check passed. A local shell check confirmed that the SHA guard accepts a match and silently rejects mismatched and empty values.

I did not run hosted GitHub Actions, rebuild or inspect a release ZIP, inspect published or store artifacts, or exercise browser or device runtime behavior. Changes outside the requested diff were out of scope.

Verdict: 0 critical, 0 high, 0 medium, 0 low
