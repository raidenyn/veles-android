#!/usr/bin/env python3
"""Protected signing orchestration and the authenticated release gate (OTP-25 Task 13).

Python 3.12+ standard library only.

This module is the single place that decides *whether* a native installer input may be
signed (``authorize``, ``check_stage_inputs``, ``missing_credentials``), *what commands
run* (``run_stage``, ``assemble``, ``verify_unsigned_inputs`` -- every native tool goes
through an injected ``runner`` so the contract is testable without any native tool) and
*whether a finished evidence bundle may be published* (``validate``).

Hard limits, stated once:

* Nothing here verifies a signature, chain, timestamp, notarization ticket or Gatekeeper
  verdict itself. It starts the native tool, checks its exit status and parses its report
  text. Parsing assumptions for ``signtool``/``codesign``/``notarytool``/``stapler``/``spctl``
  output are written from published documentation and have NOT been checked against real
  tool output on this host (no such tool exists here).
* The Windows publisher is the leaf-certificate fingerprint ``sha256:<DER digest>`` the engine authorizes at
  runtime (``VELES_WIN_PUBLISHER``), never a display name. The gate exports the imported leaf (``certutil
  -store My <id> <file>``, syntax unverified) and requires both its SHA-1 to equal the configured thumbprint
  and its SHA-256 to equal the approved fingerprint; ``signtool`` prints only SHA-1, so each signed file is
  bound to that certificate through the SHA-1 leaf hash it reports (residual: the file-to-certificate step
  rests on SHA-1 text and was never observed against real ``signtool`` output).
* Executable/resource correspondence is delegated to the Task 9 CLI
  (``correspondence.py``); this module never parses PE or Mach-O content.
* There is no unsigned fallback: a stage that cannot sign leaves no output tree, no
  ``SHA256SUMS`` and no scratch directory, and exits non-zero.
* Secrets are only ever ``EnvRef`` objects (resolved by the runner at exec time) or
  files in a private scratch directory that is removed before the stage returns.
"""

from __future__ import annotations

import argparse
import base64
import binascii
import hashlib
import json
import os
import plistlib
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
INSTALLER_DIR = HERE.parent
sys.path.insert(0, str(HERE))

import package_inputs  # noqa: E402  (Task 9 inventory library; sibling module)
import release_config  # noqa: E402  (tool-identity lock; sibling module)
import assemble_unsigned  # noqa: E402  (fixture config/descriptor documents; sibling module)

SCHEMA = 1
TARGETS = ("windows-x86_64", "macos-arm64")
PLATFORM_TARGET = {"windows": "windows-x86_64", "macos": "macos-arm64"}
STAGES = ("verify-inputs", "sign-nested", "assemble", "sign-outer")
PROTECTED_ENVIRONMENT = "native-release"
MASTER_REF = "refs/heads/master"
RELEASE_ACTOR = "raidenyn"
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
COMMIT_RE = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")
COMMIT_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
GITHUB_RUN_ID_RE = re.compile(r"^[1-9][0-9]{0,19}$")
# What a credentialed signing fragment recorded about the run that authorized it. The bundle adds
# `platforms` from the gate's selection; `validate` requires the complete set.
CONTEXT_FIELDS = (
    "event_name", "pull_request", "environment", "ref", "sha", "actor", "triggering_actor", "run_id",
)
WIN_PUBLISHER_RE = re.compile(r"^sha256:[0-9a-f]{64}$")
THUMBPRINT_RE = re.compile(r"^[0-9A-Fa-f]{40}$")
TEAM_ID_RE = re.compile(r"^[0-9A-Z]{10}$")
CARRIER_MAGIC = b"VELESPC1"
CARRIER_VERSION = 1
CARRIER_HEADER_LEN = 32
SEALED_DIGEST_LEN = 32
CARRIER_FLAG_SEALED = 1

APP = "Veles Bridge Installer.app"
HOST_APP = f"{APP}/Contents/Resources/package/payload/Veles Native Bridge.app"
CARRIER_APP = f"{APP}/Contents/Resources/package/carrier.app"
MAC_PACKAGE = f"{APP}/Contents/Resources/package"
MAC_PAYLOAD = f"{MAC_PACKAGE}/payload"
DMG_NAME = "Veles Bridge Installer.dmg"
SETUP_NAME = "setup.exe"
WIN_PAYLOAD = "package/payload"
WIN_PACKAGE = "package"
UNINSTALLER = "uninstall.exe"

_WIN = (
    "VELES_WIN_PFX_BASE64",
    "VELES_WIN_PFX_PASSWORD",
    "VELES_WIN_CERT_SHA1",
    "VELES_WIN_PUBLISHER",
    "VELES_WIN_TIMESTAMP_URL",
)
# Optional: the owner decision of 2026-11-08 completes the project with a self-signed
# identity. In that mode the root certificate is imported as an explicit, recorded
# trust anchor for the verification step and removed again; the leaf fingerprint,
# timestamp and correspondence checks are unchanged.
_WIN_SELF_SIGNED = ("VELES_WIN_ROOT_CER_BASE64", "VELES_WIN_TRUST_SELF_SIGNED")
_MAC = ("VELES_MAC_P12_BASE64", "VELES_MAC_P12_PASSWORD", "VELES_MAC_IDENTITY", "VELES_MAC_TEAM_ID")
# Owner decision (macOS acceptance completion): a self-signed leaf may complete the
# macOS candidate when the workflow declares it explicitly. The descriptor names the
# leaf by sha256:<DER digest>, the requirement pins the same leaf, and notarization,
# stapling and Gatekeeper are recorded as not claimed rather than faked.
_MAC_SELF_SIGNED = ("VELES_MAC_PUBLISHER", "VELES_MAC_TRUST_SELF_SIGNED")
_NOTARY = ("VELES_NOTARY_KEY_BASE64", "VELES_NOTARY_KEY_ID", "VELES_NOTARY_ISSUER")
CREDENTIALS: dict[tuple[str, str], tuple[str, ...]] = {
    ("windows", "nested"): _WIN,
    ("windows", "outer"): _WIN,
    ("macos", "nested"): _MAC,
    ("macos", "outer"): _MAC + _NOTARY,
}
ALL_CREDENTIAL_NAMES = frozenset(_WIN + _WIN_SELF_SIGNED + _MAC + _MAC_SELF_SIGNED + _NOTARY)


class PlanError(Exception):
    """The static signing plan itself is wrong (programming error, not an input error)."""


class StageFailure(Exception):
    def __init__(self, code: str, detail: str):
        super().__init__(f"{code}: {detail}")
        self.code, self.detail = code, detail


@dataclass(frozen=True)
class EnvRef:
    """A command-line value resolved from the environment by the runner, never by us."""

    name: str


@dataclass
class RunResult:
    returncode: int
    output: str = ""


@dataclass
class Outcome:
    ok: bool
    code: str = ""
    detail: str = ""
    fragment: dict = field(default_factory=dict)
    cleanup_failures: list[str] = field(default_factory=list)


@dataclass
class SignRequest:
    platform: str
    stage: str  # "nested" | "outer"
    inputs: Path
    output: Path
    scratch: Path
    reports: Path
    expected_commit: str
    descriptor_path: Path
    boundary: dict
    recipe_digest: str


@dataclass(frozen=True)
class Component:
    role: str
    path: str  # relative to the stage tree
    kind: str  # "pe" | "macho" | "tree"
    entitled: bool = False  # signed with / compared against the host entitlements policy
    # Tree-relative subtrees compared on their own and left out of this tree's comparison: Task 9
    # applies ONE entitlement policy per tree, so a bundle that contains the entitled host app is
    # compared without it (the host app has its own comparison under its own policy).
    exclude: tuple[str, ...] = ()


COMPONENTS: dict[str, list[Component]] = {
    # The carrier is signed LAST: the sealed-inventory digest is written into it after
    # every inventoried payload image is signed, and the carrier's own signature covers it.
    "windows": [
        Component("host", f"{WIN_PAYLOAD}/veles-native-host.exe", "pe"),
        Component("cleanup-helper", f"{WIN_PAYLOAD}/veles-bridge-cleanup.exe", "pe"),
        Component("uninstaller", UNINSTALLER, "pe"),
        Component("engine", f"{WIN_PACKAGE}/carrier.exe", "pe"),
    ],
    # Inside-out: an executable, then the bundle that contains it, innermost bundle first.
    "macos": [
        Component("host", f"{HOST_APP}/Contents/MacOS/veles-native-host", "macho", entitled=True),
        Component("host-bundle", HOST_APP, "tree", entitled=True),
        Component("engine", f"{CARRIER_APP}/Contents/MacOS/veles-bridge-maintenance", "macho"),
        Component("engine-bundle", CARRIER_APP, "tree"),
        Component("installer", f"{APP}/Contents/MacOS/VelesBridgeInstaller", "macho"),
        Component("installer-bundle", APP, "tree", exclude=(f"{HOST_APP}", f"{CARRIER_APP}")),
    ],
}
# The carrier document: a resource of the engine image (Windows) or a file in carrier.app (macOS).
CARRIER_PATH = {"windows": f"{WIN_PACKAGE}/carrier.exe", "macos": f"{CARRIER_APP}/Contents/Resources/veles-policy-carrier"}
# Components that are signed after the seal is written (they contain or are the carrier).
SEALED_AFTER = {"windows": "engine", "macos": "engine"}

RECIPE_FILES = {
    "windows": ("windows/installer.nsi", "scripts/provision-nsis.ps1", "config/tools.lock.json"),
    "macos": (
        "scripts/package-macos.sh",
        "macos/Info.plist",
        "macos/CarrierInfo.plist",
        "macos/HostInfo.plist",
        "macos/Installer.entitlements",
        "macos/Host.entitlements",
        "config/tools.lock.json",
    ),
}
HOST_ENTITLEMENTS = INSTALLER_DIR / "macos" / "Host.entitlements"
NSIS_RECIPE = INSTALLER_DIR / "windows" / "installer.nsi"
CORRESPONDENCE = HERE / "correspondence.py"
MAX_TOOL_OUTPUT = 1 << 20
BOUNDARY_KEYS = {
    "stage",
    "commit",
    "descriptor_digest",
    "recipe_digest",
    "input_inventory_sha256",
    "output_inventory_sha256",
    "credentials",
}
PREDECESSOR = {"nested": "verify-inputs", "outer": "assemble"}
# A debug packaging run is not a signing job: none of these may be present, and it never calls
# `authorize`, reads a boundary or produces release evidence.
RELEASE_ONLY_ENV = frozenset({"VELES_SIGNING_ENVIRONMENT", "VELES_DESCRIPTOR_SHA256"})
DEBUG_RUN_ID_ENV = "VELES_WORKFLOW_RUN_ID"
LOCAL_RUN_ID = "local"
RUN_ID_RE = re.compile(r"^(?:local|[0-9]{1,20})$")
DEBUG_METADATA_KEYS = frozenset({"source_commit", "build_kind", "channel", "platform", "workflow_run_id"})
DESCRIPTOR_KEYS = frozenset(
    {
        "schema", "channel", "version", "source_commit", "target", "minimum_os", "extension_id",
        "host_name", "bundle_id", "api_min", "api_max", "payload_id", "policy",
    }
)
FIXTURE_CHANNEL = "fixture"
FIXTURE_IDENTITY = "me.nagaev.veles.bridge.fixture"


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def canonical_json(value: Any) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode()


def _no_duplicates(pairs: list[tuple[str, Any]]) -> dict:
    result: dict = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate key {key!r}")
        result[key] = value
    return result


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=_no_duplicates)


def inventory_digest(tree: Path) -> str:
    """Checkout-path independent digest of a tree (Task 9 ``build_inventory``)."""
    return package_inputs.build_inventory(tree)["inventory_sha256"]


def selected_platforms(value: str | Sequence[str]) -> list[str]:
    """The selected platforms from ``windows``/``macos``/``both`` or an explicit non-empty subset."""
    if isinstance(value, str):
        if value == "both":
            return ["windows", "macos"]
        if value not in PLATFORM_TARGET:
            raise ValueError(f"unknown platform selection {value!r}")
        return [value]
    selected = list(value)
    if not selected or len(set(selected)) != len(selected) or any(p not in PLATFORM_TARGET for p in selected):
        raise ValueError(f"platform selection must be a non-empty, unique subset of {sorted(PLATFORM_TARGET)}")
    return selected


def descriptor_set_digest(digests: dict[str, str]) -> str:
    """The deterministic digest over the selected targets' descriptor digests.

    One selected target is a complete release, so one entry is a complete input here; there is no
    fixed pair and no external approval. Unknown targets, an empty set and malformed digests are
    refused rather than silently ignored.
    """
    if not isinstance(digests, dict) or not digests:
        raise ValueError("a descriptor set needs at least one target")
    unknown = sorted(set(digests) - set(TARGETS))
    if unknown:
        raise ValueError(f"unknown descriptor targets: {unknown}")
    malformed = sorted(target for target, digest in digests.items() if not SHA256_RE.match(str(digest)))
    if malformed:
        raise ValueError(f"descriptor digests are not sha256: {malformed}")
    return sha256_bytes(canonical_json({"descriptors": dict(sorted(digests.items())), "schema": SCHEMA}))


def _recipe_bytes(path: Path) -> bytes:
    """A recipe file's bytes with CRLF line endings normalized to LF.

    The recipe digest is compared between the Linux ``verify-inputs`` job and the Windows/macOS
    signing jobs on the same commit, and Git stores these text recipes with LF but checks them out
    with CRLF on Windows (``core.autocrlf``). Hashing the raw checkout bytes would make a signing
    job's digest differ from the boundary the verification job recorded. Only CRLF is normalized:
    a lone CR, or any other content change, still changes the digest.
    """
    return path.read_bytes().replace(b"\r\n", b"\n")


def recipe_digest(root: Path, platform: str) -> str:
    lines = []
    for rel in RECIPE_FILES[platform]:
        path = root / rel
        if not path.is_file() or path.is_symlink():
            raise StageFailure("recipe-missing", f"recipe file is missing: {rel}")
        lines.append(f"{rel}\0{sha256_bytes(_recipe_bytes(path))}\n")
    return sha256_bytes("".join(lines).encode())


def entitlements_digest(entitlements: dict) -> str:
    return sha256_bytes(json.dumps(entitlements, sort_keys=True, separators=(",", ":")).encode())


def policy_digest(policy: dict) -> str:
    return sha256_bytes(canonical_json(policy))


def check_inside_out(components: Sequence[Component]) -> None:
    """A path may only be signed after everything it contains has been signed."""
    for index, component in enumerate(components):
        for later in components[index + 1 :]:
            if later.path.startswith(component.path + "/"):
                raise PlanError(f"{component.path!r} is signed before {later.path!r}, which it contains")


check_inside_out(COMPONENTS["macos"])
check_inside_out(COMPONENTS["windows"])


# ---------------------------------------------------------------------------
# Authorization, credentials, inputs
# ---------------------------------------------------------------------------


def authorize(env: dict[str, str], descriptor_digest: str, expected_commit: str, *, credentialed: bool = True) -> list[str]:
    """Why this process must not touch a private key (empty list: it may).

    One owner-initiated master dispatch is the authorization: ``workflow_dispatch`` on
    ``refs/heads/master``, triggered *and* (for reruns) re-triggered by ``raidenyn``, for the exact
    40-hex commit this run checked out. ``VELES_DESCRIPTOR_SHA256`` must be the digest of the actual
    descriptor file passed to this process, so a claimed digest that differs from the file fails.

    ``credentialed=False`` is for the jobs that hold no credential (input verification, container
    assembly): they still require the trusted event, ref, actors and commit, but they do not run in
    the protected environment and therefore cannot be asked for it.
    """
    problems = []
    if env.get("GITHUB_EVENT_NAME") != "workflow_dispatch":
        problems.append(f"event {env.get('GITHUB_EVENT_NAME')!r} may not sign; only an owner master dispatch may")
    if env.get("GITHUB_HEAD_REF") or env.get("GITHUB_BASE_REF"):
        problems.append("pull-request context may not sign")
    if env.get("GITHUB_REF") != MASTER_REF:
        problems.append(f"ref {env.get('GITHUB_REF')!r} is not {MASTER_REF!r}")
    if not COMMIT_SHA_RE.match(expected_commit or ""):
        problems.append("expected commit is not a full 40-hex commit id")
    elif env.get("GITHUB_SHA") != expected_commit:
        problems.append("workflow commit differs from the expected commit")
    if env.get("GITHUB_ACTOR") != RELEASE_ACTOR:
        problems.append(f"triggering actor {env.get('GITHUB_ACTOR')!r} is not the release owner")
    if env.get("GITHUB_TRIGGERING_ACTOR") != RELEASE_ACTOR:
        problems.append(f"rerun actor {env.get('GITHUB_TRIGGERING_ACTOR')!r} is not the release owner")
    if credentialed and env.get("VELES_SIGNING_ENVIRONMENT") != PROTECTED_ENVIRONMENT:
        problems.append(f"not running in the protected environment {PROTECTED_ENVIRONMENT!r}")
    if not SHA256_RE.match(descriptor_digest or ""):
        problems.append("descriptor digest is not a sha256")
    if env.get("VELES_DESCRIPTOR_SHA256") != descriptor_digest:
        problems.append("the claimed descriptor digest is not the digest of the descriptor file")
    return problems


def _publisher_problems(system: str, publisher: str, publishers: list[str]) -> list[str]:
    # The engine authorizes sha256:<leaf certificate DER digest> (platform/windows.rs); a display name
    # can never match at runtime and so is never an authorizable identity here either.
    if not WIN_PUBLISHER_RE.fullmatch(publisher):
        return [f"the configured {system} publisher is not a sha256:<64 lowercase hex> leaf-certificate fingerprint"]
    if publisher not in publishers:
        return [f"the configured {system} publisher is not in the approved descriptor policy"]
    return []


def _descriptor_publishers(platform: str, descriptor: bytes, expected_commit: str) -> tuple[list[str], list[str]]:
    """The approved publishers and the descriptor's problems; raises when it is no release descriptor."""
    problems: list[str] = []
    document = json.loads(descriptor, object_pairs_hook=_no_duplicates)
    publishers = document["policy"]["publishers"]
    if not isinstance(publishers, list) or not publishers or not all(isinstance(p, str) for p in publishers):
        raise ValueError("publishers")
    if document.get("source_commit") != expected_commit:
        problems.append("descriptor source_commit is not the expected commit")
    if document.get("target") != PLATFORM_TARGET[platform]:
        problems.append("descriptor is for another target")
    return publishers, problems


