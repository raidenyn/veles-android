"""Gate C evidence matrix validator (OTP-20), design D11.

`validate(matrix, root)` checks `docs/gate-c/matrix.json` against the required rows of Gate C with
the rules of `evidence_matrix`. It only reads: it never writes a status or the decision.

Stdlib only; Python 3.8 compatible; run from the repository root with
``python3 docs/checks/check_gate_c_matrix.py`` and discovered by
``python3 -m unittest discover -s docs/checks``.
"""
from __future__ import annotations

import os
import sys

import evidence_matrix
from evidence_matrix import STATUSES  # noqa: F401  (part of this module's interface)

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_MATRIX = os.path.join(ROOT, "docs", "gate-c", "matrix.json")
NEW_EVIDENCE = "docs/evidence/gate-c"
PLATFORMS = ("phone", "windows", "macos", "automated", "all")


def _rows(prefix, cases):
    return {"%s.%s" % (prefix, name): text for name, text in cases}


_PHONE = (
    ("locked-default-policy", "20 minutes locked under the default policy: blocked, unlocked, retrieved, expired"),
    ("permission-revoked-in-session", "Bluetooth permission revoked during a protected session"),
    ("process-ended-in-session", "App process ended during a protected session"),
    ("force-stop", "App force stopped"),
    ("task-removed", "App task removed"),
    ("bluetooth-off-in-pull", "Bluetooth off and on during a pull"),
    ("bluetooth-off-in-push", "Bluetooth off and on during a push"),
    ("stop-during-start", "Sharing stopped while it starts"),
    ("restoration", "Service restored by the system after a kill"),
    ("ninth-client", "Ninth client connects"),
    ("key-loss", "Identity key lost"),
    ("damaged-trust-store", "Trust store damaged"),
    ("revoked-peer", "Revoked computer connects again"),
    ("reboot", "Phone restarted"),
    ("notifications-blocked", "Notifications of Veles blocked"),
    ("local-otp-with-sharing-failed", "Local code while sharing has failed"),
    ("two-computers-one-fails", "Two computers, one link fails"),
    ("log", "Phone log holds no code, name or pairing code"),
    ("app-data", "App data holds no code, name or pairing code"),
    ("backup", "Backup holds no excluded setting"),
)
_COMPUTER = (
    ("bluetooth-off-scanning", "Bluetooth off and on while scanning"),
    ("bluetooth-off-connected", "Bluetooth off and on while connected"),
    ("adapter-unavailable", "No Bluetooth adapter"),
    ("service-held", "Phone service held by another program"),
    ("port-closed", "Native port closed with a request open"),
    ("truncated-input", "Input to the bridge ends inside a message"),
    ("page-ended", "Connector page closed"),
    ("worker-restarted", "Extension service worker restarted"),
    ("browser-ended", "Browser closed"),
    ("bridge-ended", "Bridge process ended"),
    ("bridge-removed", "Bridge removed while connected"),
    ("bridge-replaced", "Bridge replaced while connected"),
    ("connect-to-absent-phone", "Connect to a phone that stopped sharing after it was found"),
    ("stale-address", "Remembered address is stale"),
    ("ambiguous-address", "Remembered address matches more than one phone"),
    ("damaged-trust-store", "Stored trust record of the extension damaged"),
    ("last-output-byte", "Last output byte and pipe closure of the bridge"),
    ("no-expired-code-after-restart", "No expired code is shown after a restart"),
    ("pull-push-reconnect", "Pair, pull, push, disconnect and reconnect"),
    ("manual-copy", "Manual copy"),
    ("automatic-copy", "Automatic copy"),
    ("copy-fails-visibly", "A failed copy is visible"),
    ("regression-pass", "One regression pass"),
    ("two-phones-one-fails", "Two phones, one fails"),
    ("bridge-output", "Bridge output holds no code, name or pairing code"),
    ("page-and-worker-console", "Page and worker consoles hold no code, name or pairing code"),
    ("browser-storage", "Browser storage holds no code, name or pairing code"),
)
_AUTOMATED = (
    ("clipboard-fails", "Clipboard throws on the phone"),
    ("sync-storage", "Nothing sensitive in synced browser storage"),
    ("content-scripts", "No content script reads pages"),
    ("release-files", "Release files hold no debug hook"),
    ("answer-at-time-limit", "Bridge answers at its time limit"),
    ("buffer-expiry-deduplication", "Buffered events expire and are not doubled"),
    ("delivery-policies", "Delivery policies decide what leaves the phone"),
    ("incomplete-record-deletion", "An incomplete trust record is deleted"),
    ("campaign-phone", "Hostile input campaign, phone"),
    ("campaign-extension", "Hostile input campaign, extension"),
    ("campaign-host", "Hostile input campaign, bridge"),
    ("campaign-crypto-core", "Hostile input campaign, crypto core"),
    ("limits", "Each component keeps the protocol limits"),
    ("malformed-examples", "Shared malformed examples are refused by each product"),
    ("replay-reorder-counter", "Replayed, reordered and boundary counters"),
    ("queue-pressure", "Full queues drop or refuse, never grow"),
    ("key-erasure-in-time", "Keys are gone 1 s after a link loss"),
    ("revoke-in-window", "Revocation during an open window"),
    ("harness-follow-ups", "Follow-ups of the feasibility harness"),
)
_TAKEN_OVER = (
    ("120-receiver-export", "OTP-06 review M1: receiver not exported, teardown on Bluetooth off"),
    ("120-ingress-erasure", "OTP-06 review M2: waiting copies are erased"),
    ("120-late-advertising", "OTP-06 review M5: late advertising success after close"),
    ("120-concurrency", "OTP-06 review M6: two computers at once on real hardware"),
    ("120-release-permissions", "OTP-06 review M7: exact release permissions"),
    ("120-synthetic-boundary", "OTP-06 review M8: transport dependency boundary"),
    ("120-central-interop", "OTP-06 review: native central interop"),
    ("120-lifecycle-radio", "OTP-06 review: lifecycle and radio cases on hardware"),
    ("127-signing-identity", "Connector ledger 1.4: stable test signing identity"),
    ("127-host-errors", "Connector ledger 2.1: missing or incompatible bridge"),
    ("127-no-work-before-negotiation", "Connector ledger 2.3: no Bluetooth work before negotiation, no replay"),
    ("127-cleanup-bounds", "Connector ledger 3.2: completion, cleanup and link release"),
    ("127-port-closed-outcome", "Connector ledger 3.4: port_closed is not a bridge acknowledgement"),
    ("127-finite-retries", "Connector ledger 4.1: finite retries after an unexpected loss"),
    ("127-independent-recovery", "Connector ledger 4.3: one failure does not stop another recovery"),
    ("127-suppressed-recovery", "Connector ledger 4.4: disconnect and shutdown suppress recovery"),
    ("127-late-events", "Connector ledger 5.1: late events of an old port change nothing"),
    ("127-real-port-evidence", "Connector ledger 5.2: evidence at the real port"),
    ("127-toolbar-owner", "Connector ledger 6.1: toolbar clicks keep one owner"),
    ("127-worker-click", "Connector ledger 6.2: the click reaches the service worker"),
    ("127-duplicate-page", "Connector ledger F1: a duplicate page finds the owner"),
    ("127-envelope-audit", "Connector ledger F2: audit of posted envelopes"),
    ("127-ledger", "Connector ledger E1: per-platform ledger and regressions"),
    ("127-bound-verdicts", "Connector ledger E2: verdicts bound to sources"),
    ("127-kept-attempts", "Connector ledger E3: failed attempts kept"),
    ("127-adjudication", "Connector ledger E4: independent adjudication"),
    ("127-reconciliation", "Connector ledger E5: tasks and documents reconciled"),
    ("101-multi-peer-isolation", "Multi-peer isolation under faults and revocation"),
    ("callback-duplicate", "Duplicate connection callback (M3, controlled)"),
    ("callback-order", "Subscription before MTU (M4, controlled)"),
)


def _required():
    rows = _rows("P", _PHONE)
    for platform in ("W", "M"):
        rows.update(_rows(platform, _COMPUTER))
    rows["M.bluetooth-permission-denied"] = "Bluetooth permission of the bridge denied"
    rows.update(_rows("A", _AUTOMATED))
    rows.update(_rows("T", _TAKEN_OVER))
    return rows


REQUIRED_ROWS = _required()
SPEC = evidence_matrix.Spec("Gate C", REQUIRED_ROWS, PLATFORMS, NEW_EVIDENCE)


def validate(matrix, root):
    """Every problem of the matrix; empty means valid."""
    return evidence_matrix.validate(matrix, root, SPEC)


def main(argv=None):
    arguments = sys.argv[1:] if argv is None else argv
    path = arguments[0] if arguments else DEFAULT_MATRIX
    return evidence_matrix.run(path, ROOT, SPEC, validate)


if __name__ == "__main__":
    sys.exit(main())