def _macos_signer_policy(platform: str, env: dict[str, str], publishers: list[str]) -> tuple[dict, list[str]]:
    entitlements = plistlib.loads(HOST_ENTITLEMENTS.read_bytes())
    host_entitlements = {
        "host_entitlements_sha256": entitlements_digest(entitlements),
        "host_entitlements_file_sha256": sha256_bytes(HOST_ENTITLEMENTS.read_bytes()),
    }
    if env.get("VELES_MAC_TRUST_SELF_SIGNED") == "1":
        publisher = env.get("VELES_MAC_PUBLISHER", "")
        policy = {
            "platform": platform,
            "publisher": publisher,
            "identity": env.get("VELES_MAC_IDENTITY", ""),
            "trust_mode": "self-signed",
            "public_trust": False,
            "team_id": None,
            "hardened_runtime": True,
            "timestamp": False,
            **host_entitlements,
        }
        return policy, _publisher_problems("macOS", publisher, publishers)
    team = env.get("VELES_MAC_TEAM_ID", "")
    policy = {
        "platform": platform,
        "identity": env.get("VELES_MAC_IDENTITY", ""),
        "team_id": team,
        "trust_mode": "os-store",
        "public_trust": True,
        "hardened_runtime": True,
        "timestamp": True,
        **host_entitlements,
    }
    if f"team:{team}" not in publishers:
        return policy, ["the configured Apple team is not in the approved descriptor policy"]
    return policy, []


def signer_policy(platform: str, env: dict[str, str], descriptor: bytes, expected_commit: str) -> tuple[dict, list[str]]:
    """The signing policy implied by the approved descriptor, plus the reasons it cannot be used."""
    try:
        publishers, problems = _descriptor_publishers(platform, descriptor, expected_commit)
    except (ValueError, KeyError, TypeError):
        return {}, ["descriptor is not a release descriptor with a publisher policy"]
    if platform == "windows":
        publisher = env.get("VELES_WIN_PUBLISHER", "")
        policy = {"platform": platform, "publisher": publisher, "timestamp": True}
        return policy, problems + _publisher_problems("Windows", publisher, publishers)
    policy, policy_problems = _macos_signer_policy(platform, env, publishers)
    return policy, problems + policy_problems


def missing_credentials(platform: str, stage: str, env: dict[str, str]) -> list[str]:
    if platform == "macos" and env.get("VELES_MAC_TRUST_SELF_SIGNED") == "1":
        # Self-signed completion: no Apple team, no notary key; the leaf fingerprint
        # is the publisher identity the descriptor must already authorize.
        required = ["VELES_MAC_P12_BASE64", "VELES_MAC_P12_PASSWORD", "VELES_MAC_IDENTITY", "VELES_MAC_PUBLISHER"]
        return sorted(name for name in required if not (env.get(name) or "").strip())
    absent = sorted(name for name in CREDENTIALS[(platform, stage)] if not (env.get(name) or "").strip())
    if platform == "windows" and env.get("VELES_WIN_TRUST_SELF_SIGNED") == "1":
        if not (env.get("VELES_WIN_ROOT_CER_BASE64") or "").strip():
            absent.append("VELES_WIN_ROOT_CER_BASE64")
    return sorted(absent)


class CredentialFormatError(ValueError):
    """A ``*_BASE64`` secret is not an accepted encoding. The text never contains the value."""


# The wrapping and trailing newline that ``base64``, ``openssl base64`` and ``certutil -encode``
# emit. Only ASCII whitespace is ignored; every other non-alphabet character is still refused.
_BASE64_WHITESPACE = re.compile(r"[ \t\r\n\f\v]")
_PEM_CERTIFICATE = re.compile(r"-----BEGIN CERTIFICATE-----(.*?)-----END CERTIFICATE-----", re.DOTALL)
_BASE64_ACCEPTED = "is not valid base64 (single-line or line-wrapped)"
_PEM_ACCEPTED = _BASE64_ACCEPTED + " or a single PEM certificate"


def decode_credential(value: str, *, pem: bool = False) -> bytes:
    """Decode a ``*_BASE64`` credential secret, refusing anything but the documented encodings.

    ASCII whitespace anywhere in the value is ignored, so single-line and 64/76-column wrapped
    base64 (with or without a trailing newline) decode to the same bytes. With ``pem`` the value
    may instead be exactly one ``-----BEGIN CERTIFICATE-----`` block; its body is decoded and the
    DER bytes are returned. Multiple blocks, other labels and any text around the block are
    refused. An empty value, or one that decodes to zero bytes, raises ``CredentialFormatError``;
    no error text ever includes the value.
    """
    reason = _PEM_ACCEPTED if pem else _BASE64_ACCEPTED
    # Strip only the ASCII whitespace this decoder documents: `str.strip()` would also remove
    # Unicode spaces, accepting a value the documented alphabet does not allow.
    text = value.strip(" \t\r\n\f\v")
    if pem and text.startswith("-----BEGIN"):
        match = _PEM_CERTIFICATE.fullmatch(text)
        if match is None or "-----" in match.group(1):
            raise CredentialFormatError(reason)
        text = match.group(1)
    compact = _BASE64_WHITESPACE.sub("", text)
    try:
        data = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as error:
        raise CredentialFormatError(reason) from error
    if base64.b64encode(data).decode("ascii") != compact:
        # Non-zero trailing pad bits decode to bytes but are not base64; only the canonical
        # encoding of those bytes is accepted, exactly as strict validation refuses bad padding.
        raise CredentialFormatError(reason)
    if not data:
        raise CredentialFormatError("is empty")
    return data


def _windows_credential_errors(env: dict[str, str]) -> list[str]:
    problems = []
    if not THUMBPRINT_RE.match(env.get("VELES_WIN_CERT_SHA1", "")):
        problems.append("VELES_WIN_CERT_SHA1 is not a 40-hex thumbprint")
    timestamp_url = env.get("VELES_WIN_TIMESTAMP_URL", "")
    if not (timestamp_url.startswith("https://") or timestamp_url.startswith("http://")):
        problems.append("VELES_WIN_TIMESTAMP_URL is not an http(s) URL")
    mode = env.get("VELES_WIN_TRUST_SELF_SIGNED", "")
    if mode not in ("", "1"):
        problems.append("VELES_WIN_TRUST_SELF_SIGNED must be empty or 1")
    if mode == "1":
        try:
            decode_credential(env.get("VELES_WIN_ROOT_CER_BASE64", ""), pem=True)
        except CredentialFormatError as error:
            problems.append(f"VELES_WIN_ROOT_CER_BASE64 {error}")
    return problems


def _macos_credential_errors(env: dict[str, str]) -> list[str]:
    problems = []
    mode = env.get("VELES_MAC_TRUST_SELF_SIGNED", "")
    if mode not in ("", "1"):
        problems.append("VELES_MAC_TRUST_SELF_SIGNED must be empty or 1")
    if mode == "1":
        if not WIN_PUBLISHER_RE.fullmatch(env.get("VELES_MAC_PUBLISHER", "")):
            problems.append("VELES_MAC_PUBLISHER is not a sha256:<64 lowercase hex> leaf-certificate fingerprint")
        if not env.get("VELES_MAC_IDENTITY", "").strip():
            problems.append("VELES_MAC_IDENTITY is empty")
    else:
        if not TEAM_ID_RE.match(env.get("VELES_MAC_TEAM_ID", "")):
            problems.append("VELES_MAC_TEAM_ID is not a 10-character team id")
        if not env.get("VELES_MAC_IDENTITY", "").startswith("Developer ID Application:"):
            problems.append("VELES_MAC_IDENTITY is not a Developer ID Application identity")
    return problems


def credential_format_errors(platform: str, env: dict[str, str]) -> list[str]:
    return _windows_credential_errors(env) if platform == "windows" else _macos_credential_errors(env)


def _mode_exec(path: Path) -> bool:
    return package_inputs.is_executable(path, path.stat().st_mode)


def payload_view(platform: str, root: Path) -> dict[str, Path]:
    """Inventoried payload files by payload-relative path (what the engine's inventory covers)."""
    view: dict[str, Path] = {}
    base = root / (WIN_PAYLOAD if platform == "windows" else MAC_PAYLOAD)
    if base.is_dir():
        for path in sorted(p for p in base.rglob("*") if p.is_file()):
            view[path.relative_to(base).as_posix()] = path
    if platform == "windows" and (root / UNINSTALLER).is_file():
        view["maintenance/uninstall.exe"] = root / UNINSTALLER
    return view


def _entries(view: dict[str, Path], executable_from: dict[str, bool] | None = None) -> list[dict]:
    return [
        {
            "executable": executable_from[rel] if executable_from and rel in executable_from else _mode_exec(path),
            "path": rel,
            "sha256": sha256_file(path),
            "size": path.stat().st_size,
        }
        for rel, path in sorted(view.items(), key=lambda item: item[0].encode())
    ]


def _parse_engine_inventory(data: bytes) -> list[dict]:
    document = json.loads(data, object_pairs_hook=_no_duplicates)
    if set(document) != {"schema", "entries"} or document["schema"] != SCHEMA or not isinstance(document["entries"], list):
        raise ValueError("inventory document shape")
    for entry in document["entries"]:
        if set(entry) != {"path", "size", "sha256", "executable"}:
            raise ValueError("inventory entry shape")
        if not SHA256_RE.match(entry["sha256"]) or not isinstance(entry["size"], int):
            raise ValueError("inventory entry values")
    return document["entries"]


def verify_payload(view: dict[str, Path], inventory: list[dict], *, check_exec: bool = True) -> list[str]:
    """Every inventoried file exists with the inventoried bytes; nothing else is in the payload."""
    problems = []
    by_path = {entry["path"]: entry for entry in inventory}
    if len(by_path) != len(inventory):
        problems.append("inventory lists a path twice")
    for rel, path in view.items():
        entry = by_path.get(rel)
        if entry is None:
            problems.append(f"payload file {rel} is not in the inventory")
            continue
        if sha256_file(path) != entry["sha256"] or path.stat().st_size != entry["size"]:
            problems.append(f"payload file {rel} does not match its inventory entry")
        elif check_exec and _mode_exec(path) != entry["executable"]:
            problems.append(f"payload file {rel} has a different executable bit than the inventory")
    for rel in by_path:
        if rel not in view:
            problems.append(f"inventory names {rel}, which the payload does not contain")
    return problems


def _looks_executable(path: Path) -> bool:
    if _mode_exec(path):
        return True
    with path.open("rb") as handle:
        head = handle.read(4)
    return head[:2] == b"MZ" or head in {b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\xfe\xed\xfa\xcf", b"\xbe\xba\xfe\xca"}


def unexpected_executables(platform: str, root: Path) -> list[str]:
    allowed = {c.path for c in COMPONENTS[platform] if c.kind != "tree"}
    if platform == "windows":
        allowed.add(SETUP_NAME)
    found = []
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        rel = path.relative_to(root).as_posix()
        if rel not in allowed and rel != DMG_NAME and _looks_executable(path):
            found.append(rel)
    return found


def _boundary_problems(request: SignRequest) -> tuple[list[str], str]:
    """Why the previous job's record is not the one this stage continues from, and the digest of the approved descriptor."""
    problems: list[str] = []
    boundary, expected_stage = request.boundary, PREDECESSOR[request.stage]
    if boundary["stage"] != expected_stage:
        problems.append(f"input boundary is stage {boundary['stage']!r}, not {expected_stage!r}")
    if boundary["credentials"] is not False:
        problems.append("input boundary was produced by a job that held credentials")
    if boundary["commit"] != request.expected_commit:
        problems.append("input boundary is for another commit")
    descriptor_sha = sha256_file(request.descriptor_path)
    if boundary["descriptor_digest"] != descriptor_sha:
        problems.append("input boundary is for another descriptor")
    if boundary["recipe_digest"] != request.recipe_digest:
        problems.append("input boundary was produced with another recipe")
    return problems, descriptor_sha


def _plan_problems(request: SignRequest) -> list[str]:
    """What the signing plan needs and the input tree lacks, or holds although the plan does not name it."""
    problems: list[str] = []
    for component in COMPONENTS[request.platform]:
        target = request.inputs / component.path
        if not (target.is_dir() if component.kind == "tree" else target.is_file()):
            problems.append(f"required component {component.path} is missing")
    if request.platform == "windows" and request.stage == "outer" and not (request.inputs / SETUP_NAME).is_file():
        problems.append("assembled setup.exe is missing")
    if request.platform == "macos" and request.stage == "outer" and not (request.inputs / DMG_NAME).is_file():
        problems.append("assembled disk image is missing")
    for rel in unexpected_executables(request.platform, request.inputs):
        problems.append(f"unexpected executable {rel} is not part of the signing plan")
    return problems


def _package_problems(request: SignRequest, descriptor_sha: str) -> list[str]:
    """The package's own descriptor and inventory against the approved descriptor and the payload."""
    problems: list[str] = []
    package = request.inputs / (WIN_PACKAGE if request.platform == "windows" else MAC_PACKAGE)
    descriptor_in_package = package / "descriptor.json"
    if not descriptor_in_package.is_file() or sha256_file(descriptor_in_package) != descriptor_sha:
        problems.append("the descriptor inside the package is not the approved descriptor")
    inventory_file = package / ("inventory.json" if request.stage == "nested" else "sealed-inventory.json")
    try:
        entries = _parse_engine_inventory(inventory_file.read_bytes())
    except (OSError, ValueError, KeyError, TypeError) as error:
        return problems + [f"{inventory_file.name} is unreadable: {error}"]
    view = payload_view(request.platform, request.inputs)
    if request.stage == "nested":
        return problems + verify_payload(view, entries)
    return problems + _verify_signed_payload(view, entries, request.inputs, request.platform)


def check_stage_inputs(request: SignRequest) -> list[str]:
    """Provenance + payload hashes, before any credential is decoded."""
    boundary = request.boundary
    if not isinstance(boundary, dict) or set(boundary) != BOUNDARY_KEYS:
        return ["boundary record is missing or has unexpected fields"]
    problems, descriptor_sha = _boundary_problems(request)
    try:
        actual = inventory_digest(request.inputs)
    except package_inputs.InventoryError as error:
        return problems + [f"input tree is not a valid inventory: {error}"]
    if actual != boundary["output_inventory_sha256"]:
        problems.append("input tree does not match the inventory digest recorded by the previous job")
    problems += _plan_problems(request)
    return problems or _package_problems(request, descriptor_sha)


def _verify_signed_payload(view: dict[str, Path], sealed: list[dict], root: Path, platform: str) -> list[str]:
    canonical_path = root / (WIN_PACKAGE if platform == "windows" else MAC_PACKAGE) / "inventory.json"
    try:
        canonical = _parse_engine_inventory(canonical_path.read_bytes())
    except (OSError, ValueError, KeyError, TypeError) as error:
        return [f"inventory.json is unreadable: {error}"]
    problems = verify_payload(view, sealed, check_exec=False)
    expected_exec = {e["path"]: e["executable"] for e in canonical}
    for entry in sealed:
        if entry["path"] in expected_exec and entry["executable"] != expected_exec[entry["path"]]:
            problems.append(f"sealed inventory changes the executable bit of {entry['path']}")
    return problems


# ---------------------------------------------------------------------------
# Carrier sealing
# ---------------------------------------------------------------------------


def _u16(data: bytes, at: int) -> int:
    return int.from_bytes(data[at : at + 2], "little")


def _u64(data: bytes, at: int) -> int:
    return int.from_bytes(data[at : at + 8], "little")


def _locate_carrier(data: bytes, *, embedded: bool) -> int:
    if not embedded:
        if data[:8] != CARRIER_MAGIC:
            raise StageFailure("seal-failed", "the carrier document does not start with the carrier magic")
        return 0
    # An embedded carrier is the sealed-placeholder document the producer wrote as the engine's
    # RT_RCDATA resource. Match its full fixed header, not just the magic: the engine also compiles
    # the *unsealed* release document in (`VELES_EMBEDDED_CARRIER`), and the compiled-in copy must
    # never be mistaken for, or sealed instead of, the resource. This is stricter than a magic scan.
    prefix = (
        CARRIER_MAGIC
        + CARRIER_VERSION.to_bytes(2, "little")
        + CARRIER_FLAG_SEALED.to_bytes(2, "little")
        + CARRIER_HEADER_LEN.to_bytes(4, "little")
        + CARRIER_HEADER_LEN.to_bytes(8, "little")
    )
    positions = [m.start() for m in re.finditer(re.escape(prefix), data)]
    if len(positions) != 1:
        raise StageFailure(
            "seal-failed",
            f"expected exactly one embedded carrier document in the image, found {len(positions)}",
        )
    return positions[0]


def seal_carrier(data: bytes, sealed_inventory: bytes, expected_descriptor: bytes, *, embedded: bool) -> bytes:
    """Write the sealed-inventory digest into the carrier (see ``policy.rs`` ``CARRIER_FLAG_SEALED_INVENTORY``).

    * standalone document (macOS file): an unsealed document is upgraded in place;
    * document embedded in a signed image (Windows resource): the producer must have left a
      zeroed 32-byte placeholder; the bytes are overwritten in place and nothing is resized.
    """
    start = _locate_carrier(data, embedded=embedded)
    if len(data) < start + CARRIER_HEADER_LEN:
        raise StageFailure("seal-failed", "truncated carrier header")
    version, flags = _u16(data, start + 8), _u16(data, start + 10)
    offset, length = _u64(data, start + 16), _u64(data, start + 24)
    if version != 1 or flags not in (0, CARRIER_FLAG_SEALED) or int.from_bytes(data[start + 12 : start + 16], "little") != CARRIER_HEADER_LEN:
        raise StageFailure("seal-failed", "unsupported carrier header")
    section_start, section_end = start + offset, start + offset + length
    if offset < CARRIER_HEADER_LEN or length == 0 or section_end > len(data):
        raise StageFailure("seal-failed", "carrier descriptor section is out of bounds")
    if data[section_start:section_end] != expected_descriptor:
        raise StageFailure("seal-failed", "the carrier's descriptor is not the package descriptor")
    digest = hashlib.sha256(sealed_inventory).digest()
    if flags == CARRIER_FLAG_SEALED:
        slot = data[section_end : section_end + SEALED_DIGEST_LEN]
        if len(slot) != SEALED_DIGEST_LEN or any(slot):
            raise StageFailure("seal-failed", "the carrier is already sealed or has no zeroed digest slot")
        return data[:section_end] + digest + data[section_end + SEALED_DIGEST_LEN :]
    if embedded:
        raise StageFailure("seal-failed", "an embedded carrier needs a zeroed sealed-digest placeholder from its producer")
    if len(data) != section_end:
        raise StageFailure("seal-failed", "unexpected bytes after the carrier document")
    patched = bytearray(data)
    patched[10:12] = CARRIER_FLAG_SEALED.to_bytes(2, "little")
    return bytes(patched) + digest


def read_carrier_seal(data: bytes, *, embedded: bool) -> str | None:
    """The sealed-inventory digest recorded in a carrier, or None when it is not sealed."""
    start = _locate_carrier(data, embedded=embedded)
    flags = _u16(data, start + 10)
    end = start + _u64(data, start + 16) + _u64(data, start + 24)
    return data[end : end + SEALED_DIGEST_LEN].hex() if flags == CARRIER_FLAG_SEALED else None


def sealed_inventory_bytes(canonical: list[dict], signed_view: dict[str, Path]) -> bytes:
    """The signed-byte inventory in the engine's exact document shape (see ``verify_correspondence``)."""
    canonical_by_path = {e["path"]: e for e in canonical}
    entries = []
    for rel, path in sorted(signed_view.items(), key=lambda item: item[0].encode()):
        base = canonical_by_path.get(rel)
        if base is None and not _is_signature_artifact(rel):
            raise StageFailure("seal-failed", f"signing produced an unexpected payload file {rel}")
        entries.append(
            {
                "executable": base["executable"] if base else False,
                "path": rel,
                "sha256": sha256_file(path),
                "size": path.stat().st_size,
            }
        )
    missing = set(canonical_by_path) - set(signed_view)
    if missing:
        raise StageFailure("seal-failed", f"signing dropped payload files: {sorted(missing)}")
    return canonical_json({"entries": entries, "schema": SCHEMA})


def _is_signature_artifact(rel: str) -> bool:
    parts = rel.split("/")
    return len(parts) >= 4 and parts[-1] == "CodeResources" and parts[-2] == "_CodeSignature" and parts[-3] == "Contents" and parts[-4].endswith(".app")


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------


class SubprocessRunner:
    """The only place a child process is started. Secrets arrive as ``EnvRef`` and never as text."""

    def __init__(self, env: dict[str, str], *, timeout: int = 900):
        self.env, self.timeout = dict(env), timeout
        # Child tools get no credential and no token from the environment.
        self.child_env = {k: v for k, v in env.items() if not k.startswith("VELES_") and "TOKEN" not in k.upper()}

    def resolve(self, name: str) -> str | None:
        return shutil.which(name) if os.sep not in name and "/" not in name else name

    def identify(self, name: str) -> dict:
        path = self.resolve(name)
        if not path or not Path(path).is_file():
            return {"path": None, "sha256": None}
        return {"path": path, "sha256": sha256_file(Path(path))}

    def __call__(self, argv: Sequence[Any], *, capture: bool = False) -> RunResult:
        flat = [self.env[item.name] if isinstance(item, EnvRef) else str(item) for item in argv]
        exe = self.resolve(flat[0])
        if exe is None:
            return RunResult(127, f"{flat[0]}: command not found")
        try:
            done = subprocess.run(
                [exe, *flat[1:]],
                env=self.child_env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                timeout=self.timeout,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return RunResult(124, "timed out")
        return RunResult(done.returncode, done.stdout[:MAX_TOOL_OUTPUT].decode("utf-8", "replace"))


def _shown(argv: Sequence[Any]) -> str:
    """A command line fit for a failure detail: credential references as ``$NAME``, keychain passwords masked."""
    parts = [f"${a.name}" if isinstance(a, EnvRef) else str(a) for a in argv]
    if parts and Path(parts[0]).stem == "security":
        for index, part in enumerate(parts[:-1]):
            if part in ("-p", "-k"):
                parts[index + 1] = "***"
    return " ".join(parts)[:240]


# A tool's own diagnostic is what names a failure mode ("no identity found",
# "errSecInternalComponent"). Only codesign's is copied into a StageFailure: security and certutil
# print credential-adjacent text, and no record may carry that.
_DETAIL_OUTPUT_TOOLS = frozenset({"codesign"})
_DETAIL_OUTPUT_LINES = 3
_DETAIL_OUTPUT_LIMIT = 300


def _output_tail(output: str) -> str:
    """The last non-empty, whitespace-collapsed lines of a tool's output, bounded for a record.

    Lines are selected first, then non-printing controls inside each line are replaced with spaces:
    this text can reach a terminal, and a tool's output must not be able to forge or erase the
    surrounding record (ANSI escapes, NUL, backspace).
    """
    lines = [
        " ".join("".join(character if character.isprintable() else " " for character in line).split())
        for line in output.splitlines()
    ]
    tail = " | ".join([line for line in lines if line][-_DETAIL_OUTPUT_LINES:])
    return tail[-_DETAIL_OUTPUT_LIMIT:]


# ---------------------------------------------------------------------------
# Stage machinery
# ---------------------------------------------------------------------------


class Stage:
    """Runs commands, records what must be undone, and undoes it on every exit path.

    ``scratch`` is the per-run scratch root. ``request`` is the signing-stage request when the
    stage is a release stage; the debug packaging path passes none, so a debug run can never read
    or produce a release boundary.
    """

    def __init__(
        self,
        scratch: Path,
        env: dict[str, str],
        runner: Callable[..., RunResult],
        *,
        request: SignRequest | None = None,
    ):
        self.scratch = Path(scratch)
        self.request = request
        self.env, self.runner = env, runner
        self.undo: list[tuple[str, list[Any]]] = []
        self.cleanup_failures: list[str] = []
        self.tools: dict[str, dict] = {}

    def run(self, argv: Sequence[Any], *, ok_codes: tuple[int, ...] = (0,), what: str = "") -> RunResult:
        name = Path(str(argv[0])).stem
        if name not in self.tools:
            identify = getattr(self.runner, "identify", None)
            self.tools[name] = identify(name) if identify else {"path": None, "sha256": None}
        try:
            result = self.runner(argv)
        except Exception as error:  # noqa: BLE001 - a runner that cannot start a tool is a stage failure
            raise StageFailure("tool-error", f"{name} could not be run ({type(error).__name__})") from error
        if result.returncode not in ok_codes:
            detail = f"{name} exited {result.returncode}: {_shown(argv)}"
            if name in _DETAIL_OUTPUT_TOOLS:
                tail = _output_tail(result.output)
                if tail:
                    detail = f"{detail}; output: {tail}"
            raise StageFailure(what or "tool-failed", detail)
        return result

    def register_undo(self, label: str, argv: list[Any]) -> None:
        self.undo.append((label, argv))

    def cleanup(self) -> None:
        for label, argv in reversed(self.undo):
            try:
                result = self.runner(argv)
                if result.returncode != 0:
                    self.cleanup_failures.append(f"{label} exited {result.returncode}")
            except Exception as error:  # noqa: BLE001 - cleanup keeps going whatever one step does
                self.cleanup_failures.append(f"{label} raised {type(error).__name__}")
        self.undo.clear()

    def private_dir(self, path: Path) -> Path:
        path.mkdir(parents=True, exist_ok=True)
        path.chmod(0o700)
        return path

    def write_secret(self, path: Path, value: str, *, pem: bool = False) -> Path:
        try:
            data = decode_credential(value, pem=pem)
        except CredentialFormatError as error:
            raise StageFailure("credential-invalid", f"{path.name} {error}") from error
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        return path

    def correspondence(self, unsigned: Path, signed: Path, kind: str, report: Path, *, entitlements: Path | None = None) -> dict:
        argv: list[Any] = [sys.executable, "-I", CORRESPONDENCE, "--unsigned", unsigned, "--signed", signed, "--kind", kind, "--report", report]
        if entitlements is not None:
            argv += ["--entitlements", entitlements]
        result = self.runner(argv)
        try:
            document = json.loads(report.read_text())
        except (OSError, ValueError) as error:
            raise StageFailure("correspondence-failed", f"no readable correspondence report for {unsigned.name}") from error
        if result.returncode != 0 or document.get("verdict") != "PASS":
            codes = sorted({d.get("code", "?") for d in document.get("differences", []) if isinstance(d, dict)}) or [document.get("error", "no-diagnostic")]
            raise StageFailure("correspondence-failed", f"{unsigned.name}: verdict {document.get('verdict')}: {', '.join(map(str, codes))}")
        return document


def _tree_view(root: Path, exclude: Sequence[str], dest: Path) -> Path:
    """A copy of ``root`` without the excluded (root-parent-relative) subtrees, for one Task 9 comparison."""
    skip = {(root.parent / rel).as_posix() for rel in exclude}
    shutil.copytree(root, dest, symlinks=True, ignore=lambda directory, names: [n for n in names if (Path(directory) / n).as_posix() in skip])
    return dest


def _fail(code: str, detail: str, cleanup_failures: list[str] | None = None) -> Outcome:
    return Outcome(False, code, detail, {}, list(cleanup_failures or []))


def _write_blocked(request: SignRequest, failure: StageFailure) -> None:
    request.reports.mkdir(parents=True, exist_ok=True)
    record = {"schema": SCHEMA, "platform": request.platform, "stage": request.stage, "status": "BLOCKED", "code": failure.code, "detail": failure.detail}
    (request.reports / f"{request.platform}-{request.stage}-blocked.json").write_bytes(canonical_json(record))


def _write_sums(root: Path, destination: Path) -> str:
    lines = [f"{sha256_file(p)}  {p.relative_to(root).as_posix()}\n" for p in sorted(p for p in root.rglob("*") if p.is_file())]
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text("".join(lines))
    return sha256_bytes("".join(lines).encode())


def _copy_tree(source: Path, destination: Path) -> None:
    shutil.copytree(source, destination, symlinks=True)


def _boundary(request: SignRequest, stage: str, out_digest: str, *, credentials: bool) -> dict:
    return {
        "stage": stage,
        "commit": request.expected_commit,
        "descriptor_digest": sha256_file(request.descriptor_path),
        "recipe_digest": request.recipe_digest,
        "input_inventory_sha256": request.boundary["output_inventory_sha256"],
        "output_inventory_sha256": out_digest,
        "credentials": credentials,
    }


def _authorized_policy(request: SignRequest, env: dict[str, str]) -> tuple[dict, Outcome | None]:
    """The signing policy, or the refusal that stops the stage before anything is written or decoded."""
    platform, stage = request.platform, request.stage
    if (platform, stage) not in CREDENTIALS:
        return {}, _fail("bad-request", f"unknown stage {platform}/{stage}")
    try:
        descriptor = request.descriptor_path.read_bytes()
    except OSError:
        return {}, _fail("not-authorized", "the descriptor file is unreadable")
    problems = authorize(env, sha256_bytes(descriptor), request.expected_commit)
    policy, policy_problems = signer_policy(platform, env, descriptor, request.expected_commit)
    problems += policy_problems
    if problems:
        return {}, _fail("not-authorized", "; ".join(problems))
    absent = missing_credentials(platform, stage, env)
    if absent:
        return {}, _fail("credential-missing", "missing: " + ", ".join(absent))
    malformed = credential_format_errors(platform, env)
    if malformed:
        return {}, _fail("credential-invalid", "; ".join(malformed))
    try:
        input_problems = check_stage_inputs(request)
    except (OSError, package_inputs.InventoryError) as error:
        input_problems = [f"inputs could not be read: {error}"]
    if input_problems:
        return {}, _fail("input-mismatch", "; ".join(input_problems))
    if request.output.exists() or request.scratch.exists():
        return {}, _fail("bad-request", "output and scratch must not exist")
    return policy, None


def _sign(stage_obj: Stage, policy: dict) -> tuple[dict, StageFailure | None]:
    """Run the stage's signing flow; whatever happens, undo it and remove the scratch directory."""
    request = stage_obj.request
    failure: StageFailure | None = None
    fragment: dict = {}
    try:
        request.scratch.mkdir(parents=True)
        request.scratch.chmod(0o700)
        flow = {("windows", "nested"): _windows_nested, ("windows", "outer"): _windows_outer, ("macos", "nested"): _macos_nested, ("macos", "outer"): _macos_outer}
        fragment = flow[(request.platform, request.stage)](stage_obj, policy)
        fragment["tools"] = dict(sorted(stage_obj.tools.items()))
    except StageFailure as error:
        failure = error
    except Exception as error:  # noqa: BLE001 - unexpected is still a failure that must clean up
        failure = StageFailure("internal-error", f"{type(error).__name__} while signing")
    finally:
        stage_obj.cleanup()
        _remove_tree(request.scratch, stage_obj)
    if stage_obj.cleanup_failures and failure is None:
        failure = StageFailure("cleanup-failed", "; ".join(stage_obj.cleanup_failures))
    return fragment, failure


def _record_stage(request: SignRequest, env: dict[str, str], fragment: dict) -> StageFailure | None:
    """Complete the stage's fragment and write it with the checksums of the output."""
    platform, stage = request.platform, request.stage
    try:
        digest = inventory_digest(request.output)
        fragment["boundary"] = _boundary(request, f"sign-{stage}", digest, credentials=True)
        fragment["platform"], fragment["stage"] = platform, f"sign-{stage}"
        # What this credentialed job itself saw; the bundle's context is built from these, never from the gate job.
        fragment["context"] = {
            "event_name": env.get("GITHUB_EVENT_NAME", ""),
            "pull_request": bool(env.get("GITHUB_HEAD_REF") or env.get("GITHUB_BASE_REF")),
            "environment": env.get("VELES_SIGNING_ENVIRONMENT", ""),
            "ref": env.get("GITHUB_REF", ""),
            "sha": env.get("GITHUB_SHA", ""),
            "actor": env.get("GITHUB_ACTOR", ""),
            "triggering_actor": env.get("GITHUB_TRIGGERING_ACTOR", ""),
            "run_id": env.get("GITHUB_RUN_ID", ""),
        }
        request.reports.mkdir(parents=True, exist_ok=True)
        fragment["sums_sha256"] = _write_sums(request.output, request.reports / "SHA256SUMS")
        (request.reports / f"{platform}-{stage}.json").write_bytes(canonical_json(fragment))
    except (OSError, package_inputs.InventoryError, StageFailure) as error:
        return StageFailure("report-failed", str(error))
    return None


def _discard_stage(stage_obj: Stage, failure: StageFailure, *, reports_existed: bool) -> None:
    """Nothing of a failed run survives except the BLOCKED marker."""
    request = stage_obj.request
    _remove_tree(request.output, stage_obj)
    if not reports_existed:
        _remove_tree(request.reports, stage_obj)
    else:
        for name in ("SHA256SUMS", f"{request.platform}-{request.stage}.json"):
            (request.reports / name).unlink(missing_ok=True)
    try:
        _write_blocked(request, failure)
    except OSError:
        pass


def run_stage(request: SignRequest, env: dict[str, str], runner: Callable[..., RunResult]) -> Outcome:
    policy, refusal = _authorized_policy(request, env)
    if refusal is not None:
        return refusal
    reports_existed = request.reports.exists()
    stage_obj = Stage(request.scratch, env, runner, request=request)
    fragment, failure = _sign(stage_obj, policy)
    if failure is None:
        failure = _record_stage(request, env, fragment)
    if failure is not None:
        _discard_stage(stage_obj, failure, reports_existed=reports_existed)
        return _fail(failure.code, failure.detail, stage_obj.cleanup_failures)
    return Outcome(True, "", "", fragment, [])


def _remove_tree(path: Path, stage_obj: Stage) -> None:
    if not path.exists() and not path.is_symlink():
        return

    def onexc(function, target, error):  # noqa: ANN001
        try:
            os.chmod(target, 0o700)
            function(target)
        except OSError:
            stage_obj.cleanup_failures.append(f"could not remove {Path(target).name}")

    shutil.rmtree(path, onexc=onexc)


# -- Windows ------------------------------------------------------------------


def _windows_store(stage: Stage, policy: dict) -> tuple[str, dict]:
    """Import the signing certificate into an ephemeral per-user store entry; returns its thumbprint and trust record.

    The imported leaf certificate is exported (DER) and must (a) have the configured SHA-1 thumbprint and
    (b) hash, by SHA-256 of the DER, to the approved publisher fingerprint - the identity the engine
    authorizes at runtime. Nothing is signed with a certificate that fails either check.

    With ``VELES_WIN_TRUST_SELF_SIGNED=1`` (the owner decision of 2026-11-08) the supplied root
    certificate is imported as an explicit, recorded trust anchor for the verification step and removed
    again by the stage undo. That is what lets a self-signed leaf pass ``signtool verify /pa``; the leaf
    fingerprint, timestamp and correspondence checks are unchanged, and the report records
    ``public_trust: false``.
    """
    thumb = stage.env["VELES_WIN_CERT_SHA1"]
    keydir = stage.private_dir(stage.scratch / "keys")
    pfx = stage.write_secret(keydir / "release.pfx", stage.env["VELES_WIN_PFX_BASE64"])
    # Registered before the import: a failed import may still have left material behind.
    stage.register_undo("certutil -delstore", ["certutil", "-user", "-delstore", "My", EnvRef("VELES_WIN_CERT_SHA1")])
    stage.run(["certutil", "-user", "-p", EnvRef("VELES_WIN_PFX_PASSWORD"), "-importPFX", pfx, "NoRoot"], what="credential-import-failed")
    pfx.unlink()
    listing = stage.run(["certutil", "-user", "-store", "My", EnvRef("VELES_WIN_CERT_SHA1")], what="credential-import-failed")
    if thumb.lower() not in re.sub(r"\s", "", listing.output).lower():
        raise StageFailure("credential-import-failed", "the imported certificate does not have the configured thumbprint")
    leaf = keydir / "leaf.cer"
    stage.run(["certutil", "-user", "-store", "My", EnvRef("VELES_WIN_CERT_SHA1"), leaf], what="credential-import-failed")
    try:
        der = leaf.read_bytes()
    except OSError:
        der = b""
    leaf.unlink(missing_ok=True)
    if not der or hashlib.sha1(der).hexdigest().lower() != thumb.lower():
        raise StageFailure("credential-import-failed", "the exported leaf certificate is not the one with the configured thumbprint")
    if f"sha256:{sha256_bytes(der)}" != policy["publisher"]:
        raise StageFailure("credential-import-failed", "the signing certificate does not hash to the approved publisher fingerprint")
    trust = {"mode": "os-store", "public_trust": True, "anchor_sha256": None}
    if stage.env.get("VELES_WIN_TRUST_SELF_SIGNED") == "1":
        try:
            # One decoder for both the recorded anchor and the written file: base64 (single-line or
            # wrapped) or one PEM certificate. A PEM value is stored and hashed as its DER body, so
            # trust_anchor_sha256 does not depend on which encoding the operator supplied.
            root_der = decode_credential(stage.env["VELES_WIN_ROOT_CER_BASE64"], pem=True)
        except CredentialFormatError as error:
            raise StageFailure("credential-import-failed", f"the self-signed root certificate {error}") from error
        anchor_sha256 = sha256_bytes(root_der)
        anchor_sha1 = hashlib.sha1(root_der).hexdigest()
        root = stage.write_secret(keydir / "root.cer", stage.env["VELES_WIN_ROOT_CER_BASE64"], pem=True)
        stage.register_undo("certutil -delstore Root", ["certutil", "-delstore", "Root", anchor_sha1])
        stage.run(["certutil", "-addstore", "-f", "Root", root], what="credential-import-failed")
        trust = {"mode": "self-signed", "public_trust": False, "anchor_sha256": anchor_sha256}
    return thumb, trust


def _trust_fields(trust: dict) -> dict:
    """The trust record every Windows signature carries into the report."""
    return {
        "public_trust": trust["public_trust"],
        "trust_mode": trust["mode"],
        "trust_anchor_sha256": trust["anchor_sha256"],
    }


def _signtool_sign(stage: Stage, target: Path) -> None:
    stage.run(
        [
            "signtool", "sign", "/fd", "sha256", "/td", "sha256",
            "/tr", EnvRef("VELES_WIN_TIMESTAMP_URL"), "/sha1", EnvRef("VELES_WIN_CERT_SHA1"), target,
        ],
        what="sign-failed",
    )  # fmt: skip


def parse_signtool_verify(output: str) -> dict:
    """Leaf signer name and timestamp presence from ``signtool verify /pa /v`` text (format unverified)."""
    chain = output.split("Signing Certificate Chain:", 1)[-1] if "Signing Certificate Chain:" in output else ""
    for stop in ("The signature is timestamped", "Timestamp Verified by", "Successfully verified"):
        chain = chain.split(stop, 1)[0]
    names = re.findall(r"Issued to:\s*(.+)", chain)
    leaf = re.findall(r"SHA1 hash:\s*([0-9A-Fa-f]{40})\b", chain)
    return {
        "identity": names[-1].strip() if names else None,
        "leaf_sha1": leaf[-1].lower() if leaf else None,
        "timestamped": "The signature is timestamped" in output,
    }


def _signtool_verify(stage: Stage, target: Path, policy: dict) -> dict:
    result = stage.run(["signtool", "verify", "/pa", "/v", target], what="signature-unverified")
    parsed = parse_signtool_verify(result.output)
    # The display name ("Issued to") is a label. Authorization is the leaf certificate: the file's leaf must be
    # the store certificate whose DER was checked against the approved fingerprint (_windows_store).
    if parsed["leaf_sha1"] is None or parsed["leaf_sha1"] != stage.env["VELES_WIN_CERT_SHA1"].lower():
        raise StageFailure("signature-unverified", f"{target.name}: not signed by the approved publisher certificate")
    if not parsed["timestamped"]:
        raise StageFailure("signature-unverified", f"{target.name}: no trusted timestamp")
    return {"verified": True, "timestamped": True, "identity": policy["publisher"]}


def _windows_nested(stage: Stage, policy: dict) -> dict:
    request = stage.request
    _, trust = _windows_store(stage, policy)
    _copy_tree(request.inputs, request.output)
    out, pre = request.output, request.scratch / "pre"
    pre.mkdir()
    signatures: dict[str, dict] = {}
    descriptor = (request.inputs / WIN_PACKAGE / "descriptor.json").read_bytes()

    for component in COMPONENTS["windows"]:
        if component.role == SEALED_AFTER["windows"]:
            canonical = _parse_engine_inventory((request.inputs / WIN_PACKAGE / "inventory.json").read_bytes())
            sealed = sealed_inventory_bytes(canonical, payload_view("windows", out))
            (out / WIN_PACKAGE / "sealed-inventory.json").write_bytes(sealed)
            image = (request.inputs / component.path).read_bytes()
            (pre / "engine.exe").write_bytes(seal_carrier(image, sealed, descriptor, embedded=True))
            shutil.copy2(pre / "engine.exe", out / component.path)
            seal = {"status": "sealed", "sealed_inventory_sha256": sha256_bytes(sealed), "carrier_sha256": sha256_file(pre / "engine.exe")}
        else:
            shutil.copy2(out / component.path, pre / f"{component.role}.exe")
        _signtool_sign(stage, out / component.path)
        signatures[component.role] = _signtool_verify(stage, out / component.path, policy)
        signatures[component.role].update(_trust_fields(trust))

    components = []
    for component in COMPONENTS["windows"]:
        unsigned = pre / f"{component.role}.exe"
        report = request.reports / f"corr-windows-{component.role}.json"
        request.reports.mkdir(parents=True, exist_ok=True)
        stage.correspondence(unsigned, out / component.path, "pe", report)
        components.append(
            {
                "path": component.path,
                "role": component.role,
                "kind": "pe",
                "unsigned_sha256": sha256_file(unsigned),
                "signed_sha256": sha256_file(out / component.path),
                "signature": signatures[component.role],
                "correspondence": {"report": report.name, "verdict": "PASS"},
            }
        )
    return {"components": components, "seal": seal, "policy": policy}


def _extract_inventory(root: Path) -> dict[str, str]:
    return {p.relative_to(root).as_posix(): sha256_file(p) for p in sorted(root.rglob("*")) if p.is_file()}


def _windows_outer(stage: Stage, policy: dict) -> dict:
    request = stage.request
    _, trust = _windows_store(stage, policy)
    _copy_tree(request.inputs, request.output)
    out = request.output
    setup = out / SETUP_NAME
    pre = request.scratch / "pre"
    pre.mkdir()
    shutil.copy2(setup, pre / SETUP_NAME)
    pre_sha = sha256_file(setup)
    _signtool_sign(stage, setup)
    signature = _signtool_verify(stage, setup, policy)
    signature.update(_trust_fields(trust))
    post_sha = sha256_file(setup)
    request.reports.mkdir(parents=True, exist_ok=True)
    report = request.reports / "corr-windows-setup.json"
    # The assembled setup is compared immediately before/after ITS OWN signature, as a PE. Its
    # compressed payload is never compared with the earlier unsigned container.
    stage.correspondence(pre / SETUP_NAME, setup, "pe", report)

    extract = stage.private_dir(request.scratch / "extract")
    stage.run(["7z", "x", "-y", f"-o{extract}", setup], what="extract-failed")
    extracted_package = extract / "$PLUGINSDIR" / "package"
    expected = _extract_inventory(out / WIN_PACKAGE)
    expected["payload/maintenance/uninstall.exe"] = sha256_file(out / UNINSTALLER)
    actual = _extract_inventory(extracted_package) if extracted_package.is_dir() else {}
    if actual != expected:
        differing = sorted({k for k in expected.keys() | actual.keys() if expected.get(k) != actual.get(k)})
        raise StageFailure("nested-hash-mismatch", "extracted payload differs from the signed inputs: " + ", ".join(differing[:8]))
    return {
        "containers": [
            {
                "path": SETUP_NAME,
                "kind": "nsis-setup",
                "pre_sign_sha256": pre_sha,
                "post_sign_sha256": post_sha,
                "signature": signature,
                "correspondence": {"report": report.name, "verdict": "PASS"},
                "nested_hashes_match": True,
                "nested_inventory_sha256": sha256_bytes(canonical_json(expected)),
            }
        ],
        "policy": policy,
    }


# -- macOS --------------------------------------------------------------------


def _keychain_search_list(stage: Stage) -> list[str]:
    """The user keychain search list, in order, as ``security list-keychains -d user`` prints it.

    The tool prints exactly one double-quoted path per line, indented. Only the first and last
    characters (the quote pair) are removed; everything between them is the path verbatim. Apple's
    ``display_name`` does not escape an interior quote, so a path that contains one stays intact
    rather than being refused (the format is ambiguous for such a path, and guessing is worse).
    Any other shape is refused rather than guessed at: the list is put back exactly, so an entry
    the parse invented would be a change to the user's state.
    """
    output = stage.run(["security", "list-keychains", "-d", "user"], what="credential-import-failed").output
    entries = []
    for line in output.splitlines():
        entry = line.strip()
        if not entry:
            continue
        if len(entry) < 3 or not entry.startswith('"') or not entry.endswith('"'):
            raise StageFailure(
                "credential-import-failed",
                "security list-keychains printed a line that is not one quoted keychain path",
            )
        entries.append(entry[1:-1])
    return entries


def _macos_keychain(stage: Stage) -> Path:
    keydir = stage.private_dir(stage.scratch / "keys")
    p12 = stage.write_secret(keydir / "release.p12", stage.env["VELES_MAC_P12_BASE64"])
    keychain = keydir / "veles-signing.keychain-db"
    password = secrets.token_hex(24)  # protects only this throwaway keychain
    stage.register_undo("security delete-keychain", ["security", "delete-keychain", keychain])
    stage.run(["security", "create-keychain", "-p", password, keychain], what="credential-import-failed")
    stage.run(["security", "set-keychain-settings", "-lut", "3600", keychain], what="credential-import-failed")
    stage.run(["security", "unlock-keychain", "-p", password, keychain], what="credential-import-failed")
    stage.run(
        ["security", "import", p12, "-k", keychain, "-P", EnvRef("VELES_MAC_P12_PASSWORD"), "-T", "/usr/bin/codesign", "-f", "pkcs12"],
        what="credential-import-failed",
    )
    p12.unlink()
    stage.run(["security", "set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", password, keychain], what="credential-import-failed")
    # ``codesign --keychain`` does not make an identity resolvable by itself: codesign resolves
    # identities through the user keychain search list, so the ephemeral keychain must be in that
    # list before the first sign. The previous list is restored exactly, in order - registered
    # BEFORE the write, so a setter that changes state and then fails is still undone.
    previous = _keychain_search_list(stage)
    if not previous:
        # ``security list-keychains -d user -s`` with no filenames is not a reliable way to put an
        # empty list back, and naming a default would fabricate an entry the user did not have.
        # An empty user search list is a signing environment in which no identity resolves: refuse
        # it, after the keychain-creation undo runs, rather than guess.
        raise StageFailure(
            "credential-import-failed",
            "the user keychain search list is empty; the signing keychain cannot be added to and restored from it",
        )
    # Registered after the delete undo: cleanup runs undo in reverse order, so the search list is
    # restored before the keychain it names is deleted.
    stage.register_undo("security list-keychains restore", ["security", "list-keychains", "-d", "user", "-s", *previous])
    stage.run(["security", "list-keychains", "-d", "user", "-s", keychain, *previous], what="credential-import-failed")
    return keychain


def parse_codesign_display(output: str) -> dict:
    """Facts from ``codesign -dvv`` text (format unverified against a real macOS)."""
    flags = re.search(r"flags=0x[0-9a-fA-F]+\(([^)]*)\)", output)
    authorities = re.findall(r"^Authority=(.+)$", output, re.M)
    team = re.search(r"^TeamIdentifier=(.+)$", output, re.M)
    return {
        "hardened_runtime": bool(flags and "runtime" in flags.group(1).split(",")),
        "authority": authorities[0].strip() if authorities else None,
        "timestamped": re.search(r"^Timestamp=.+$", output, re.M) is not None,
        "team_id": team.group(1).strip() if team else None,
    }


def _leaf_certificate_sha256(stage: Stage, target: Path, scratch: Path) -> str:
    """SHA-256 of the leaf certificate DER, exactly what a macOS publisher pin names."""
    prefix = scratch / "leaf"
    # The prefix must be attached with ``=``: a detached argument is parsed as a path to display.
    stage.run(["codesign", "-d", f"--extract-certificates={prefix}", target], what="signature-unverified")
    leaf = Path(f"{prefix}0")
    if not leaf.is_file():
        raise StageFailure("signature-unverified", f"{target.name}: codesign did not extract a leaf certificate")
    try:
        return f"sha256:{sha256_file(leaf)}"
    finally:
        leaf.unlink(missing_ok=True)


def _self_signed_evidence(stage: Stage, target: Path, policy: dict, display: dict) -> dict:
    observed = _leaf_certificate_sha256(stage, target, stage.private_dir(stage.scratch / "certs"))
    if observed != policy.get("publisher"):
        raise StageFailure("signature-unverified", f"{target.name}: leaf certificate is not the approved publisher")
    return {
        "verified": True,
        "timestamped": display["timestamped"],
        "identity": display["authority"],
        "team_id": display["team_id"],
        "public_trust": False,
        "trust_mode": "self-signed",
        "publisher": observed,
    }


def _developer_id_evidence(target: Path, policy: dict, display: dict) -> dict:
    if display["team_id"] != policy["team_id"]:
        raise StageFailure("signature-unverified", f"{target.name}: not signed by the approved team")
    if not display["timestamped"]:
        raise StageFailure("signature-unverified", f"{target.name}: no secure timestamp")
    return {
        "verified": True,
        "timestamped": True,
        "identity": display["authority"],
        "team_id": display["team_id"],
        "public_trust": True,
        "trust_mode": "os-store",
    }


def _signed_entitlements_sha256(stage: Stage, target: Path) -> str:
    """The digest of the entitlements in the signature, which must be the ones of ``Host.entitlements``."""
    shown = stage.run(["codesign", "-d", "--entitlements", ":-", target], what="signature-unverified").output
    start = shown.find("<?xml")
    try:
        observed = plistlib.loads(shown[start:].encode()) if start >= 0 else None
    except (plistlib.InvalidFileException, ValueError, Exception):  # noqa: BLE001 - any parse failure is a mismatch
        observed = None
    expected = plistlib.loads(HOST_ENTITLEMENTS.read_bytes())
    if observed != expected:
        raise StageFailure("entitlements-mismatch", f"{target.name}: signed entitlements differ from Host.entitlements")
    return entitlements_digest(observed)


def _codesign_check(stage: Stage, target: Path, policy: dict, *, runtime: bool, entitlements: bool = False) -> dict:
    stage.run(["codesign", "--verify", "--strict", "--verbose=2", target], what="signature-unverified")
    display = parse_codesign_display(stage.run(["codesign", "-dvv", target], what="signature-unverified").output)
    if display["authority"] != policy["identity"]:
        raise StageFailure("signature-unverified", f"{target.name}: not signed by the approved identity")
    if policy.get("trust_mode") == "self-signed":
        evidence = _self_signed_evidence(stage, target, policy, display)
    else:
        evidence = _developer_id_evidence(target, policy, display)
    if runtime:
        if not display["hardened_runtime"]:
            raise StageFailure("signature-unverified", f"{target.name}: hardened runtime is not enabled")
        evidence["hardened_runtime"] = True
    if entitlements:
        evidence["entitlements_sha256"] = _signed_entitlements_sha256(stage, target)
    return evidence


def _codesign(
    stage: Stage, target: Path, keychain: Path, *, runtime: bool, entitlements: bool = False, timestamp: bool = True
) -> None:
    argv: list[Any] = ["codesign", "--force"]
    if timestamp:
        argv += ["--timestamp"]
    if runtime:
        argv += ["--options", "runtime"]
    argv += ["--sign", EnvRef("VELES_MAC_IDENTITY"), "--keychain", keychain]
    if entitlements:
        argv += ["--entitlements", HOST_ENTITLEMENTS]
    stage.run([*argv, target], what="sign-failed")


def _macos_nested(stage: Stage, policy: dict) -> dict:
    request = stage.request
    keychain = _macos_keychain(stage)
    _copy_tree(request.inputs, request.output)
    out = request.output
    descriptor = (request.inputs / MAC_PACKAGE / "descriptor.json").read_bytes()
    unsigned_sealed = request.scratch / "unsigned-sealed"
    signatures: dict[str, dict] = {}
    seal: dict = {}
    sealed_done = False
    for component in COMPONENTS["macos"]:
        if component.role == SEALED_AFTER["macos"] and not sealed_done:
            canonical = _parse_engine_inventory((request.inputs / MAC_PACKAGE / "inventory.json").read_bytes())
            sealed = sealed_inventory_bytes(canonical, payload_view("macos", out))
            carrier_rel = CARRIER_PATH["macos"]
            carrier = seal_carrier((request.inputs / carrier_rel).read_bytes(), sealed, descriptor, embedded=False)
            (out / MAC_PACKAGE / "sealed-inventory.json").write_bytes(sealed)
            (out / carrier_rel).write_bytes(carrier)
            # The unsigned comparison baseline is the input plus exactly these two sealing edits.
            _copy_tree(request.inputs, unsigned_sealed)
            (unsigned_sealed / MAC_PACKAGE / "sealed-inventory.json").write_bytes(sealed)
            (unsigned_sealed / carrier_rel).write_bytes(carrier)
            seal = {"status": "sealed", "sealed_inventory_sha256": sha256_bytes(sealed), "carrier_sha256": sha256_bytes(carrier)}
            sealed_done = True
        target = out / component.path
        _codesign(
            stage,
            target,
            keychain,
            runtime=True,
            entitlements=component.entitled,
            timestamp=policy.get("timestamp", True),
        )
        signatures[component.role] = _codesign_check(stage, target, policy, runtime=True, entitlements=component.role == "host")
    request.reports.mkdir(parents=True, exist_ok=True)
    components = []
    for component in COMPONENTS["macos"]:
        report = request.reports / f"corr-macos-{component.role}.json"
        policy_file = HOST_ENTITLEMENTS if component.entitled else None
        before, after = unsigned_sealed / component.path, out / component.path
        if component.exclude:
            view = request.scratch / f"view-{component.role}"
            before = _tree_view(before, component.exclude, view / "unsigned" / before.name)
            after = _tree_view(after, component.exclude, view / "signed" / after.name)
        document = stage.correspondence(before, after, component.kind, report, entitlements=policy_file)
        keys = ("unsigned_sha256", "signed_sha256") if component.kind == "macho" else ("unsigned_inventory_sha256", "signed_inventory_sha256")
        components.append(
            {
                "path": component.path,
                "role": component.role,
                "kind": component.kind,
                "unsigned_sha256": document["input_hashes"][keys[0]],
                "signed_sha256": document["input_hashes"][keys[1]],
                "signature": signatures[component.role],
                "correspondence": {"report": report.name, "verdict": "PASS"},
            }
        )
    return {"components": components, "seal": seal, "policy": policy}


def _notary_args(key: Path) -> list[Any]:
    return ["--key", key, "--key-id", EnvRef("VELES_NOTARY_KEY_ID"), "--issuer", EnvRef("VELES_NOTARY_ISSUER")]


def _mount(stage: Stage, image: Path, mountpoint: Path) -> Path:
    mountpoint.mkdir(parents=True)
    stage.register_undo(f"hdiutil detach {mountpoint.name}", ["hdiutil", "detach", mountpoint])
    stage.run(["hdiutil", "attach", "-readonly", "-nobrowse", "-noverify", "-mountpoint", mountpoint, image], what="mount-failed")
    return mountpoint


def _notarize(stage: Stage, dmg: Path, app: Path, key: Path) -> dict:
    """Notarize and staple the signed disk image, and let Gatekeeper judge it and the app inside."""
    submit = stage.run(["xcrun", "notarytool", "submit", dmg, *_notary_args(key), "--wait", "--output-format", "json"], what="notarization-failed")
    submitted = _json_object(submit.output)
    if submitted.get("status") != "Accepted" or not submitted.get("id"):
        raise StageFailure("notarization-failed", f"notary status is {submitted.get('status')!r}, not Accepted")
    log = stage.run(["xcrun", "notarytool", "log", str(submitted["id"]), *_notary_args(key)], what="notarization-failed")
    notary_log = _json_object(log.output)
    if notary_log.get("status") != "Accepted" or notary_log.get("issues"):
        raise StageFailure("notarization-failed", "the notary log is not a clean Accepted result")
    stage.run(["xcrun", "stapler", "staple", dmg], what="staple-failed")
    stage.run(["xcrun", "stapler", "validate", dmg], what="staple-failed")
    assessed = stage.run(["spctl", "--assess", "--type", "open", "--context", "context:primary-signature", "-vv", dmg], what="gatekeeper-rejected")
    app_assessed = stage.run(["spctl", "--assess", "--type", "exec", "-vv", app], what="gatekeeper-rejected")
    for text in (assessed.output, app_assessed.output):
        if "accepted" not in text or "Notarized Developer ID" not in text:
            raise StageFailure("gatekeeper-rejected", "Gatekeeper did not accept a notarized Developer ID result")
    return {
        "notarization": {"status": submitted["status"], "submission_id": str(submitted["id"]), "log_sha256": sha256_bytes(log.output.encode())},
        "staple": {"validated": True},
        "gatekeeper": {"accepted": True, "claimed": True},
        "inner_app_gatekeeper": {"accepted": True, "claimed": True},
    }


def _macos_outer(stage: Stage, policy: dict) -> dict:
    request = stage.request
    keychain = _macos_keychain(stage)
    self_signed = policy.get("trust_mode") == "self-signed"
    if not self_signed:
        notary_dir = stage.private_dir(request.scratch / "notary")
        key = stage.write_secret(notary_dir / "AuthKey.p8", stage.env["VELES_NOTARY_KEY_BASE64"])
    _copy_tree(request.inputs, request.output)
    out = request.output
    dmg = out / DMG_NAME
    pre = request.scratch / "pre"
    pre.mkdir()
    pre_dmg = pre / DMG_NAME
    shutil.copy2(dmg, pre_dmg)
    pre_sha = sha256_file(dmg)
    app_inventory = package_inputs.build_inventory(out / APP)
    # What is about to be signed must contain exactly the signed application tree.
    pre_mount = _mount(stage, pre_dmg, request.scratch / "mnt-pre")
    if _tree_digest(pre_mount / APP) != app_inventory["inventory_sha256"] or _extra_entries(pre_mount, {APP}):
        raise StageFailure("dmg-contents-mismatch", "the disk image does not contain exactly the signed installer app")

    sign_argv: list[Any] = ["codesign", "--force"]
    if not self_signed:
        sign_argv += ["--timestamp"]
    sign_argv += ["--sign", EnvRef("VELES_MAC_IDENTITY"), "--keychain", keychain, dmg]
    stage.run(sign_argv, what="sign-failed")

    if self_signed:
        # Notarization, stapling and Gatekeeper are not available for a self-signed
        # leaf. They are recorded as not attempted and not claimed, never as passed.
        verdicts = {
            "notarization": {"status": "not-attempted"},
            "staple": {"validated": False},
            "gatekeeper": {"accepted": False, "claimed": False},
            "inner_app_gatekeeper": {"accepted": False, "claimed": False},
        }
    else:
        verdicts = _notarize(stage, dmg, out / APP, key)

    signature = _codesign_check(stage, dmg, policy, runtime=False)
    post_mount = _mount(stage, dmg, request.scratch / "mnt-post")
    request.reports.mkdir(parents=True, exist_ok=True)
    report = request.reports / "corr-macos-dmg-contents.json"
    # DMG: extract the payload and compare it as a tree (Task 9 does not parse containers).
    stage.correspondence(pre_mount, post_mount, "tree", report)
    return {
        "containers": [
            {
                "path": DMG_NAME,
                "kind": "dmg",
                "pre_sign_sha256": pre_sha,
                "post_sign_sha256": sha256_file(dmg),
                "signature": signature,
                **verdicts,
                "contents_match": True,
                "correspondence": {"report": report.name, "verdict": "PASS"},
            }
        ],
        "policy": policy,
    }


def _tree_digest(path: Path) -> str:
    try:
        return inventory_digest(path)
    except (OSError, package_inputs.InventoryError):
        return ""


def _extra_entries(mount: Path, allowed: set[str]) -> list[str]:
    return sorted(p.name for p in mount.iterdir() if p.name not in allowed)


def _json_object(text: str) -> dict:
    start = text.find("{")
    try:
        value = json.loads(text[start:]) if start >= 0 else {}
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


# ---------------------------------------------------------------------------
# Jobs without credentials: verify unsigned inputs, assemble containers
# ---------------------------------------------------------------------------


def tools_lock() -> dict:
    """The reviewed tool-identity lock of the commit being released (tests substitute a synthetic one)."""
    return release_config.load_lock()


def tool_observation_problems(target: str, observation: Any) -> list[str]:
    """Why this observed build-tool inventory may not stand behind a ``target`` release (empty: it matches).

    There is no warning mode: a missing, mismatched or unresolved compiler/SDK identity (the Windows MSVC and SDK
    identities are recorded as ``required_unresolved`` until the owner supplies them) blocks.
    """
    if not isinstance(observation, dict):
        return ["tool observation is not an object"]
    try:
        problems = release_config.validate_tools(tools_lock(), observation)
    except (OSError, ValueError) as error:
        return [f"tool lock is unreadable: {error}"]
    if observation.get("target") != target:
        problems.append(f"tool observation is for {observation.get('target')!r}, not {target!r}")
    return problems


def _load_provenance(path: Path) -> dict:
    record = load_json(path)
    if (
        set(record) != {"schema", "source_commit", "descriptor_digest", "a_inventory_sha256", "b_inventory_sha256", "tool_observation"}
        or record["schema"] != SCHEMA
    ):
        raise ValueError("provenance shape")
    return record


def _ab_problem(report: Any, first: Any, second: Any) -> str | None:
    """Why the producer's A/B report does not prove two equal independent builds."""
    if (
        not isinstance(report, dict)
        or set(report) != {"schema", "verdict", "differences", "input_hashes"}
        or report.get("schema") != SCHEMA
        or report.get("verdict") != "PASS"
        or report.get("differences")
        or report.get("input_hashes") != {"first": first, "second": second}
    ):
        return "the producer's A/B report is not a PASS over the claimed independent builds"
    if not (SHA256_RE.match(str(first)) and SHA256_RE.match(str(second))) or first != second:
        return "the producer's independent unsigned builds A and B differ"
    return None


def compare_trees(first: dict, second: dict, target: str) -> dict:
    """The gate's own comparison of the inventories of two separately built trees."""
    differences = package_inputs.compare_inventories(first, second)
    if not (first["entries"] and second["entries"]):
        differences.append({"code": "empty-build", "path": "."})
    return {
        "schema": SCHEMA,
        "target": target,
        "verdict": "FAIL" if differences else "PASS",
        "differences": differences,
        "input_hashes": {"first": first["inventory_sha256"], "second": second["inventory_sha256"]},
    }


def _difference_lines(comparison: dict) -> list[str]:
    return [f"{d['code']} {d['path']}" for d in comparison["differences"]]


def _checked_build(
    target: str, tree: Path, provenance: Path, claims: dict[str, str]
) -> tuple[dict | None, dict | None, tuple[str, str] | None]:
    """The inventory and provenance of one build, or the ``(code, detail)`` that refuses it.

    ``claims`` is what the provenance has to say besides the inventory of ``tree`` itself.
    """
    try:
        inventory = package_inputs.build_inventory(tree)
    except (OSError, package_inputs.InputError, package_inputs.InventoryError) as error:
        return None, None, ("input-mismatch", f"the unsigned input is not a valid inventory: {error}")
    try:
        record = _load_provenance(provenance)
    except (OSError, ValueError, TypeError) as error:
        return None, None, ("provenance-invalid", f"provenance is unreadable or malformed: {error}")
    claims = claims | {"a_inventory_sha256": inventory["inventory_sha256"]}
    wrong = sorted(k for k, v in claims.items() if record.get(k) != v)
    if wrong:
        return None, None, ("provenance-invalid", "provenance disagrees with the inputs on: " + ", ".join(wrong))
    # Before any signing job can start: the tools that built these bytes must be the locked ones.
    tool_problems = tool_observation_problems(target, record["tool_observation"])
    if tool_problems:
        return None, None, ("tools-unverified", "; ".join(tool_problems[:6]))
    return inventory, record, None


def _rebuild_problem(
    target: str, tree: Path, provenance: Path, claims: dict[str, str], first: dict, reports: Path
) -> Outcome | None:
    """Why the second job's output does not prove that the first build is reproduced."""
    if not tree.is_dir() or not provenance.is_file():
        return _fail("rebuild-missing", "the second build's tree or provenance is missing")
    inventory, _, problem = _checked_build(target, tree, provenance, claims)
    if problem:
        code = problem[0] if problem[0] == "tools-unverified" else "rebuild-mismatch"
        return _fail(code, f"second build: {problem[1]}")
    comparison = compare_trees(first, inventory, target)
    (reports / f"rebuild-{target}.json").write_bytes(canonical_json(comparison))
    if comparison["differences"]:
        return _fail("rebuild-mismatch", "the second build differs: " + "; ".join(_difference_lines(comparison)[:20]))
    return None


def verify_unsigned_inputs(
    *, platform: str, tree: Path, provenance: Path, ab_report: Path, second_tree: Path, second_provenance: Path,
    descriptor_path: Path, env: dict[str, str], expected_commit: str, recipe: str, output: Path, reports: Path,
) -> Outcome:  # fmt: skip
    """Job 1: A/B provenance, A/B report, payload hashes and the second build. Runs with no credential.

    The producer built its two independent slots in the same run and published only the chosen slot A
    tree, the provenance naming both inventories and its own A/B comparison. This job checks that the
    tree is exactly the A inventory the provenance claims, that the producer's report is a PASS over A
    and B, and that B claims the same inventory as A. A second job on its own runner builds the same
    commit again: this job lists both trees itself and compares them, so no report of a producer stands
    in for that. Anything that does not line up is a blocker before a key is touched.
    """
    if ALL_CREDENTIAL_NAMES & {k for k, v in env.items() if v}:
        return _fail("credentials-present", "the input-verification job must not hold signing credentials")
    try:
        descriptor = descriptor_path.read_bytes()
    except OSError:
        return _fail("not-authorized", "the descriptor file is unreadable")
    problems = authorize(env, sha256_bytes(descriptor), expected_commit, credentialed=False)
    if problems:
        return _fail("not-authorized", "; ".join(problems))
    if output.exists():
        return _fail("bad-request", "output must not exist")
    reports.mkdir(parents=True, exist_ok=True)
    target = PLATFORM_TARGET[platform]
    try:
        report = load_json(ab_report)
    except (OSError, ValueError):
        return _fail("ab-mismatch", "the producer's A/B report is missing or unreadable")
    (reports / f"ab-{target}.json").write_bytes(canonical_json(report))
    claims = {"source_commit": expected_commit, "descriptor_digest": sha256_bytes(descriptor)}
    inventory, record, problem = _checked_build(target, tree, provenance, claims)
    if problem:
        return _fail(*problem)
    first, second = record["a_inventory_sha256"], record["b_inventory_sha256"]
    ab_problem = _ab_problem(report, first, second)
    if ab_problem:
        return _fail("ab-mismatch", ab_problem)
    (reports / f"tools-{target}.json").write_bytes(canonical_json(record["tool_observation"]))
    request = SignRequest(platform, "nested", tree, output, Path("."), reports, expected_commit, descriptor_path, {}, recipe)
    request.boundary = {
        "stage": "verify-inputs",
        "commit": expected_commit,
        "descriptor_digest": sha256_bytes(descriptor),
        "recipe_digest": recipe,
        "input_inventory_sha256": first,
        "output_inventory_sha256": first,
        "credentials": False,
    }
    structural = check_stage_inputs(request)
    if structural:
        return _fail("input-mismatch", "; ".join(structural))
    refused = _rebuild_problem(target, second_tree, second_provenance, claims, inventory, reports)
    if refused:
        return refused
    _copy_tree(tree, output)  # the already-built A bytes, unchanged; nothing is rebuilt
    boundary = dict(request.boundary, stage="verify-inputs")
    fragment = {
        "platform": platform,
        "stage": "verify-inputs",
        "boundary": boundary,
        "ab_report": f"ab-{target}.json",
        "rebuild_report": f"rebuild-{target}.json",
        "tool_observation": f"tools-{target}.json",
        "a_inventory_sha256": first,
        "b_inventory_sha256": second,
    }
    (reports / f"{platform}-verify-inputs.json").write_bytes(canonical_json(fragment))
    return Outcome(True, "", "", fragment)


# ---------------------------------------------------------------------------
# Containers: the one implementation of setup.exe / DMG construction
# ---------------------------------------------------------------------------


def windows_channel_defines(channel: str) -> list[str]:
    """The NSIS ``/D`` argument that selects the install identity for ``channel``.

    The recipe defaults to production when no define is passed; the debug packager passes
    ``fixture`` explicitly so the fixture installer and its generated uninstaller use the isolated
    ``NativeBridgeFixture`` root, display name and Installed Apps key.
    """
    if channel not in ("production", "fixture"):
        raise StageFailure("bad-request", f"unknown installer channel {channel!r}")
    return [f"/DCHANNEL={channel}"]


def build_windows_container(
    *, output: Path, package: Path, uninstaller: Path, tool: str, channel: str, stage: Stage
) -> Path:
    """Build ``setup.exe`` from a package directory with the pinned NSIS recipe.

    No signing happens here: the release assembly passes the production identity and the debug
    packaging passes the fixture identity. The NSIS pin and command line are otherwise identical.
    """
    if not tool:
        raise StageFailure("tool-missing", "NSIS_PATH is not set")
    defines = windows_channel_defines(channel)
    version = stage.run([tool, "/VERSION"], what="tool-pin-mismatch").output.strip()
    if version != "v3.08":
        raise StageFailure("tool-pin-mismatch", f"makensis reports {version!r}, not the pinned v3.08")
    number = _descriptor_version(package / "descriptor.json")
    produced = output / SETUP_NAME
    stage.run(
        [tool, "/NOCD", *defines, f"/DVERSION={number}", f"/DINPUT_DIR={package}", f"/DOUTFILE={produced}",
         f"/DUNINSTALLER_SIGNED={uninstaller}", NSIS_RECIPE],
        what="assemble-failed",
    )  # fmt: skip
    if not produced.is_file():
        raise StageFailure("assemble-failed", f"{produced.name} was not produced")
    return produced


def stage_macos_app(*, app: Path, staging: Path) -> Path:
    """Copy the installer bundle into a fresh DMG root outside the input tree.

    Returns the **enclosing** DMG root (the ``hdiutil -srcfolder`` argument), never the ``.app``
    itself: the volume must contain the installer app at its root.
    """
    staging.parent.mkdir(parents=True, exist_ok=True)
    staging.mkdir()
    _copy_tree(app, staging / APP)
    return staging


def build_macos_disk_image(*, staging: Path, output: Path, stage: Stage) -> Path:
    """Build the UDZO disk image from an already-staged ``dmg-root`` directory."""
    produced = output / DMG_NAME
    stage.run(
        ["hdiutil", "create", "-srcfolder", staging, "-volname", "Veles Bridge Installer",
         "-fs", "HFS+", "-format", "UDZO", "-ov", produced],
        what="assemble-failed",
    )  # fmt: skip
    if not produced.is_file():
        raise StageFailure("assemble-failed", f"{produced.name} was not produced")
    return produced


def ad_hoc_sign_macos(
    root: Path,
    stage: Stage,
    *,
    after_payload: Callable[[], None] | None = None,
) -> list[str]:
    """Ad-hoc sign the staged installer bundle inside-out (no identity, no notarization).

    The order is the reviewed ``COMPONENTS["macos"]`` inside-out order the release signer uses;
    an ad-hoc signature has no Team ID and is not a release identity. It exists because the arm64
    loader requires signed code. ``after_payload`` runs once the inventoried payload has been
    signed (ad-hoc signing changes its bytes, so the signed-byte inventory must be written before
    the outer bundles are sealed).
    """
    signed: list[str] = []
    payload_prefix = f"{MAC_PAYLOAD}/"
    sealed_payload = False
    for component in COMPONENTS["macos"]:
        target = Path(root) / component.path
        if component.kind == "tree":
            if not target.is_dir() or target.is_symlink():
                raise StageFailure("sign-input-missing", f"required bundle {component.path} is missing")
        elif not target.is_file():
            raise StageFailure("sign-input-missing", f"required component {component.path} is missing")
        argv: list[Any] = ["codesign", "--force", "--sign", "-"]
        if component.entitled:
            argv += ["--entitlements", str(HOST_ENTITLEMENTS)]
        argv.append(str(target))
        stage.run(argv, what="ad-hoc-sign-failed")
        signed.append(component.path)
        if after_payload is not None and not sealed_payload and not component.path.startswith(payload_prefix):
            after_payload()
            sealed_payload = True
    if after_payload is not None and not sealed_payload:
        after_payload()
    return signed


def seal_debug_package(platform: str, root: Path) -> str:
    """Write the signed-byte inventory and seal the carrier document of a debug tree.

    Ad-hoc signing (macOS) changes the inventoried payload bytes, and even an unsigned Windows
    tree needs the carrier to stop asserting the producer's empty digest placeholder. Exactly as
    the release signing stage does, the canonical ``inventory.json`` and the descriptor are left
    untouched; ``sealed-inventory.json`` describes the bytes that will ship and the carrier asserts
    that document's digest. Returns the digest.
    """
    package = root / (WIN_PACKAGE if platform == "windows" else MAC_PACKAGE)
    try:
        canonical_bytes = (package / "inventory.json").read_bytes()
        descriptor = (package / "descriptor.json").read_bytes()
        canonical = _parse_engine_inventory(canonical_bytes)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise StageFailure("seal-failed", f"the debug package is unreadable: {error}") from error
    sealed = sealed_inventory_bytes(canonical, payload_view(platform, root))
    (package / "sealed-inventory.json").write_bytes(sealed)
    if platform == "windows":
        image = package / "carrier.exe"
        try:
            data = image.read_bytes()
        except OSError as error:
            raise StageFailure("seal-failed", f"the carrier image is unreadable: {error}") from error
        image.write_bytes(seal_carrier(data, sealed, descriptor, embedded=True))
    else:
        carrier = root / CARRIER_PATH["macos"]
        try:
            data = carrier.read_bytes()
        except OSError as error:
            raise StageFailure("seal-failed", f"the carrier document is unreadable: {error}") from error
        carrier.write_bytes(seal_carrier(data, sealed, descriptor, embedded=False))
    return sha256_bytes(sealed)


def publish_symbols(source: Path | None, destination: Path) -> list[str]:
    """Copy every available symbol file below ``source`` into ``destination`` (always created)."""
    destination.mkdir(parents=True, exist_ok=True)
    published: list[str] = []
    if source is None:
        return published
    source = Path(source)
    if not source.is_dir() or source.is_symlink():
        raise StageFailure("symbols-invalid", f"{source} is not a symbol directory")
    for path in sorted(p for p in source.rglob("*") if p.is_file() and not p.is_symlink()):
        relative = path.relative_to(source)
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)
        published.append(relative.as_posix())
    return published


def _assembly_problems(request: SignRequest) -> list[str]:
    """Why the input tree and its record are not the credentialed nested-signing output for this release."""
    problems: list[str] = []
    boundary = request.boundary
    if boundary["stage"] != "sign-nested" or boundary["credentials"] is not True:
        problems.append("assembly must consume the credentialed nested-signing output")
    if boundary["commit"] != request.expected_commit:
        problems.append("boundary is for another commit")
    if boundary["descriptor_digest"] != sha256_file(request.descriptor_path):
        problems.append("boundary is for another descriptor")
    if boundary["recipe_digest"] != request.recipe_digest:
        problems.append("boundary was produced with another recipe")
    try:
        if inventory_digest(request.inputs) != boundary["output_inventory_sha256"]:
            problems.append("input tree does not match the digest recorded by the signing job")
        if recipe_digest(INSTALLER_DIR, request.platform) != request.recipe_digest:
            problems.append("the checked-out recipe is not the verified recipe")
    except (OSError, package_inputs.InventoryError, StageFailure) as error:
        problems.append(str(error))
    return problems


def _build_release_container(stage: Stage) -> StageFailure | None:
    """Copy the signed tree to the output and build the platform's container in it."""
    request = stage.request
    failure: StageFailure | None = None
    try:
        _copy_tree(request.inputs, request.output)
        if request.platform == "windows":
            build_windows_container(
                output=request.output,
                package=request.output / WIN_PACKAGE,
                uninstaller=request.output / UNINSTALLER,
                tool=stage.env.get("NSIS_PATH", ""),
                channel="production",
                stage=stage,
            )
        else:
            staging = stage_macos_app(app=request.output / APP, staging=request.scratch / "dmg-root")
            build_macos_disk_image(staging=staging, output=request.output, stage=stage)
    except StageFailure as error:
        failure = error
    except Exception as error:  # noqa: BLE001
        failure = StageFailure("internal-error", f"{type(error).__name__} while assembling")
    finally:
        if request.scratch.exists():
            _remove_tree(request.scratch, stage)
    return failure


def assemble(request: SignRequest, env: dict[str, str], runner: Callable[..., RunResult]) -> Outcome:
    """Job 3: build the container from the signed nested tree. Runs with NO credential."""
    present = sorted(name for name in ALL_CREDENTIAL_NAMES if env.get(name))
    if present:
        return _fail("credentials-present", "the assembly job must not hold signing credentials: " + ", ".join(present))
    boundary = request.boundary
    if not isinstance(boundary, dict) or set(boundary) != BOUNDARY_KEYS:
        return _fail("input-mismatch", "boundary record is missing or malformed")
    try:
        descriptor_sha = sha256_file(request.descriptor_path)
    except OSError:
        return _fail("not-authorized", "the descriptor file is unreadable")
    problems = authorize(env, descriptor_sha, request.expected_commit, credentialed=False) + _assembly_problems(request)
    if problems:
        return _fail("input-mismatch", "; ".join(problems))
    if request.output.exists():
        return _fail("bad-request", "output must not exist")
    stage = Stage(request.scratch, env, runner, request=request)
    failure = _build_release_container(stage)
    if failure is not None:
        _remove_tree(request.output, stage)
        return _fail(failure.code, failure.detail, stage.cleanup_failures)
    try:
        digest = inventory_digest(request.output)
    except package_inputs.InventoryError as error:
        _remove_tree(request.output, stage)
        return _fail("report-failed", str(error))
    fragment = {"platform": request.platform, "stage": "assemble", "tools": dict(sorted(stage.tools.items())), "boundary": _boundary(request, "assemble", digest, credentials=False)}
    request.reports.mkdir(parents=True, exist_ok=True)
    (request.reports / f"{request.platform}-assemble.json").write_bytes(canonical_json(fragment))
    return Outcome(True, "", "", fragment)


def _descriptor_version(path: Path) -> str:
    version = load_json(path).get("version", "")
    if not re.match(r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$", str(version)):
        raise StageFailure("assemble-failed", "descriptor version is not MAJOR.MINOR.PATCH")
    return str(version)


# ---------------------------------------------------------------------------
# Debug installer packaging (OTP-25 PR path): a finished fixture installer, not an input tree
# ---------------------------------------------------------------------------


def _debug_descriptor(platform: str, tree: Path) -> tuple[dict | None, str, str]:
    """The tree's fixture descriptor plus the refusal code/detail, for the debug packager."""
    package = tree / (WIN_PACKAGE if platform == "windows" else MAC_PACKAGE)
    try:
        descriptor = load_json(package / "descriptor.json")
    except (OSError, ValueError, TypeError) as error:
        return None, "input-mismatch", f"descriptor.json is unreadable: {error}"
    if not isinstance(descriptor, dict) or set(descriptor) != DESCRIPTOR_KEYS:
        return None, "fixture-required", "descriptor.json is not a strict fixture descriptor"
    if descriptor.get("channel") != FIXTURE_CHANNEL:
        return None, "fixture-required", "the debug installer must be packaged from the fixture channel"
    if descriptor.get("host_name") != FIXTURE_IDENTITY or descriptor.get("bundle_id") != FIXTURE_IDENTITY:
        return None, "fixture-required", "the debug installer must use the fixture host/bundle identity"
    if descriptor.get("target") != PLATFORM_TARGET[platform]:
        return None, "fixture-required", "the debug installer must use the fixture target of this platform"
    return descriptor, "", ""


def _debug_config_problems(platform: str, config: Path, descriptor: dict) -> list[str]:
    """Why the tree's descriptor is not the tracked fixture config's descriptor (empty: it is)."""
    try:
        value = assemble_unsigned.load_config(config)
    except ValueError as error:
        return [f"config is unreadable: {error}"]
    problems = assemble_unsigned.check_config(value, channel=FIXTURE_CHANNEL, platform=platform)
    if problems:
        return problems
    resolved = assemble_unsigned.resolve_extension_id(value["extension_id"])
    for key, expected in value.items():
        if key == "extension_id":
            expected = resolved
        if descriptor.get(key) != expected:
            problems.append(f"descriptor {key} is not the tracked fixture config's value")
    return problems


def _debug_tree_problems(platform: str, tree: Path, descriptor: dict) -> list[str]:
    """The unsigned input tree must be exactly the described package (empty: it is)."""
    package = tree / (WIN_PACKAGE if platform == "windows" else MAC_PACKAGE)
    problems: list[str] = []
    if (package / "sealed-inventory.json").exists():
        problems.append("the debug input must be the UNSIGNED tree (a sealed inventory means signed bytes)")
    try:
        inventory_bytes = (package / "inventory.json").read_bytes()
    except OSError as error:
        return [f"inventory.json is unreadable: {error}"]
    payload_id = descriptor.get("payload_id")
    if not isinstance(payload_id, str) or not SHA256_RE.match(payload_id):
        return ["the descriptor carries no sha256 payload_id"]
    if sha256_bytes(inventory_bytes) != payload_id:
        problems.append("inventory.json does not hash to the descriptor's payload_id")
    try:
        entries = _parse_engine_inventory(inventory_bytes)
    except (ValueError, KeyError, TypeError) as error:
        return problems + [f"inventory.json is unreadable: {error}"]
    problems += verify_payload(payload_view(platform, tree), entries)
    for component in COMPONENTS[platform]:
        target = tree / component.path
        present = target.is_dir() if component.kind == "tree" else target.is_file()
        if not present:
            problems.append(f"required component {component.path} is missing")
    links = [
        path.relative_to(tree).as_posix()
        for path in tree.rglob("*")
        if path.is_symlink()
    ]
    problems += [f"the input tree contains a link: {relative}" for relative in links]
    for relative in unexpected_executables(platform, tree):
        problems.append(f"unexpected executable {relative} is not part of the installer plan")
    return problems


def _debug_input_refusal(platform: str, tree: Path, config: Path, commit: str) -> Outcome | None:
    """Why the tree is not the unsigned fixture package of ``commit``, or ``None``."""
    descriptor, code, detail = _debug_descriptor(platform, tree)
    if descriptor is None:
        return _fail(code, detail)
    if descriptor.get("source_commit") != commit:
        return _fail("source-commit-mismatch", "the descriptor is not for the requested commit")
    config_problems = _debug_config_problems(platform, config, descriptor)
    if config_problems:
        return _fail("config-refused", "; ".join(config_problems))
    tree_problems = _debug_tree_problems(platform, tree, descriptor)
    if tree_problems:
        return _fail("input-mismatch", "; ".join(tree_problems))
    return None


def _build_debug_container(platform: str, working_tree: Path, output: Path, nsis_path: str | None, stage: Stage) -> None:
    if platform == "windows":
        # The Windows debug package is unsigned, so its carrier must stop asserting the
        # producer's empty sealed-digest placeholder; the shipped bytes equal the canonical
        # inventory, which is exactly what the sealed document then records.
        seal_debug_package("windows", working_tree)
        build_windows_container(
            output=output,
            package=working_tree / WIN_PACKAGE,
            uninstaller=working_tree / UNINSTALLER,
            tool=nsis_path or stage.env.get("NSIS_PATH", ""),
            channel=FIXTURE_CHANNEL,
            stage=stage,
        )
        return
    staging = stage.scratch / "dmg-root"
    stage_macos_app(app=working_tree / APP, staging=staging)
    # Ad-hoc signing changes the inventoried payload, so the signed-byte inventory and the
    # sealed carrier are written after the payload is signed and before the outer bundles.
    ad_hoc_sign_macos(
        staging,
        stage,
        after_payload=lambda: seal_debug_package("macos", staging),
    )
    build_macos_disk_image(staging=staging, output=output, stage=stage)


def _build_debug_package(
    tree: Path, output: Path, metadata: dict, symbols: Path | None, nsis_path: str | None, stage: Stage
) -> tuple[list[str], StageFailure | None]:
    """Fill ``output``; returns the published symbol files, and always removes the scratch directory."""
    failure: StageFailure | None = None
    published: list[str] = []
    try:
        working_tree = stage.scratch / "tree"
        _copy_tree(tree, working_tree)
        output.mkdir()
        _build_debug_container(metadata["platform"], working_tree, output, nsis_path, stage)
        if set(metadata) != DEBUG_METADATA_KEYS:
            raise StageFailure("internal-error", "the debug metadata has unexpected fields")
        (output / "metadata.json").write_bytes(canonical_json(metadata))
        published = publish_symbols(symbols, output / "symbols")
        _write_sums(output, output / "SHA256SUMS")
    except StageFailure as error:
        failure = error
    except Exception as error:  # noqa: BLE001
        failure = StageFailure("internal-error", f"{type(error).__name__} while packaging")
    finally:
        if stage.scratch.exists():
            _remove_tree(stage.scratch, stage)
    return published, failure


def package_debug(
    *,
    platform: str,
    tree: Path,
    config: Path,
    output: Path,
    commit: str,
    env: dict[str, str],
    runner: Callable[..., RunResult],
    symbols: Path | None = None,
    nsis_path: str | None = None,
) -> Outcome:
    """Build the FINISHED debug installer from a fixture input tree (OTP-25 PR path).

    This is not a signing stage: it refuses any signing credential or release-only environment,
    never calls ``authorize``, takes no boundary/recipe input and writes no release evidence. It
    reuses the release container helpers on the unsigned fixture tree, ad-hoc signing the macOS
    nested code inside-out (no identity, no notarization) and producing ``setup.exe`` on Windows.
    """
    present = sorted(
        name for name in ALL_CREDENTIAL_NAMES | RELEASE_ONLY_ENV if (env.get(name) or "").strip()
    )
    if present:
        return _fail(
            "credentials-present",
            "the debug packaging must not hold signing credentials or the release environment: "
            + ", ".join(present),
        )
    if platform not in PLATFORM_TARGET:
        return _fail("bad-request", f"unknown platform {platform!r}")
    if not COMMIT_RE.match(commit or ""):
        return _fail("bad-request", "commit is not a full commit id")
    run_id = (env.get(DEBUG_RUN_ID_ENV) or "").strip() or LOCAL_RUN_ID
    if not RUN_ID_RE.match(run_id):
        return _fail("bad-request", f"{DEBUG_RUN_ID_ENV} is not a workflow run id")

    tree, config, output = Path(tree), Path(config), Path(output)
    if not tree.is_dir() or tree.is_symlink():
        return _fail("input-mismatch", "the input tree is missing or linked")
    if output.exists() or output.is_symlink():
        return _fail("bad-request", "output must not exist")
    refusal = _debug_input_refusal(platform, tree, config, commit)
    if refusal is not None:
        return refusal

    metadata = {
        "source_commit": commit,
        "build_kind": "debug",
        "channel": FIXTURE_CHANNEL,
        "platform": platform,
        "workflow_run_id": run_id,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    scratch = Path(tempfile.mkdtemp(prefix=f".{output.name}.", dir=output.parent))
    stage = Stage(scratch, env, runner)
    published, failure = _build_debug_package(tree, output, metadata, symbols, nsis_path, stage)
    if failure is not None:
        _remove_tree(output, stage)
        return _fail(failure.code, failure.detail, stage.cleanup_failures)
    fragment = {
        "platform": platform,
        "stage": "package-debug",
        "tools": dict(sorted(stage.tools.items())),
        "metadata": metadata,
        "symbols": published,
    }
    return Outcome(True, "", "", fragment)


# ---------------------------------------------------------------------------
# Evidence bundle assembly and the gate
# ---------------------------------------------------------------------------

REQUIRED_ROLES = {"windows-x86_64": [c.role for c in COMPONENTS["windows"]], "macos-arm64": [c.role for c in COMPONENTS["macos"]]}
REQUIRED_TOOLS = {"windows-x86_64": ("signtool", "certutil", "7z"), "macos-arm64": ("codesign", "security", "xcrun", "spctl", "hdiutil")}
EVIDENCE_KEYS = {"schema", "source_commit", "descriptor_digest", "descriptors", "recipes", "policy_digest", "context", "targets", "files"}
REPORT_KEYS = {"schema", "target", "source_commit", "descriptor_digest", "recipe_digest", "policy_digest", "policy", "unsigned", "boundaries", "components", "containers", "seal", "tools"}
STAGE_CREDENTIALS = {"verify-inputs": False, "sign-nested": True, "assemble": False, "sign-outer": True}


def required_tools(target: str, policy: dict) -> tuple[str, ...]:
    """Tool evidence a target's run must record, for the trust mode it used.

    A self-signed macOS run never invokes the notary/stapler (`xcrun`) or
    Gatekeeper (`spctl`); requiring their identities would reject a correct run
    while demanding evidence the design says it does not collect. Developer ID
    runs keep the full set.
    """
    if target == "macos-arm64" and policy.get("trust_mode") == "self-signed":
        return ("codesign", "security", "hdiutil")
    return REQUIRED_TOOLS[target]


def compose_target_report(*, target: str, commit: str, descriptor: str, recipe: str, fragments: dict[str, dict]) -> dict:
    """One target's report from its four stage fragments; refuses fragments that disagree."""
    missing = [stage for stage in STAGES if stage not in fragments]
    if missing:
        raise StageFailure("report-incomplete", f"missing stage fragments: {missing}")
    verify, nested, outer = fragments["verify-inputs"], fragments["sign-nested"], fragments["sign-outer"]
    if nested.get("policy") != outer.get("policy") or not nested.get("policy"):
        raise StageFailure("report-incomplete", "the two signing stages used different signing policies")
    tools: dict[str, dict] = {}
    for stage in STAGES:
        for name, identity in (fragments[stage].get("tools") or {}).items():
            if tools.setdefault(name, identity) != identity:
                raise StageFailure("report-incomplete", f"tool {name} changed identity between stages")
    prefix = lambda name: f"reports/{name}"  # noqa: E731
    components = [dict(c, correspondence=dict(c["correspondence"], report=prefix(c["correspondence"]["report"]))) for c in nested["components"]]
    containers = [dict(c, correspondence=dict(c["correspondence"], report=prefix(c["correspondence"]["report"]))) for c in outer["containers"]]
    return {
        "schema": SCHEMA,
        "target": target,
        "source_commit": commit,
        "descriptor_digest": descriptor,
        "recipe_digest": recipe,
        "policy_digest": policy_digest(nested["policy"]),
        "policy": nested["policy"],
        "unsigned": {
            "a_inventory_sha256": verify["a_inventory_sha256"],
            "b_inventory_sha256": verify["b_inventory_sha256"],
            "ab_report": prefix(verify["ab_report"]),
            "rebuild_report": prefix(verify["rebuild_report"]),
            "tool_observation": prefix(verify["tool_observation"]),
            "chosen": "A",
        },
        "boundaries": [fragments[stage]["boundary"] for stage in STAGES],
        "components": components,
        "containers": containers,
        "seal": nested["seal"],
        "tools": tools,
    }


def _bundle_context(env: dict[str, str], fragments: Sequence[dict], platforms: Sequence[str]) -> dict:
    """The context every credentialed signing job recorded, checked against this run and its selection."""
    contexts = [fragment.get("context") for fragment in fragments]
    if not contexts or any(not isinstance(context, dict) or set(context) != set(CONTEXT_FIELDS) for context in contexts):
        raise StageFailure("report-incomplete", "the credentialed signing jobs did not record a complete context")
    if any(context != contexts[0] for context in contexts):
        raise StageFailure("report-incomplete", "the credentialed signing jobs did not all run in one recorded context")
    context = dict(contexts[0])
    expected = {
        "event_name": env.get("GITHUB_EVENT_NAME", ""),
        "pull_request": bool(env.get("GITHUB_HEAD_REF") or env.get("GITHUB_BASE_REF")),
        "ref": env.get("GITHUB_REF", ""),
        "sha": env.get("GITHUB_SHA", ""),
        "actor": env.get("GITHUB_ACTOR", ""),
        "triggering_actor": env.get("GITHUB_TRIGGERING_ACTOR", ""),
        "run_id": env.get("GITHUB_RUN_ID", ""),
    }
    wrong = sorted(field for field, value in expected.items() if context.get(field) != value)
    if wrong:
        raise StageFailure("report-incomplete", "the signing context is not this run's context: " + ", ".join(wrong))
    context["platforms"] = sorted(PLATFORM_TARGET[platform] for platform in platforms)
    return context


def build_bundle(*, bundle: Path, target_reports: dict[str, Path], reports_root: Path, context: dict, commit: str, descriptors: dict[str, str], recipes: dict[str, str]) -> None:
    """Assemble ``evidence.json`` from stage outputs. ``reports_root`` holds every selected stage's reports."""
    targets = set(target_reports)
    if not targets or targets - set(TARGETS):
        raise StageFailure("report-incomplete", f"a bundle needs a non-empty subset of {list(TARGETS)}")
    if set(descriptors) != targets or set(recipes) != targets:
        raise StageFailure("report-incomplete", "descriptors and recipes must name exactly the bundled targets")
    bundle.mkdir(parents=True)
    files: dict[str, str] = {}
    for source in sorted(p for p in reports_root.rglob("*.json") if p.is_file()):
        rel = f"reports/{source.relative_to(reports_root).as_posix()}"
        (bundle / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, bundle / rel)
        files[rel] = sha256_file(bundle / rel)
    policies = {t: load_json(path)["policy"] for t, path in target_reports.items()}
    evidence = {
        "schema": SCHEMA,
        "source_commit": commit,
        "descriptor_digest": descriptor_set_digest(descriptors),
        "descriptors": descriptors,
        "recipes": recipes,
        "policy_digest": policy_digest(policies),
        "context": context,
        "targets": {t: f"reports/{p.name}" for t, p in target_reports.items()},
        "files": files,
    }
    (bundle / "evidence.json").write_bytes(canonical_json(evidence))


def _mapping(value: Any) -> dict:
    """The value when it is an object, else an empty one."""
    return value if isinstance(value, dict) else {}


def _validate_descriptors(evidence: dict, expected_targets: list[str]) -> tuple[dict, list[str]]:
    """The per-target descriptor digests (none when they do not name the selected targets)."""
    descriptors = evidence["descriptors"]
    if not isinstance(descriptors, dict) or set(descriptors) != set(expected_targets):
        return {}, [f"evidence descriptors must name exactly the selected targets {expected_targets}"]
    try:
        internal = descriptor_set_digest(descriptors)
    except ValueError as error:
        return descriptors, [f"evidence descriptors are invalid: {error}"]
    if internal != evidence["descriptor_digest"]:
        return descriptors, ["evidence descriptor digest is not the digest of its per-target descriptors"]
    return descriptors, []


def _validate_recipes(evidence: dict, expected_targets: list[str]) -> tuple[dict, list[str]]:
    recipes = _mapping(evidence["recipes"])
    if set(recipes) != set(expected_targets) or not all(SHA256_RE.match(str(v)) for v in recipes.values()):
        return {}, [f"evidence recipes must be a sha256 for exactly the selected targets {expected_targets}"]
    return recipes, []


def _selected_reports(evidence: dict, expected_targets: list[str]) -> tuple[dict, list[str]]:
    """The report path of every selected target the evidence names."""
    targets = evidence["targets"]
    if not isinstance(targets, dict):
        return {}, [f"evidence targets must be exactly the selected targets {expected_targets}; got {targets}"]
    if set(targets) != set(expected_targets):
        selected = {t: p for t, p in targets.items() if t in expected_targets}
        return selected, [f"evidence targets must be exactly the selected targets {expected_targets}; got {sorted(targets)}"]
    return targets, []


def validate(bundle: Path, expected_commit: str, platforms: str | Sequence[str]) -> list[str]:
    """Why this bundle may NOT be published (empty list: it is complete and independently verified).

    ``platforms`` is the dispatch selection (``windows``/``macos``/``both`` or an explicit subset).
    Evidence must name exactly those targets; a Windows-only bundle is not invalidated by absent macOS
    evidence, and a selected target that is absent is an error.
    """
    selected = selected_platforms(platforms)
    expected_targets = sorted(PLATFORM_TARGET[platform] for platform in selected)
    errors: list[str] = []
    try:
        evidence = load_json(bundle / "evidence.json")
    except (OSError, ValueError) as error:
        return [f"evidence.json is unreadable: {error}"]
    if not isinstance(evidence, dict):
        return ["evidence.json is not an object"]
    unknown = sorted(set(evidence) - EVIDENCE_KEYS)
    if unknown:
        errors.append(f"evidence has unknown fields (no waivers exist): {unknown}")
    missing = sorted(EVIDENCE_KEYS - set(evidence))
    if missing:
        return errors + [f"evidence is missing fields: {missing}"]
    if not COMMIT_RE.match(expected_commit or ""):
        errors.append("expected commit is not a full commit id")
    if evidence["schema"] != SCHEMA:
        errors.append("evidence schema is unsupported")
    if evidence["source_commit"] != expected_commit:
        errors.append("evidence commit differs from the expected commit")
    descriptors, descriptor_errors = _validate_descriptors(evidence, expected_targets)
    recipes, recipe_errors = _validate_recipes(evidence, expected_targets)
    errors += descriptor_errors + recipe_errors
    errors += _validate_context(evidence["context"], expected_commit, expected_targets)
    errors += _validate_files(bundle, evidence)
    targets, target_errors = _selected_reports(evidence, expected_targets)
    errors += target_errors
    policies = {}
    for target, rel in sorted(targets.items()):
        report_errors, policy = _validate_target(bundle, evidence, target, rel, descriptors.get(target), recipes.get(target), expected_commit)
        errors += [f"{target}: {e}" for e in report_errors]
        policies[target] = policy
    if len(policies) == len(expected_targets) and all(isinstance(p, dict) for p in policies.values()) and policy_digest(policies) != evidence["policy_digest"]:
        errors.append("evidence policy digest is not the digest of the per-target signing policies")
    return errors


def approved_containers(bundle: Path, commit: str) -> dict:
    """The hashes of the signed containers of a bundle that ``validate`` accepted, per platform."""
    targets = load_json(bundle / "evidence.json")["targets"]
    containers = {
        target.split("-", 1)[0]: load_json(bundle / rel)["containers"][0]["post_sign_sha256"]
        for target, rel in sorted(targets.items())
    }
    return {"schema": SCHEMA, "commit": commit, "containers": containers}


def _validate_context(context: Any, expected_commit: str, expected_targets: Sequence[str]) -> list[str]:
    if not isinstance(context, dict):
        return ["context is missing"]
    errors = []
    if set(context) != set(CONTEXT_FIELDS) | {"platforms"}:
        errors.append("context does not have exactly the owner master-dispatch fields")
    if context.get("event_name") != "workflow_dispatch" or context.get("pull_request") is not False:
        errors.append("event is not a manual dispatch (a pull request can never publish)")
    if context.get("environment") != PROTECTED_ENVIRONMENT:
        errors.append(f"protected environment is not {PROTECTED_ENVIRONMENT!r}")
    if context.get("ref") != MASTER_REF:
        errors.append(f"ref is not {MASTER_REF!r}")
    if not COMMIT_SHA_RE.match(str(context.get("sha", ""))) or context.get("sha") != expected_commit:
        errors.append("context sha differs from the expected commit")
    if context.get("actor") != RELEASE_ACTOR:
        errors.append(f"context actor is not {RELEASE_ACTOR!r}")
    if context.get("triggering_actor") != RELEASE_ACTOR:
        errors.append(f"context rerun actor is not {RELEASE_ACTOR!r}")
    if not GITHUB_RUN_ID_RE.match(str(context.get("run_id", ""))):
        errors.append("context run id is not a workflow run id")
    if context.get("platforms") != sorted(expected_targets):
        errors.append(f"context platforms are not the selected targets {sorted(expected_targets)}")
    return errors


def _validate_files(bundle: Path, evidence: dict) -> list[str]:
    errors = []
    files = evidence["files"]
    if not isinstance(files, dict):
        return ["evidence file index is malformed"]
    indexed = set()
    for rel, digest in sorted(files.items()):
        indexed.add(rel)
        path = bundle / rel
        if not path.is_file() or path.is_symlink():
            errors.append(f"indexed file {rel} is missing")
        elif sha256_file(path) != digest:
            errors.append(f"indexed file {rel} does not match its sha256")
    for path in sorted(p for p in bundle.rglob("*") if p.is_file()):
        rel = path.relative_to(bundle).as_posix()
        if rel != "evidence.json" and rel not in indexed:
            errors.append(f"unindexed file {rel} is not evidence")
    return errors


def _read_indexed(bundle: Path, evidence: dict, rel: str) -> tuple[Any, str | None]:
    if rel not in evidence["files"]:
        return None, f"report {rel} is not in the evidence index"
    try:
        return load_json(bundle / rel), None
    except (OSError, ValueError):
        return None, f"report {rel} is unreadable"


def _validate_report_binding(report: dict, target: str, descriptor: str | None, recipe: str | None, commit: str) -> list[str]:
    """The report is about this target, commit, descriptor and recipe."""
    errors: list[str] = []
    if report["target"] != target:
        errors.append(f"report names target {report['target']!r}")
    if report["source_commit"] != commit:
        errors.append("report source_commit differs from the expected commit")
    if report["descriptor_digest"] != descriptor:
        errors.append("report descriptor differs from the evidence")
    if report["recipe_digest"] != recipe:
        errors.append("report recipe differs from the evidence")
    return errors


def _is_sealed(seal: Any) -> bool:
    return (
        isinstance(seal, dict)
        and seal.get("status") == "sealed"
        and SHA256_RE.match(str(seal.get("sealed_inventory_sha256"))) is not None
        and SHA256_RE.match(str(seal.get("carrier_sha256"))) is not None
    )


def _validate_tools(tools: Any, names: Sequence[str]) -> list[str]:
    errors = []
    for name in names:
        identity = _mapping(_mapping(tools).get(name))
        if not (SHA256_RE.match(str(identity.get("sha256"))) and identity.get("path")):
            errors.append(f"tool identity for {name} is missing or has no recorded sha256")
    return errors


def _validate_target(bundle: Path, evidence: dict, target: str, rel: str, descriptor: str | None, recipe: str | None, commit: str) -> tuple[list[str], dict]:
    report, problem = _read_indexed(bundle, evidence, rel)
    if problem or not isinstance(report, dict):
        return [problem or "target report is not an object"], {}
    errors: list[str] = []
    extra, absent = sorted(set(report) - REPORT_KEYS), sorted(REPORT_KEYS - set(report))
    if extra:
        errors.append(f"report has unknown fields: {extra}")
    if absent:
        return errors + [f"report is missing fields: {absent}"], {}
    errors += _validate_report_binding(report, target, descriptor, recipe, commit)
    policy = _mapping(report["policy"])
    if not policy or policy_digest(policy) != report["policy_digest"]:
        errors.append("report policy digest is not the digest of its signing policy")
    errors += _validate_unsigned_and_boundaries(bundle, evidence, report, descriptor)
    platform = "windows" if target.startswith("windows") else "macos"
    errors += _validate_signing_fragments(bundle, evidence, platform)
    errors += _validate_components(bundle, evidence, report, platform, policy)
    errors += _validate_containers(bundle, evidence, report, platform, policy)
    if not _is_sealed(report["seal"]):
        errors.append("seal evidence is missing or the sealed inventory was not bound into the carrier")
    errors += _validate_tools(report["tools"], required_tools(target, policy))
    return errors, policy


def _validate_signing_fragments(bundle: Path, evidence: dict, platform: str) -> list[str]:
    """Each credentialed signing fragment's own context must be the evidence run's context.

    Composition compares the fragments with the run that composed the bundle; validation re-reads the
    indexed files so a substituted fragment or an edited evidence context is refused independently.
    ``CONTEXT_FIELDS`` are the fields a fragment records; the evidence context adds ``platforms``.
    """
    context = evidence["context"] if isinstance(evidence["context"], dict) else {}
    expected = {field: context.get(field) for field in CONTEXT_FIELDS}
    errors = []
    for name, stage in (("nested", "sign-nested"), ("outer", "sign-outer")):
        rel = f"reports/{platform}-{name}.json"
        fragment, problem = _read_indexed(bundle, evidence, rel)
        if problem:
            errors.append(f"signing fragment: {problem}")
            continue
        if not isinstance(fragment, dict):
            errors.append(f"signing fragment {rel} is not an object")
            continue
        if (fragment.get("platform"), fragment.get("stage")) != (platform, stage):
            errors.append(f"signing fragment {rel} is not the {platform} {stage} fragment")
        recorded = fragment.get("context")
        if not isinstance(recorded, dict) or set(recorded) != set(CONTEXT_FIELDS):
            errors.append(f"signing fragment {rel} does not record a complete signing context")
            continue
        wrong = sorted(field for field, value in expected.items() if recorded.get(field) != value)
        if wrong:
            errors.append(f"signing fragment {rel} records another run's context: {', '.join(wrong)}")
    return errors


def _validate_unsigned(bundle: Path, evidence: dict, unsigned: dict, target: str) -> list[str]:
    """The two unsigned builds, their equality report and the tools that built them."""
    errors = []
    a, b = unsigned.get("a_inventory_sha256"), unsigned.get("b_inventory_sha256")
    if a != b or not SHA256_RE.match(str(a)):
        errors.append("A/B unsigned inventories are not equal")
    if unsigned.get("chosen") != "A":
        errors.append("the chosen signing input is not build A")
    ab, problem = _read_indexed(bundle, evidence, str(unsigned.get("ab_report")))
    if problem:
        errors.append(f"A/B {problem}")
    elif not (isinstance(ab, dict) and ab.get("verdict") == "PASS" and not ab.get("differences") and ab.get("input_hashes") == {"first": a, "second": b}):
        errors.append("A/B equality report is not a PASS over the claimed inventories")
    errors += _validate_rebuild(bundle, evidence, str(unsigned.get("rebuild_report")), target, a)
    observation, problem = _read_indexed(bundle, evidence, str(unsigned.get("tool_observation")))
    if problem:
        errors.append(f"tool observation: {problem}")
    else:
        errors += [f"tool observation: {e}" for e in tool_observation_problems(target, observation)]
    return errors


def _validate_rebuild(bundle: Path, evidence: dict, rel: str, target: str, first: Any) -> list[str]:
    """The gate's comparison of build A with the build of the second job."""
    report, problem = _read_indexed(bundle, evidence, rel)
    if problem:
        return [f"rebuild report: {problem}"]
    expected = {"schema": SCHEMA, "target": target, "verdict": "PASS", "differences": [], "input_hashes": {"first": first, "second": first}}
    if report != expected:
        return ["rebuild report is not a PASS over the first build and a second build equal to it"]
    return []


def _boundary_errors(boundary: dict, report: dict, descriptor: str | None) -> list[str]:
    """One stage's record against the report it belongs to."""
    errors = []
    label = boundary["stage"]
    if boundary["commit"] != report["source_commit"]:
        errors.append(f"boundary {label} is for another commit")
    if boundary["descriptor_digest"] != descriptor:
        errors.append(f"boundary {label} is for another descriptor")
    if boundary["recipe_digest"] != report["recipe_digest"]:
        errors.append(f"boundary {label} was produced with another recipe")
    if boundary["credentials"] is not STAGE_CREDENTIALS[label]:
        errors.append(f"boundary {label} has the wrong credential state (credentials only in the two signing jobs)")
    return errors


def _validate_unsigned_and_boundaries(bundle: Path, evidence: dict, report: dict, descriptor: str | None) -> list[str]:
    unsigned = report["unsigned"]
    if not isinstance(unsigned, dict):
        return ["unsigned section is missing"]
    errors = _validate_unsigned(bundle, evidence, unsigned, str(report.get("target")))
    boundaries = report["boundaries"]
    if not isinstance(boundaries, list) or [x.get("stage") if isinstance(x, dict) else None for x in boundaries] != list(STAGES):
        return errors + ["boundary stages are not verify-inputs, sign-nested, assemble, sign-outer in order"]
    previous_output = None
    for index, boundary in enumerate(boundaries):
        label = boundary["stage"]
        if set(boundary) != BOUNDARY_KEYS:
            errors.append(f"boundary {label} has unexpected fields")
            continue
        errors += _boundary_errors(boundary, report, descriptor)
        if index == 0 and boundary["input_inventory_sha256"] != unsigned.get("a_inventory_sha256"):
            errors.append("signing consumed an input other than the chosen build A")
        if previous_output is not None and boundary["input_inventory_sha256"] != previous_output:
            errors.append(f"transfer into {label} does not match the previous job's output digest")
        previous_output = boundary["output_inventory_sha256"]
    return errors


def _difference_codes(document: dict) -> list[str]:
    return sorted({str(d.get("code")) for d in document.get("differences", []) if isinstance(d, dict)})


def _check_correspondence(bundle: Path, evidence: dict, entry: dict, label: str, kind: str, hashes: tuple[str, str], *, entitlements_sha: str | None = None, policy_file_sha: str | None = None) -> list[str]:
    ref = entry.get("correspondence")
    if not isinstance(ref, dict):
        return [f"{label}: correspondence evidence is missing"]
    document, problem = _read_indexed(bundle, evidence, str(ref.get("report")))
    if problem:
        return [f"{label}: correspondence {problem}"]
    if not isinstance(document, dict):
        return [f"{label}: correspondence report is not an object"]
    errors = []
    if document.get("verdict") != "PASS" or document.get("differences"):
        codes = _difference_codes(document) or [str(document.get("error", document.get("verdict")))]
        errors.append(f"{label}: correspondence report is {document.get('verdict')}: {', '.join(codes)}")
    elif ref.get("verdict") != "PASS":
        errors.append(f"{label}: correspondence verdict is not PASS")
    if document.get("kind") != kind:
        errors.append(f"{label}: correspondence report is for kind {document.get('kind')!r}, not {kind!r}")
    got = _mapping(document.get("input_hashes"))
    keys = ("unsigned_sha256", "signed_sha256") if kind in ("pe", "macho") else ("unsigned_inventory_sha256", "signed_inventory_sha256")
    if (got.get(keys[0]), got.get(keys[1])) != hashes:
        errors.append(f"{label}: correspondence report is not about this component's bytes")
    if policy_file_sha is not None:
        applied = _mapping(document.get("entitlement_policy"))
        if applied.get("source") != "explicit" or applied.get("file_sha256") != policy_file_sha:
            errors.append(f"{label}: correspondence was not run under the declared entitlements policy")
    return errors


def _validate_component(bundle: Path, evidence: dict, entry: dict, spec: Component, platform: str, policy: dict) -> list[str]:
    errors = []
    label = f"component {spec.role}"
    unsigned, signed = entry.get("unsigned_sha256"), entry.get("signed_sha256")
    if not SHA256_RE.match(str(unsigned)) or not SHA256_RE.match(str(signed)) or unsigned == signed:
        errors.append(f"{label}: signing did not change the unsigned bytes (or hashes are malformed)")
    signature = _mapping(entry.get("signature"))
    errors += _signature_errors(label, signature, platform, policy, runtime=True)
    if platform == "macos" and spec.role == "host" and signature.get("entitlements_sha256") != policy.get("host_entitlements_sha256"):
        errors.append(f"{label}: signed entitlements are not the declared host entitlements")
    errors += _check_correspondence(
        bundle, evidence, entry, label, spec.kind, (unsigned, signed),
        policy_file_sha=policy.get("host_entitlements_file_sha256") if spec.entitled else None,
    )  # fmt: skip
    return errors


def _validate_components(bundle: Path, evidence: dict, report: dict, platform: str, policy: dict) -> list[str]:
    components = report["components"]
    if not isinstance(components, list):
        return ["components are missing"]
    by_role = {c.get("role"): c for c in components if isinstance(c, dict)}
    target = report["target"]
    errors = [f"required role {role} was not signed" for role in REQUIRED_ROLES[target] if role not in by_role]
    for role, entry in sorted(by_role.items(), key=lambda item: str(item[0])):
        spec = next((c for c in COMPONENTS[platform] if c.role == role), None)
        if spec is None:
            errors.append(f"component {role} is not part of the signing plan")
        else:
            errors += _validate_component(bundle, evidence, entry, spec, platform, policy)
    return errors


def _windows_trust_errors(label: str, signature: dict) -> list[str]:
    errors = []
    public_trust = signature.get("public_trust")
    mode = signature.get("trust_mode")
    anchor = signature.get("trust_anchor_sha256")
    if not isinstance(public_trust, bool):
        errors.append(f"{label}: signature trust is not recorded")
    elif public_trust is False:
        if mode != "self-signed":
            errors.append(f"{label}: a self-signed signature records trust_mode {mode!r}, not 'self-signed'")
        if not (isinstance(anchor, str) and SHA256_RE.fullmatch(anchor)):
            errors.append(f"{label}: a self-signed signature does not record its trust anchor")
    else:
        if mode != "os-store":
            errors.append(f"{label}: an OS-trusted signature records trust_mode {mode!r}, not 'os-store'")
        if anchor is not None:
            errors.append(f"{label}: an OS-trusted signature must not record a self-signed trust anchor")
    return errors


def _macos_trust_errors(label: str, signature: dict, policy: dict) -> list[str]:
    errors = []
    if signature.get("public_trust") is not policy.get("public_trust"):
        errors.append(f"{label}: signature public_trust does not match the declared trust mode")
    if signature.get("trust_mode") != policy.get("trust_mode"):
        errors.append(f"{label}: signature trust_mode is not the declared trust mode")
    if policy.get("trust_mode") == "self-signed":
        # The accepted decision forbids claiming any public trust for a
        # self-signed leaf; a consistently contradictory pair is still wrong.
        if signature.get("public_trust") is not False:
            errors.append(f"{label}: a self-signed signature must record public_trust false")
        if policy.get("public_trust") is not False:
            errors.append(f"{label}: a self-signed policy must record public_trust false")
        if signature.get("publisher") != policy.get("publisher"):
            errors.append(f"{label}: signature leaf certificate is not the approved publisher")
    else:
        if signature.get("public_trust") is not True:
            errors.append(f"{label}: an OS-trusted signature must record public_trust true")
        if signature.get("team_id") != policy.get("team_id"):
            errors.append(f"{label}: signing team is not the approved team")
    return errors


def _signature_errors(label: str, signature: dict, platform: str, policy: dict, *, runtime: bool) -> list[str]:
    errors = []
    if signature.get("verified") is not True:
        errors.append(f"{label}: signature was not verified")
    if policy.get("trust_mode") != "self-signed" and signature.get("timestamped") is not True:
        errors.append(f"{label}: no trusted timestamp")
    if platform == "windows":
        errors += _windows_trust_errors(label, signature)
    else:
        errors += _macos_trust_errors(label, signature, policy)
    expected = policy.get("publisher") if platform == "windows" else policy.get("identity")
    if not expected or signature.get("identity") != expected:
        errors.append(f"{label}: signer is not the approved publisher identity")
    if platform == "macos" and runtime and signature.get("hardened_runtime") is not True:
        errors.append(f"{label}: hardened runtime is not enabled")
    return errors


GATEKEEPER_FIELDS = ("gatekeeper", "inner_app_gatekeeper")


def _self_signed_dmg_errors(entry: dict) -> list[str]:
    """Honest negative evidence: the completion build did not attempt what a self-signed leaf
    cannot obtain, and says so instead of claiming it."""
    errors = []
    if _mapping(entry.get("notarization")).get("status") != "not-attempted":
        errors.append("a self-signed container records a notarization verdict")
    if _mapping(entry.get("staple")).get("validated") is not False:
        errors.append("a self-signed container records a stapled ticket")
    for field_name in GATEKEEPER_FIELDS:
        assessment = _mapping(entry.get(field_name))
        if assessment.get("claimed") is not False or assessment.get("accepted") is not False:
            errors.append(f"a self-signed container claims a Gatekeeper acceptance ({field_name})")
    return errors


def _notarized_dmg_errors(entry: dict) -> list[str]:
    errors = []
    notarization = _mapping(entry.get("notarization"))
    if notarization.get("status") != "Accepted" or not notarization.get("submission_id"):
        errors.append("container dmg is not notarized (status is not Accepted)")
    if _mapping(entry.get("staple")).get("validated") is not True:
        errors.append("container dmg is not stapled (staple validation is missing)")
    for field_name in GATEKEEPER_FIELDS:
        if _mapping(entry.get(field_name)).get("accepted") is not True:
            errors.append(f"container dmg Gatekeeper assessment ({field_name}) did not accept")
    return errors


def _is_pass_tree_comparison(document: Any) -> bool:
    return isinstance(document, dict) and document.get("verdict") == "PASS" and document.get("kind") == "tree" and not document.get("differences")


def _dmg_contents_errors(bundle: Path, evidence: dict, entry: dict) -> list[str]:
    errors = []
    if entry.get("contents_match") is not True:
        errors.append("container dmg contents were not verified against the signed tree")
    ref = entry.get("correspondence")
    document, problem = _read_indexed(bundle, evidence, str(ref.get("report"))) if isinstance(ref, dict) else (None, "correspondence evidence is missing")
    if problem or not _is_pass_tree_comparison(document):
        codes = _difference_codes(document) if isinstance(document, dict) else []
        verdict = document.get("verdict") if isinstance(document, dict) else problem
        errors.append(f"container dmg contents correspondence is not a PASS tree comparison ({verdict}: {', '.join(codes) or 'no code'})")
    return errors


def _validate_containers(bundle: Path, evidence: dict, report: dict, platform: str, policy: dict) -> list[str]:
    containers = report["containers"]
    kind = "nsis-setup" if platform == "windows" else "dmg"
    if not isinstance(containers, list) or [c.get("kind") for c in containers if isinstance(c, dict)] != [kind]:
        return [f"container {kind} is missing or extra containers are present"]
    entry = containers[0]
    errors = []
    pre, post = entry.get("pre_sign_sha256"), entry.get("post_sign_sha256")
    if not SHA256_RE.match(str(pre)) or not SHA256_RE.match(str(post)) or pre == post:
        errors.append("container was not changed by signing (or hashes are malformed)")
    errors += _signature_errors(f"container {kind}", _mapping(entry.get("signature")), platform, policy, runtime=False)
    if platform == "windows":
        if entry.get("nested_hashes_match") is not True:
            errors.append("container nested hashes were not verified against the signed-input inventory")
        return errors + _check_correspondence(bundle, evidence, entry, "container nsis-setup", "pe", (pre, post))
    if policy.get("trust_mode") == "self-signed":
        errors += _self_signed_dmg_errors(entry)
    else:
        errors += _notarized_dmg_errors(entry)
    return errors + _dmg_contents_errors(bundle, evidence, entry)


# ---------------------------------------------------------------------------
# Command line (used by the thin sign-windows.ps1 / sign-macos.sh shims and the workflow)
# ---------------------------------------------------------------------------


def _request_args(parser: argparse.ArgumentParser) -> None:
    for name in ("inputs", "output", "scratch", "reports", "descriptor", "boundary"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--recipe-digest", required=True)


def _request(args: argparse.Namespace, platform: str, stage: str) -> SignRequest:
    record = load_json(args.boundary)
    # A previous job's fragment file carries its boundary record under "boundary"; a bare record is accepted too.
    if isinstance(record, dict) and isinstance(record.get("boundary"), dict):
        record = record["boundary"]
    return SignRequest(platform, stage, args.inputs, args.output, args.scratch, args.reports, args.commit, args.descriptor, record, args.recipe_digest)


def _cmd_bundle(args: argparse.Namespace, env: dict[str, str]) -> int:
    try:
        selected = selected_platforms(args.platform)
    except ValueError as error:
        print(f"bundle: BLOCKED {error}", file=sys.stderr)
        return 2
    descriptors, recipes, targets = {}, {}, {}
    seen_fragments: list[dict] = []
    work = Path(tempfile.mkdtemp(prefix="gate-compose-"))
    try:
        for platform in selected:
            target = PLATFORM_TARGET[platform]
            descriptor = getattr(args, f"descriptor_{platform}", None)
            if descriptor is None:
                raise StageFailure("report-incomplete", f"the descriptor for the selected {platform} target is required")
            descriptors[target] = sha256_file(descriptor)
            recipes[target] = recipe_digest(INSTALLER_DIR, platform)
            fragments = {}
            for stage, name in (("verify-inputs", "verify-inputs"), ("sign-nested", "nested"), ("assemble", "assemble"), ("sign-outer", "outer")):
                fragments[stage] = load_json(args.reports_root / f"{platform}-{name}.json")
                if stage in ("sign-nested", "sign-outer"):
                    seen_fragments.append(fragments[stage])
            report = compose_target_report(target=target, commit=args.commit, descriptor=descriptors[target], recipe=recipes[target], fragments=fragments)
            (work / f"{target}.json").write_bytes(canonical_json(report))
            targets[target] = work / f"{target}.json"
        context = _bundle_context(env, seen_fragments, selected)
        # Target reports are copied next to the selected stage reports so they are indexed like every other file.
        staging = work / "reports"
        staging.mkdir()
        for source in sorted(p for p in args.reports_root.rglob("*.json") if p.is_file()):
            if any(platform in source.name for platform in selected):
                shutil.copy2(source, staging / source.name)
        for path in targets.values():
            shutil.copy2(path, staging / path.name)
        build_bundle(bundle=args.bundle, target_reports={t: staging / p.name for t, p in targets.items()}, reports_root=staging, context=context, commit=args.commit, descriptors=descriptors, recipes=recipes)
    except (StageFailure, OSError, KeyError, ValueError) as error:
        print(f"bundle: BLOCKED {error}", file=sys.stderr)
        return 1
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print("bundle: ok")
    return 0


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0], allow_abbrev=False)
    sub = parser.add_subparsers(dest="command", required=True)
    sign = sub.add_parser("sign")
    sign.add_argument("--platform", choices=("windows", "macos"), required=True)
    sign.add_argument("--stage", choices=("nested", "outer"), required=True)
    _request_args(sign)
    asm = sub.add_parser("assemble")
    asm.add_argument("--platform", choices=("windows", "macos"), required=True)
    _request_args(asm)
    ver = sub.add_parser("verify-inputs")
    ver.add_argument("--platform", choices=("windows", "macos"), required=True)
    for name in ("tree", "provenance", "ab-report", "descriptor", "output", "reports"):
        ver.add_argument(f"--{name}", type=Path, required=True)
    ver.add_argument("--commit", required=True)
    ver.add_argument("--recipe-digest", required=True)
    ver.add_argument("--second-tree", type=Path, required=True)
    ver.add_argument("--second-provenance", type=Path, required=True)
    cmp = sub.add_parser("compare-builds")
    cmp.add_argument("--platform", choices=("windows", "macos"), required=True)
    for name in ("first", "second", "output"):
        cmp.add_argument(f"--{name}", type=Path, required=True)
    sdg = sub.add_parser("descriptor-set-digest")
    sdg.add_argument("--target", action="append", required=True, metavar="TARGET=SHA256",
                     help="one selected target and its descriptor digest; repeat for a second target")
    rec = sub.add_parser("recipe-digest")
    rec.add_argument("--platform", choices=("windows", "macos"), required=True)
    bun = sub.add_parser("bundle")
    bun.add_argument("--platform", choices=("windows", "macos", "both"), required=True)
    bun.add_argument("--reports-root", type=Path, required=True)
    bun.add_argument("--bundle", type=Path, required=True)
    bun.add_argument("--commit", required=True)
    for platform in ("windows", "macos"):
        bun.add_argument(f"--descriptor-{platform}", type=Path)
    val = sub.add_parser("validate")
    val.add_argument("--bundle", type=Path, required=True)
    val.add_argument("--commit", required=True)
    val.add_argument("--platform", choices=("windows", "macos", "both"), required=True)
    val.add_argument("--approved-containers", type=Path)
    dbg = sub.add_parser("package-debug")
    dbg.add_argument("--platform", choices=("windows", "macos"), required=True)
    dbg.add_argument("--tree", type=Path, required=True)
    dbg.add_argument("--config", type=Path, required=True)
    dbg.add_argument("--output", type=Path, required=True)
    dbg.add_argument("--commit", required=True)
    dbg.add_argument("--symbols", type=Path)
    dbg.add_argument("--nsis-path")
    return parser


def _cmd_descriptor_set_digest(entries: Sequence[str]) -> int:
    digests: dict[str, str] = {}
    for entry in entries:
        target, separator, digest = entry.partition("=")
        if not separator or not target or not digest:
            print("descriptor-set-digest: every --target must be TARGET=SHA256", file=sys.stderr)
            return 2
        if target in digests:
            print(f"descriptor-set-digest: duplicate target {target!r}", file=sys.stderr)
            return 2
        digests[target] = digest
    if len(digests) > len(TARGETS):
        print("descriptor-set-digest: at most two targets are known", file=sys.stderr)
        return 2
    try:
        print(descriptor_set_digest(digests))
    except ValueError as error:
        print(f"descriptor-set-digest: {error}", file=sys.stderr)
        return 2
    return 0


def _cmd_compare_builds(args: argparse.Namespace) -> int:
    """Compare the trees of two builds; the report is written whatever the verdict."""
    try:
        first, second = (package_inputs.build_inventory(tree) for tree in (args.first, args.second))
        comparison = compare_trees(first, second, PLATFORM_TARGET[args.platform])
        args.output.write_bytes(canonical_json(comparison))
    except (OSError, package_inputs.InputError, package_inputs.InventoryError) as error:
        print(f"compare-builds: BLOCKED {error}", file=sys.stderr)
        return 1
    for line in _difference_lines(comparison):
        print(f"compare-builds: {line}", file=sys.stderr)
    print(f"compare-builds: {comparison['verdict']}")
    return 0 if comparison["verdict"] == "PASS" else 1


def _cmd_validate(args: argparse.Namespace) -> int:
    approved = args.approved_containers
    if approved:
        approved.unlink(missing_ok=True)  # an earlier file must not outlive a refused bundle
    errors = validate(args.bundle, args.commit, args.platform)
    if approved and not errors:
        approved.write_bytes(canonical_json(approved_containers(args.bundle, args.commit)))
    for error in errors:
        print(f"BLOCKED: {error}")
    print("ELIGIBLE" if not errors else f"NOT ELIGIBLE: {len(errors)} defect(s)")
    return 0 if not errors else 1


def _run_job(args: argparse.Namespace, env: dict[str, str]) -> Outcome:
    """The commands that end in an ``Outcome``."""
    if args.command == "package-debug":
        return package_debug(
            platform=args.platform,
            tree=args.tree,
            config=args.config,
            output=args.output,
            commit=args.commit,
            env=env,
            runner=SubprocessRunner(env),
            symbols=args.symbols,
            nsis_path=args.nsis_path,
        )
    if args.command == "verify-inputs":
        return verify_unsigned_inputs(
            platform=args.platform, tree=args.tree, provenance=args.provenance, ab_report=args.ab_report, descriptor_path=args.descriptor,
            second_tree=args.second_tree, second_provenance=args.second_provenance,
            env=env, expected_commit=args.commit, recipe=args.recipe_digest, output=args.output, reports=args.reports,
        )  # fmt: skip
    if args.command == "assemble":
        return assemble(_request(args, args.platform, "outer"), env, SubprocessRunner(env))
    return run_stage(_request(args, args.platform, args.stage), env, SubprocessRunner(env))


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    env = dict(os.environ)
    if args.command == "descriptor-set-digest":
        return _cmd_descriptor_set_digest(args.target)
    if args.command == "recipe-digest":
        print(recipe_digest(INSTALLER_DIR, args.platform))
        return 0
    if args.command == "bundle":
        return _cmd_bundle(args, env)
    if args.command == "validate":
        return _cmd_validate(args)
    if args.command == "compare-builds":
        return _cmd_compare_builds(args)
    outcome = _run_job(args, env)
    if outcome.ok:
        print(f"{args.command}: ok")
        return 0
    print(f"{args.command}: BLOCKED {outcome.code}: {outcome.detail}", file=sys.stderr)
    for failure in outcome.cleanup_failures:
        print(f"cleanup failure: {failure}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
