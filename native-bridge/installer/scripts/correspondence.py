#!/usr/bin/env python3
"""Signed-content correspondence for the OTP-25 standalone installers (Task 9).

Python 3.12+ standard library only; no network, no subprocess, no platform tools.

``compare(unsigned, signed, kind)`` decides whether ``signed`` is the ``unsigned``
input plus *only* the mutations a code-signing step is documented to make::

    {"schema": 1, "verdict": "PASS" | "FAIL", "kind": ...,
     "differences": [...],            # anything not allowed; empty exactly on PASS
     "allowed_differences": [...],    # the signature-only mutations that were accounted for
     "input_hashes": {...}}

It is *not* a blind "strip the signature, then compare everything" comparison and
it ignores no directory, extension or "loadable only" subset: every byte of each
input is either proven identical, or is part of one named, structurally validated
signature mutation. Anything else (including parser doubt) is a ``differences``
entry and a FAIL.

Allowlists (each exclusion is a signature container, never payload):

* ``pe`` - the optional-header ``CheckSum`` field; the security data-directory
  entry; zero bytes padding the unsigned image up to the next 8-byte boundary;
  one terminal table of WIN_CERTIFICATE records that the security directory exactly
  bounds (revision 2.0, PKCS#7 type, DER ``SEQUENCE`` body). Headers, the section
  table, every section's raw data (resources live in ``.rsrc``), inter-section
  gaps and the overlay must be byte-identical.
* ``macho`` - the ``LC_CODE_SIGNATURE`` load command (added, or replaced when the
  linker already ad-hoc signed), the header ``ncmds``/``sizeofcmds`` that command
  implies, the ``__LINKEDIT`` ``vmsize``/``filesize`` growth that exactly covers
  the signature, zero alignment padding in front of the blob and the embedded
  signature SuperBlob itself (validated: CodeDirectory page hashes recomputed over
  the signed bytes, special-slot hashes, entitlements). The architecture/slice
  set, every other load command, every section, all other ``__LINKEDIT`` data and
  the UUID must be byte-identical.
* ``tree`` - ``Contents/_CodeSignature/CodeResources`` (the seal) and
  ``Contents/CodeResources`` (a stapled ticket, only beside a seal); every other
  path must exist on both sides with identical content and execute bit, and every
  PE/Mach-O image found by content is delegated to the matching reader above.
  Inputs are directories or ``.zip``/``.tar`` payloads, inventoried by
  ``package_inputs`` (symlinks, duplicate members, aliases and bound violations
  FAIL). DMG/NSIS containers are verified as a signed container plus an extracted
  payload inventory: extract the payload and pass it here as a tree.

What this tool does **not** do: verify any cryptographic signature, certificate
chain, timestamp, notarization ticket or seal contents. Those are verified
separately by the native tools (``signtool verify``, ``codesign --verify``,
``stapler validate``, ``spctl``) on the native runners; every allowed entry
therefore records ``"verify_separately": true`` where a trust decision remains.

Report fields (``schema`` 1). Every report has ``verdict``, ``kind``, ``differences``,
``allowed_differences`` (empty unless PASS) and ``input_hashes``; the keys of
``input_hashes`` depend on the kind:

* ``pe`` - ``unsigned_sha256``, ``signed_sha256`` (whole files), ``unsigned_invariant_sha256``,
  ``signed_invariant_sha256`` (the file with the checksum field, security directory and certificate
  table removed) and ``signed_matches_invariant``.
* ``macho`` - ``unsigned_sha256``, ``signed_sha256`` and ``signed_matches_invariant``. The report also
  carries ``slices`` (index plus full architecture identity: cputype, cpusubtype, fat alignment; entries
  of ``allowed_differences`` for a fat slice repeat that ``architecture``).
* ``tree`` - ``unsigned_inventory_sha256``, ``signed_inventory_sha256`` and, for archive inputs, the
  archive file's own ``unsigned_sha256`` / ``signed_sha256``.

``macho`` and ``tree`` reports also carry ``entitlement_policy``: ``source`` (``explicit`` or
``inherited-from-unsigned``), ``file_sha256`` of the policy file and ``canonical_sha256`` of its
type-preserving canonical form (both ``null`` when inherited), so a release gate can see which policy
applied. ``signed_matches_invariant`` is structural, never a cryptographic trust statement.

Native trust obligations that this tool leaves open (``"verify_separately": true`` / blob entries with
``"cryptographic_signature_verified": false``): ``signtool verify`` of the Authenticode chain and
timestamp, ``codesign --verify`` of the signature and seal, ``stapler validate`` of tickets and
``spctl`` assessment. A PASS here plus those checks is the release evidence; either alone is not.
A DER entitlements slot is decoded (Apple's ``CESerializeCFDictionary`` encoding: an application-16
wrapper holding an INTEGER version and a context-16 dictionary, or a universal SET of entries) and
must canonically equal the XML entitlements slot and the declared policy; a disagreement is refused.

Exit codes of the CLI: 0 verdict PASS, 1 verdict FAIL (readable but unexpected
content), 2 invalid input or environment (missing/unreadable file, unsupported
``--kind``, not a PE/Mach-O/archive at all, bad arguments, I/O error). Exit 2
replaces any stale report with ``{"verdict": "ERROR"}``; success is never reported
when the comparison could not be performed.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import importlib.util
import json
import os
import plistlib
import stat
import struct
import sys
from pathlib import Path
from typing import Any

try:  # normal import (tests, `python -m`)
    import package_inputs
except ImportError:  # `python3 -I correspondence.py` puts no script directory on sys.path
    _spec = importlib.util.spec_from_file_location("package_inputs", Path(__file__).resolve().with_name("package_inputs.py"))
    package_inputs = importlib.util.module_from_spec(_spec)
    sys.modules["package_inputs"] = package_inputs
    _spec.loader.exec_module(package_inputs)

SCHEMA = 1
KINDS = ("pe", "macho", "tree")

# One class on purpose: a tree input that package_inputs refuses to read is the same
# "invalid input" a missing PE is, so callers catch a single type.
InputError = package_inputs.InputError

MAX_FILE_BYTES = 256 * 1024 * 1024
MAX_SECTIONS = 96  # PE format limit
MAX_CERTIFICATE_TABLE = 16 * 1024 * 1024
MAX_CERTIFICATES = 64  # a table of 8-byte records must not buy a million hash iterations
MAX_LOAD_COMMANDS = 4096
MAX_LOAD_COMMAND_BYTES = 1 << 20
MAX_FAT_ARCHES = 8
MAX_SUPERBLOB_BLOBS = 32
MAX_ENTITLEMENTS_BYTES = 1 << 20
# A binary plist can reference one object many times, so a few hundred bytes of input can describe an
# exponentially large *logical* value. The budgets below bound that logical value (every visit of every
# reference counts), not the input length, and are enforced before the canonical form is built.
MAX_PLIST_NODES = 20_000
MAX_PLIST_DEPTH = 32
MAX_PLIST_SCALAR_BYTES = 4 * 1024 * 1024


class Reject(Exception):
    """Readable input whose structure cannot be proven acceptable (a FAIL, not exit 2)."""

    def __init__(self, code: str, message: str, region: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.region = region

    def difference(self, side: str | None = None, **extra: Any) -> dict:
        item: dict[str, Any] = {"code": self.code, "message": str(self)}
        if side is not None:
            item["side"] = side
        if self.region is not None:
            item["region"] = self.region
        item.update(extra)
        return item


def difference(code: str, message: str, **extra: Any) -> dict:
    return {"code": code, "message": message, **extra}


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def align_up(value: int, boundary: int) -> int:
    return (value + boundary - 1) // boundary * boundary


def canonical_json(value: Any) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")


def read_regular_file(path: Path) -> bytes:
    """Bounded whole-file read of a regular, non-symlink file."""
    try:
        info = os.lstat(path)
    except OSError as error:
        raise InputError(f"cannot read {path}: {error.strerror}") from error
    if not stat.S_ISREG(info.st_mode):
        raise InputError(f"not a regular file: {path}")
    if info.st_size > MAX_FILE_BYTES:
        raise InputError(f"{path} is larger than {MAX_FILE_BYTES} bytes")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(path, flags)
        with os.fdopen(fd, "rb") as handle:
            # Sized by the checked ``st_size`` (one byte of slack detects growth): ``read(MAX_FILE_BYTES + 1)``
            # would reserve a 256 MiB buffer for every small file.
            data = handle.read(info.st_size + 1)
    except OSError as error:
        raise InputError(f"cannot read {path}: {error.strerror}") from error
    if len(data) != info.st_size:
        raise InputError(f"{path} changed size while being read")
    return data


class Reader:
    """Bounds-checked big/little endian field access; every overrun is a Reject."""

    def __init__(self, data: bytes, code: str) -> None:
        self.data = data
        self.code = code

    def unpack(self, fmt: str, offset: int):
        size = struct.calcsize(fmt)
        if offset < 0 or offset + size > len(self.data):
            raise Reject(self.code, f"truncated: need {size} bytes at offset {offset:#x} of {len(self.data):#x}")
        return struct.unpack_from(fmt, self.data, offset)

    def u16(self, offset: int) -> int:
        return self.unpack("<H", offset)[0]

    def u32(self, offset: int) -> int:
        return self.unpack("<I", offset)[0]


# ============================================================================ PE

PE_MACHINES = {0x014C: False, 0x8664: True, 0xAA64: True}  # machine -> PE32+?
WIN_CERT_REVISION_2 = 0x0200
WIN_CERT_TYPE_PKCS_SIGNED_DATA = 0x0002


class PeSection:
    def __init__(self, index, name, vsize, vaddr, rawsize, rawptr, characteristics):
        self.index, self.name = index, name
        self.vsize, self.vaddr, self.rawsize, self.rawptr = vsize, vaddr, rawsize, rawptr
        self.characteristics = characteristics

    @property
    def region(self) -> str:
        return f"section:{self.name}"

    @property
    def raw_end(self) -> int:
        return self.rawptr + self.rawsize


class PeImage:
    def __init__(self, data: bytes) -> None:
        self.data = data
        r = Reader(data, "pe-invalid-header")
        self._read_signature(r)
        nsections, base, opt_size = self._read_file_header(r)
        self._read_optional_header(r, base)
        if not 1 <= nsections <= MAX_SECTIONS:
            raise Reject("pe-invalid-header", f"section count {nsections} outside 1..{MAX_SECTIONS}")
        self.table_offset = self.opt + opt_size
        table_end = self.table_offset + 40 * nsections
        if table_end > self.size_of_headers or self.size_of_headers > len(data):
            raise Reject("pe-invalid-header", "section table does not fit in SizeOfHeaders / the file")
        self.sections = [self._section(r, index) for index in range(nsections)]
        self._validate_geometry()
        self.raw_end = max([self.size_of_headers] + [s.raw_end for s in self.sections if s.rawsize])
        self._validate_directories(r)

    def _read_signature(self, r: Reader) -> None:
        """Not a PE at all => the comparison cannot be performed (InputError, exit 2)."""
        data = self.data
        if len(data) < 0x40 or data[:2] != b"MZ":
            raise InputError("not a PE image: no MZ header")
        lfanew = r.u32(0x3C)
        if lfanew < 0x40 or lfanew + 24 > len(data) or data[lfanew : lfanew + 4] != b"PE\x00\x00":
            raise InputError("not a PE image: no PE signature")
        self.lfanew = lfanew

    def _read_file_header(self, r: Reader) -> tuple[int, int, int]:
        """The COFF header and the optional header's shape: ``(section count, directory base, optional header size)``."""
        (self.machine, nsections, self.timestamp, symbols_ptr, symbols_count, opt_size, _chars) = r.unpack(
            "<HHIIIHH", self.lfanew + 4
        )
        self.opt = opt = self.lfanew + 24
        magic = r.u16(opt)
        if magic not in (0x10B, 0x20B):
            raise Reject("pe-unsupported-optional-header", f"unsupported optional header magic {magic:#x}")
        self.pe32plus = magic == 0x20B
        if self.machine not in PE_MACHINES or PE_MACHINES[self.machine] != self.pe32plus:
            raise Reject("pe-unsupported-machine", f"unsupported machine {self.machine:#x} for optional header {magic:#x}")
        base, count_offset = (112, 108) if self.pe32plus else (96, 92)
        if opt_size != base + 16 * 8 or r.u32(opt + count_offset) != 16:
            raise Reject("pe-unsupported-optional-header", "optional header must carry exactly 16 data directories")
        if opt + opt_size > len(self.data):
            raise Reject("pe-invalid-header", "optional header extends past the file")
        if symbols_ptr or symbols_count:
            raise Reject("pe-unsupported-symbol-table", "COFF symbol table present (would be unauthenticated trailing data)")
        return nsections, base, opt_size

    def _read_optional_header(self, r: Reader, base: int) -> None:
        opt = self.opt
        self.section_alignment = r.u32(opt + 32)
        self.file_alignment = r.u32(opt + 36)
        self.size_of_image = r.u32(opt + 56)
        self.size_of_headers = r.u32(opt + 60)
        self.checksum_offset = opt + 64
        self.directories_offset = opt + base
        self.security_offset = opt + base + 4 * 8
        self.security = r.unpack("<II", self.security_offset)
        self.checksum = r.u32(self.checksum_offset)
        for name, value in (("FileAlignment", self.file_alignment), ("SectionAlignment", self.section_alignment)):
            if value == 0 or value & (value - 1):
                raise Reject("pe-invalid-header", f"{name} {value:#x} is not a power of two")
        if not 0x200 <= self.file_alignment <= 0x10000 or self.section_alignment < self.file_alignment:
            raise Reject("pe-invalid-header", "implausible FileAlignment/SectionAlignment")

    def _section(self, r: Reader, index: int) -> PeSection:
        offset = self.table_offset + 40 * index
        name, vsize, vaddr, rawsize, rawptr, relocs, lines, nrelocs, nlines, chars = r.unpack("<8sIIIIIIHHI", offset)
        if relocs or lines or nrelocs or nlines:
            raise Reject("pe-invalid-section", f"section {index} carries COFF relocations/line numbers")
        label = name.rstrip(b"\x00").decode("latin-1")
        return PeSection(index, label, vsize, vaddr, rawsize, rawptr, chars)

    def virtual_span(self, section: PeSection) -> int:
        return align_up(section.vsize or section.rawsize, self.section_alignment)

    def _validate_geometry(self) -> None:
        self._name_sections()
        for s in self.sections:
            if s.rawsize:
                self._validate_raw_range(s)
            if s.vaddr % self.section_alignment or s.vaddr < align_up(self.size_of_headers, self.section_alignment):
                raise Reject("pe-invalid-section-range", f"section {s.name} virtual address invalid", s.region)
            if s.vaddr + self.virtual_span(s) > self.size_of_image:
                raise Reject("pe-invalid-section-range", f"section {s.name} extends past SizeOfImage", s.region)
        for left, right in _adjacent(sorted((s for s in self.sections if s.rawsize), key=lambda s: s.rawptr)):
            if left.raw_end > right.rawptr:
                raise Reject("pe-invalid-section-overlap", f"sections {left.name} and {right.name} overlap in the file")
        for left, right in _adjacent(sorted(self.sections, key=lambda s: s.vaddr)):
            if left.vaddr + self.virtual_span(left) > right.vaddr:
                raise Reject(
                    "pe-invalid-section-virtual-overlap", f"sections {left.name} and {right.name} overlap in memory"
                )

    def _name_sections(self) -> None:
        """Give sections that share a name one that also holds their index."""
        names: dict[str, int] = {}
        for s in self.sections:
            names[s.name] = names.get(s.name, 0) + 1
        for s in self.sections:
            if names[s.name] > 1:
                s.name = f"{s.name}#{s.index}"

    def _validate_raw_range(self, s: PeSection) -> None:
        if s.rawptr < self.size_of_headers:
            raise Reject("pe-invalid-section-range", f"section {s.name} raw data starts inside the headers", s.region)
        if s.raw_end > len(self.data):
            raise Reject("pe-invalid-section-range", f"section {s.name} raw data extends past the file", s.region)
        if s.rawptr % self.file_alignment:
            raise Reject("pe-invalid-section-range", f"section {s.name} raw pointer is not file aligned", s.region)

    def _validate_directories(self, r: Reader) -> None:
        for index in range(16):
            if index == 4:  # security: a FILE offset, validated against the file in compare_pe
                continue
            rva, size = r.unpack("<II", self.directories_offset + 8 * index)
            if not (rva or size):
                continue
            inside_headers = rva + size <= self.size_of_headers
            inside_section = any(
                s.vaddr <= rva and rva + size <= s.vaddr + self.virtual_span(s) for s in self.sections
            )
            if not (inside_headers or inside_section):
                raise Reject("pe-invalid-data-directory", f"data directory {index} lies outside every section")


def _adjacent(items):
    return zip(items, items[1:])


def parse_win_certificates(table: bytes) -> list[dict]:
    """Strictly parse a WIN_CERTIFICATE table that must be consumed exactly."""
    if not table or len(table) % 8:
        raise Reject("pe-invalid-certificate-table", "certificate table is empty or not a multiple of 8 bytes")
    certificates, offset = [], 0
    while offset < len(table):
        if len(certificates) >= MAX_CERTIFICATES:
            raise Reject("pe-invalid-certificate-table", f"more than {MAX_CERTIFICATES} certificates")
        certificate, offset = _parse_win_certificate(table, offset)
        certificates.append(certificate)
    return certificates


def _parse_win_certificate(table: bytes, offset: int) -> tuple[dict, int]:
    """One WIN_CERTIFICATE record and the offset after its padding."""
    if offset + 8 > len(table):
        raise Reject("pe-invalid-certificate-table", "truncated WIN_CERTIFICATE header")
    length, revision, cert_type = struct.unpack_from("<IHH", table, offset)
    if revision != WIN_CERT_REVISION_2 or cert_type != WIN_CERT_TYPE_PKCS_SIGNED_DATA:
        raise Reject(
            "pe-invalid-certificate-table",
            f"WIN_CERTIFICATE revision/type {revision:#x}/{cert_type:#x} is not 0x0200/0x0002",
        )
    if length <= 8 or offset + length > len(table):
        raise Reject("pe-invalid-certificate-table", "WIN_CERTIFICATE length is empty or overruns the table")
    blob = table[offset + 8 : offset + length]
    _check_der_sequence(blob)
    advance = align_up(length, 8)
    if offset + advance > len(table) or table[offset + length : offset + advance].strip(b"\x00"):
        raise Reject("pe-invalid-certificate-table", "WIN_CERTIFICATE padding is missing or non-zero")
    return {"length": length, "sha256": sha256(blob)}, offset + advance


def _check_der_sequence(blob: bytes) -> None:
    """The body must be one DER ``SEQUENCE`` (PKCS#7 ContentInfo), spanning the blob up to zero padding."""
    if len(blob) < 2 or blob[0] != 0x30:
        raise Reject("pe-invalid-certificate-table", "certificate body is not a DER SEQUENCE")
    first = blob[1]
    if first < 0x80:
        header, body = 2, first
    else:
        count = first & 0x7F
        if not 1 <= count <= 4 or 2 + count > len(blob):
            raise Reject("pe-invalid-certificate-table", "unsupported DER length encoding")
        header, body = 2 + count, int.from_bytes(blob[2 : 2 + count], "big")
    total = header + body
    if total > len(blob) or blob[total:].strip(b"\x00"):
        raise Reject("pe-invalid-certificate-table", "DER SEQUENCE length does not match the certificate body")


def pe_masked_headers(image: PeImage) -> bytes:
    headers = bytearray(image.data[: image.size_of_headers])
    headers[image.checksum_offset : image.checksum_offset + 4] = b"\x00" * 4
    headers[image.security_offset : image.security_offset + 8] = b"\x00" * 8
    return bytes(headers)


def _read_certificate_table(s: PeImage, signed: bytes, differences: list[dict]) -> list[dict]:
    """The certificates; the table must be the exact terminal region, after the image content."""
    cert_offset, cert_size = s.security
    if cert_offset % 8 or cert_size > MAX_CERTIFICATE_TABLE:
        differences.append(difference("pe-invalid-certificate-table", "certificate table offset is not 8-byte aligned or is oversized", side="signed"))
        return []
    if cert_offset < s.raw_end:
        differences.append(difference("pe-invalid-certificate-table", "certificate table overlaps the image content", side="signed", offset=cert_offset))
        return []
    if cert_offset + cert_size > len(signed):
        differences.append(difference("pe-invalid-certificate-table", "certificate table extends past the end of the file", side="signed"))
        return []
    certificates: list[dict] = []
    try:
        certificates = parse_win_certificates(signed[cert_offset : cert_offset + cert_size])
    except Reject as reject:
        differences.append(reject.difference("signed"))
    if cert_offset + cert_size < len(signed):
        differences.append(
            difference(
                "pe-unauthenticated-trailing-data",
                "bytes follow the certificate table that no signature covers",
                offset=cert_offset + cert_size,
                size=len(signed) - (cert_offset + cert_size),
            )
        )
    return certificates


def _same_pe_geometry(u: PeImage, s: PeImage) -> bool:
    geometry_u = [(x.name, x.vsize, x.vaddr, x.rawsize, x.rawptr, x.characteristics) for x in u.sections]
    geometry_s = [(x.name, x.vsize, x.vaddr, x.rawsize, x.rawptr, x.characteristics) for x in s.sections]
    return geometry_u == geometry_s and u.raw_end == s.raw_end


def _compare_pe_sections(u: PeImage, unsigned: bytes, signed: bytes, differences: list[dict]) -> None:
    """Raw section data and the bytes between sections (both images have the same section table)."""
    for section in u.sections:
        if unsigned[section.rawptr : section.raw_end] != signed[section.rawptr : section.raw_end]:
            differences.append(difference("pe-section-changed", f"raw data of {section.name} differs", region=section.region))
    cursor = u.size_of_headers
    for section in sorted((x for x in u.sections if x.rawsize), key=lambda x: x.rawptr):
        if unsigned[cursor : section.rawptr] != signed[cursor : section.rawptr]:
            differences.append(difference("pe-section-changed", "bytes between sections differ", region=f"gap:{cursor:#x}"))
        cursor = max(cursor, section.raw_end)


def _compare_pe_overlay(end: int, cert_offset: int, unsigned: bytes, signed: bytes, differences: list[dict]) -> int:
    """The overlay (+ the alignment padding that signing appends), then the table's position; returns the padding."""
    overlay_u = unsigned[end:]
    padding = align_up(len(unsigned), 8) - len(unsigned)
    expected_offset = len(unsigned) + padding
    overlay_s = signed[end:cert_offset] if cert_offset >= end else b""
    if cert_offset != expected_offset or overlay_s[: len(overlay_u)] != overlay_u or len(overlay_s) != len(overlay_u) + padding:
        differences.append(
            difference("pe-overlay-changed", "overlay differs beyond signature alignment padding", region="overlay", expected_certificate_offset=expected_offset)
        )
    elif overlay_s[len(overlay_u) :].strip(b"\x00"):
        differences.append(difference("pe-signature-alignment-padding", "alignment padding before the certificate table is not zero", offset=len(unsigned), size=padding))
    return padding


def _pe_allowed(u: PeImage, s: PeImage, unsigned_size: int, padding: int, certificates: list[dict]) -> list[dict]:
    """The signature-only mutations of a pair without differences."""
    allowed: list[dict] = []
    cert_offset, cert_size = s.security
    if u.checksum != s.checksum:
        allowed.append({"code": "pe-checksum-field", "offset": s.checksum_offset, "unsigned": u.checksum, "signed": s.checksum})
    allowed.append(
        {
            "code": "pe-security-directory",
            "offset": s.security_offset,
            "unsigned": {"offset": 0, "size": 0},
            "signed": {"offset": cert_offset, "size": cert_size},
        }
    )
    if padding:
        allowed.append({"code": "pe-signature-alignment-padding", "offset": unsigned_size, "size": padding})
    allowed.append(
        {
            "code": "pe-certificate-table",
            "offset": cert_offset,
            "size": cert_size,
            "entries": len(certificates),
            "certificates": certificates,
            "verify_separately": True,
        }
    )
    return allowed


def compare_pe(unsigned: bytes, signed: bytes) -> dict:
    differences: list[dict] = []
    allowed: list[dict] = []
    hashes = {"unsigned_sha256": sha256(unsigned), "signed_sha256": sha256(signed)}

    def finish(invariant_unsigned=None, invariant_signed=None):
        hashes["unsigned_invariant_sha256"] = invariant_unsigned
        hashes["signed_invariant_sha256"] = invariant_signed
        hashes["signed_matches_invariant"] = invariant_unsigned is not None and invariant_unsigned == invariant_signed
        return differences, allowed, hashes

    images: dict[str, PeImage] = {}
    for side, data in (("unsigned", unsigned), ("signed", signed)):
        try:
            images[side] = PeImage(data)
        except Reject as reject:
            differences.append(reject.difference(side))
    if len(images) != 2:
        return finish()
    u, s = images["unsigned"], images["signed"]

    if u.security != (0, 0):
        differences.append(difference("pe-unsigned-input-has-certificate", "the unsigned input already carries a security directory", side="unsigned"))
    if s.security == (0, 0):
        differences.append(difference("pe-signed-input-has-no-certificate", "the signed input carries no certificate table", side="signed"))
    if differences:
        return finish()

    certificates = _read_certificate_table(s, signed, differences)

    # --- everything that is not signature material must be identical
    if pe_masked_headers(u) != pe_masked_headers(s):
        differences.append(difference("pe-header-changed", "headers differ outside the checksum and security directory", region="headers"))
    if not _same_pe_geometry(u, s):
        differences.append(difference("pe-section-changed", "section table differs", region="section-table"))
        return finish()
    _compare_pe_sections(u, unsigned, signed, differences)
    padding = _compare_pe_overlay(u.raw_end, s.security[0], unsigned, signed, differences)
    if differences:
        return finish()

    allowed += _pe_allowed(u, s, len(unsigned), padding, certificates)
    masked_u = pe_masked_headers(u) + unsigned[u.size_of_headers :]
    masked_s = pe_masked_headers(s) + signed[s.size_of_headers : len(unsigned)]
    return finish(sha256(masked_u), sha256(masked_s))


# ======================================================================== Mach-O

MH_MAGIC_64 = b"\xcf\xfa\xed\xfe"  # 0xFEEDFACF little endian
OTHER_THIN_MAGICS = (b"\xce\xfa\xed\xfe", b"\xfe\xed\xfa\xce", b"\xfe\xed\xfa\xcf")
FAT_MAGIC = b"\xca\xfe\xba\xbe"
FAT_MAGIC_64 = b"\xca\xfe\xba\xbf"
FAT_MAGIC_SWAPPED = (b"\xbe\xba\xfe\xca", b"\xbf\xba\xfe\xca")

LC_SEGMENT_64 = 0x19
LC_CODE_SIGNATURE = 0x1D
LC_UUID = 0x1B
KNOWN_LOAD_COMMANDS = {
    0x02: "LC_SYMTAB",
    0x0B: "LC_DYSYMTAB",
    0x0C: "LC_LOAD_DYLIB",
    0x0D: "LC_ID_DYLIB",
    0x0E: "LC_LOAD_DYLINKER",
    0x19: "LC_SEGMENT_64",
    0x1B: "LC_UUID",
    0x1D: "LC_CODE_SIGNATURE",
    0x1E: "LC_SEGMENT_SPLIT_INFO",
    0x20: "LC_LAZY_LOAD_DYLIB",
    0x22: "LC_DYLD_INFO",
    0x24: "LC_VERSION_MIN_MACOSX",
    0x26: "LC_FUNCTION_STARTS",
    0x27: "LC_DYLD_ENVIRONMENT",
    0x29: "LC_DATA_IN_CODE",
    0x2A: "LC_SOURCE_VERSION",
    0x2B: "LC_DYLIB_CODE_SIGN_DRS",
    0x2C: "LC_ENCRYPTION_INFO_64",
    0x2E: "LC_LINKER_OPTIMIZATION_HINT",
    0x31: "LC_NOTE",
    0x32: "LC_BUILD_VERSION",
    0x80000018: "LC_LOAD_WEAK_DYLIB",
    0x8000001C: "LC_RPATH",
    0x8000001F: "LC_REEXPORT_DYLIB",
    0x80000022: "LC_DYLD_INFO_ONLY",
    0x80000023: "LC_LOAD_UPWARD_DYLIB",
    0x80000028: "LC_MAIN",
    0x80000033: "LC_DYLD_EXPORTS_TRIE",
    0x80000034: "LC_DYLD_CHAINED_FIXUPS",
}
# Commands whose size is fixed by their on-disk struct (mach-o/loader.h).
FIXED_COMMAND_SIZES = {
    0x02: 24,  # LC_SYMTAB
    0x0B: 80,  # LC_DYSYMTAB
    0x1B: 24,  # LC_UUID
    0x1D: 16,  # LC_CODE_SIGNATURE
    0x1E: 16,  # LC_SEGMENT_SPLIT_INFO
    0x22: 48,  # LC_DYLD_INFO
    0x24: 16,  # LC_VERSION_MIN_MACOSX
    0x26: 16,  # LC_FUNCTION_STARTS
    0x29: 16,  # LC_DATA_IN_CODE
    0x2A: 16,  # LC_SOURCE_VERSION
    0x2B: 16,  # LC_DYLIB_CODE_SIGN_DRS
    0x2C: 24,  # LC_ENCRYPTION_INFO_64
    0x2E: 16,  # LC_LINKER_OPTIMIZATION_HINT
    0x31: 40,  # LC_NOTE
    0x80000022: 48,  # LC_DYLD_INFO_ONLY
    0x80000028: 24,  # LC_MAIN
    0x80000033: 16,  # LC_DYLD_EXPORTS_TRIE
    0x80000034: 16,  # LC_DYLD_CHAINED_FIXUPS
}
DYLIB_COMMANDS = (0x0C, 0x0D, 0x20, 0x80000018, 0x8000001F, 0x80000023)  # dylib_command: name at +8, 24 byte header
STRING_COMMANDS = (0x0E, 0x27, 0x8000001C)  # dylinker / rpath: lc_str at +8, 12 byte header
LINKEDIT_DATA_COMMANDS = (0x1D, 0x1E, 0x26, 0x29, 0x2B, 0x2E, 0x80000033, 0x80000034)  # (dataoff, datasize) at +8
LC_SYMTAB, LC_DYSYMTAB, LC_BUILD_VERSION, LC_MAIN = 0x02, 0x0B, 0x32, 0x80000028
LC_ENCRYPTION_INFO_64, LC_NOTE = 0x2C, 0x31
LC_DYLD_INFO, LC_DYLD_INFO_ONLY = 0x22, 0x80000022
CPU_TYPE_ARM64, CPU_TYPE_X86_64 = 0x0100000C, 0x01000007
FILE_TYPES = (2, 6, 8)  # MH_EXECUTE, MH_DYLIB, MH_BUNDLE
ZEROFILL_SECTION_TYPES = (0x01, 0x0C, 0x12)

SLOT_CODE_DIRECTORY, SLOT_REQUIREMENTS, SLOT_ENTITLEMENTS, SLOT_DER_ENTITLEMENTS = 0, 2, 5, 7
SLOT_ALTERNATE_FIRST, SLOT_ALTERNATE_LAST, SLOT_CMS = 0x1000, 0x1004, 0x10000
CSMAGIC_EMBEDDED_SIGNATURE = 0xFADE0CC0
CSMAGIC_CODEDIRECTORY = 0xFADE0C02
CSMAGIC_REQUIREMENTS = 0xFADE0C01
CSMAGIC_ENTITLEMENTS = 0xFADE7171
CSMAGIC_DER_ENTITLEMENTS = 0xFADE7172
CSMAGIC_BLOBWRAPPER = 0xFADE0B01
CS_ADHOC = 0x2
HASH_TYPES = {1: ("sha1", 20), 2: ("sha256", 32), 3: ("sha256-truncated", 20), 4: ("sha384", 48)}


class Command:
    def __init__(self, ident: int, offset: int, raw: bytes) -> None:
        self.ident, self.offset, self.raw = ident, offset, raw
        self.name = KNOWN_LOAD_COMMANDS[ident]


class Segment:
    def __init__(self, command: Command) -> None:
        raw = command.raw
        if len(raw) < 72:
            raise Reject("macho-invalid-load-commands", f"LC_SEGMENT_64 has size {len(raw)}, below its 72 byte header")
        (self.name_raw, self.vmaddr, self.vmsize, self.fileoff, self.filesize, self.maxprot, self.initprot, nsects, self.flags) = struct.unpack_from(
            "<16sQQQQiiII", raw, 8
        )
        self.name = self.name_raw.rstrip(b"\x00").decode("latin-1")
        if len(raw) != 72 + 80 * nsects:
            raise Reject("macho-invalid-load-commands", f"segment {self.name} command size does not match its section count")
        self.sections = []
        for index in range(nsects):
            sectname, segname, addr, size, offset, _align, _reloff, _nreloc, flags = struct.unpack_from(
                "<16s16sQQIIIII", raw, 72 + 80 * index
            )
            self.sections.append(
                {
                    "name": f"{segname.rstrip(b'\x00').decode('latin-1')}.{sectname.rstrip(b'\x00').decode('latin-1')}",
                    "addr": addr,
                    "size": size,
                    "offset": offset,
                    "flags": flags,
                    "zerofill": (flags & 0xFF) in ZEROFILL_SECTION_TYPES,
                }
            )
        self.command = command


def _bad_shape(command: Command, message: str) -> Reject:
    return Reject("macho-invalid-load-commands", f"{command.name}: {message}")


def _check_string_shape(command: Command, header: int) -> None:
    """A command with one name/path string behind a ``header`` byte fixed part."""
    raw, size = command.raw, len(command.raw)
    if size < header:
        raise _bad_shape(command, f"size {size} is below its {header} byte header")
    offset = struct.unpack_from("<I", raw, 8)[0]
    terminator = raw.find(b"\x00", offset) if header <= offset < size else -1
    if terminator < 0:
        raise _bad_shape(command, "name/path offset is outside the command or its string is not terminated")
    # loader.h: the command is padded with zero bytes, before the string (offset > header) and after it.
    if raw[header:offset].strip(b"\x00") or raw[terminator:].strip(b"\x00"):
        raise _bad_shape(command, "non-zero padding around the name/path string")


def check_command_shape(command: Command) -> None:
    """Minimum size and internal string offsets of a known command, before anything decodes it."""
    ident, raw = command.ident, command.raw
    size = len(raw)
    if ident == LC_SEGMENT_64:
        if size < 72:
            raise _bad_shape(command, f"size {size} is below its 72 byte header")
    elif ident in DYLIB_COMMANDS:
        _check_string_shape(command, 24)
    elif ident in STRING_COMMANDS:
        _check_string_shape(command, 12)
    elif ident == LC_BUILD_VERSION:
        if size < 24 or size != 24 + 8 * struct.unpack_from("<I", raw, 20)[0]:
            raise _bad_shape(command, "size does not match its tool count")
    elif ident not in FIXED_COMMAND_SIZES:
        raise _bad_shape(command, "no shape rule for this command")  # KNOWN_LOAD_COMMANDS and the rules must stay in step


def _first_overlap(spans: list[tuple[int, int, str]]) -> tuple[str, str] | None:
    """The names of the first two overlapping ``(start, end, name)`` spans, in address order."""
    for (_, left_end, left), (right_start, _, right) in _adjacent(sorted(spans)):
        if left_end > right_start:
            return left, right
    return None


def _file_backed(section: dict) -> bool:
    """The section has bytes in the file."""
    return bool(section["size"]) and not section["zerofill"]


class MachSlice:
    """One strictly parsed thin 64-bit little-endian Mach-O image."""

    def __init__(self, data: bytes) -> None:
        self.data = data
        r = Reader(data, "macho-invalid-header")
        if data[:4] != MH_MAGIC_64:
            if data[:4] in OTHER_THIN_MAGICS:
                raise Reject("macho-unsupported-format", "only 64-bit little-endian Mach-O images are supported")
            raise Reject("macho-invalid-header", "slice is not a 64-bit Mach-O image")
        self.cputype, self.cpusubtype, self.filetype, ncmds, sizeofcmds, self.flags, self.reserved = r.unpack("<iiIIIII", 4)
        if self.filetype not in FILE_TYPES:
            raise Reject("macho-unsupported-format", f"unsupported Mach-O file type {self.filetype}")
        if ncmds > MAX_LOAD_COMMANDS or sizeofcmds > MAX_LOAD_COMMAND_BYTES or 32 + sizeofcmds > len(data):
            raise Reject("macho-invalid-load-commands", "load command area is implausible or past the slice")
        self.ncmds, self.sizeofcmds = ncmds, sizeofcmds
        self.commands: list[Command] = []
        cursor = 32
        for _ in range(ncmds):
            command = self._read_command(cursor)
            self.commands.append(command)
            cursor += len(command.raw)
        if cursor != 32 + sizeofcmds:
            raise Reject("macho-invalid-load-commands", "sizeofcmds is larger than the commands it describes")
        self.segments = [Segment(c) for c in self.commands if c.ident == LC_SEGMENT_64]
        signatures = self._commands_of(LC_CODE_SIGNATURE)
        if len(signatures) > 1 or len(self._commands_of(LC_UUID)) > 1:
            raise Reject("macho-invalid-load-commands", "duplicate LC_CODE_SIGNATURE or LC_UUID")
        self.signature_command = signatures[0] if signatures else None
        self.dataoff = self.datasize = None
        if self.signature_command:
            self.dataoff, self.datasize = struct.unpack_from("<II", self.signature_command.raw, 8)
        self._validate_layout()

    def _commands_of(self, ident: int) -> list[Command]:
        return [c for c in self.commands if c.ident == ident]

    def _read_command(self, cursor: int) -> Command:
        """The load command at ``cursor``, with a known type, a valid size and a valid shape."""
        end = 32 + self.sizeofcmds
        if cursor + 8 > end:
            raise Reject("macho-invalid-load-commands", "ncmds runs past sizeofcmds")
        ident, size = struct.unpack_from("<II", self.data, cursor)
        if size < 8 or size % 8 or cursor + size > end:
            raise Reject("macho-invalid-load-commands", f"load command at {cursor:#x} has an invalid size")
        if ident not in KNOWN_LOAD_COMMANDS:
            raise Reject("macho-unknown-load-command", f"unknown load command {ident:#x}")
        expected = FIXED_COMMAND_SIZES.get(ident)
        if expected is not None and size != expected:
            raise Reject("macho-invalid-load-commands", f"{KNOWN_LOAD_COMMANDS[ident]} has size {size}, expected {expected}")
        command = Command(ident, cursor, self.data[cursor : cursor + size])
        check_command_shape(command)
        return command

    def _validate_layout(self) -> None:
        linkedits = [s for s in self.segments if s.name == "__LINKEDIT"]
        if len(linkedits) != 1:
            raise Reject("macho-invalid-linkedit-extent", "exactly one __LINKEDIT segment is required")
        self.linkedit = linkedit = linkedits[0]
        for segment in self.segments:
            self._validate_file_extent(segment)
        overlap = _first_overlap([(s.fileoff, s.fileoff + s.filesize, s.name) for s in self.segments if s.filesize])
        if overlap:
            raise Reject("macho-invalid-load-commands", f"segments {overlap[0]} and {overlap[1]} overlap in the file")
        if any(s.fileoff > linkedit.fileoff or s.vmaddr > linkedit.vmaddr for s in self.segments if s is not linkedit):
            raise Reject("macho-invalid-linkedit-extent", "__LINKEDIT is not the last segment")
        linkedit_end = linkedit.fileoff + linkedit.filesize
        if linkedit_end < len(self.data):
            raise Reject("macho-trailing-data", "bytes follow __LINKEDIT and are covered by no load command")
        if self.dataoff is not None and not (
            linkedit.fileoff <= self.dataoff and self.dataoff + self.datasize == linkedit_end == len(self.data)
        ):
            raise Reject("macho-invalid-linkedit-extent", "the code signature does not end __LINKEDIT and the slice")
        if 32 + self.sizeofcmds > self.first_data_offset():
            raise Reject("macho-invalid-load-commands", "load commands overlap section data")
        self._validate_virtual_geometry()
        self._validate_command_ranges()

    def _validate_file_extent(self, segment: Segment) -> None:
        """The segment lies inside the slice, and its file-backed sections inside the segment."""
        end = segment.fileoff + segment.filesize
        if end > len(self.data):
            raise Reject("macho-invalid-linkedit-extent", f"segment {segment.name} extends past the slice")
        for section in filter(_file_backed, segment.sections):
            if not (segment.fileoff <= section["offset"] and section["offset"] + section["size"] <= end):
                raise Reject("macho-invalid-load-commands", f"section {section['name']} lies outside its segment")

    def _validate_virtual_geometry(self) -> None:
        """Segments and sections must be coherent in memory as well as in the file."""
        for segment in self.segments:
            self._validate_memory_extent(segment)
        overlap = _first_overlap([(s.vmaddr, s.vmaddr + s.vmsize, s.name) for s in self.segments if s.vmsize])
        if overlap:
            raise Reject("macho-invalid-load-commands", f"segments {overlap[0]} and {overlap[1]} overlap in memory")

    @staticmethod
    def _validate_memory_extent(segment: Segment) -> None:
        bad = "macho-invalid-load-commands"
        if segment.vmaddr + segment.vmsize > 1 << 64:
            raise Reject(bad, f"segment {segment.name} wraps the address space")
        if segment.vmsize < segment.filesize:
            raise Reject(bad, f"segment {segment.name} maps fewer bytes in memory than it has in the file")
        sections = [s for s in segment.sections if s["size"]]
        for section in sections:
            if not (segment.vmaddr <= section["addr"] and section["addr"] + section["size"] <= segment.vmaddr + segment.vmsize):
                raise Reject(bad, f"section {section['name']} lies outside its segment in memory")
            if _file_backed(section) and section["offset"] - segment.fileoff != section["addr"] - segment.vmaddr:
                raise Reject(bad, f"section {section['name']} file offset and address disagree within its segment")
        section_spans = [(s["addr"], s["addr"] + s["size"], s["name"]) for s in sections]
        file_spans = [(s["offset"], s["offset"] + s["size"], s["name"]) for s in sections if _file_backed(s)]
        for overlap in (_first_overlap(section_spans), _first_overlap(file_spans)):
            if overlap:
                raise Reject(bad, f"sections {overlap[0]} and {overlap[1]} overlap")

    def _validate_command_ranges(self) -> None:
        """Offsets inside linkedit-resident commands must stay inside __LINKEDIT and off the signature."""
        # Cross-command dependencies are resolved before any command is judged, so the verdict cannot depend
        # on the order the commands are stored in: one symbol table, one dysymtab, and the dysymtab's
        # partitions are measured against that table (an absent table has no symbols).
        symtabs = self._commands_of(LC_SYMTAB)
        if len(symtabs) > 1 or len(self._commands_of(LC_DYSYMTAB)) > 1:
            raise Reject("macho-invalid-load-commands", "more than one LC_SYMTAB or LC_DYSYMTAB")
        symbols = struct.unpack_from("<I", symtabs[0].raw, 12)[0] if symtabs else 0
        for command in self.commands:
            self._validate_slice_range(command)
            for label, offset, size in self._linkedit_ranges(command, symbols):
                if size:
                    self._validate_linkedit_range(command, label, offset, size)

    def _validate_slice_range(self, command: Command) -> None:
        """Commands that point anywhere into the slice, not only into __LINKEDIT."""
        raw, limit = command.raw, len(self.data)
        problem = None
        if command.ident == LC_ENCRYPTION_INFO_64:
            cryptoff, cryptsize = struct.unpack_from("<II", raw, 8)
            if cryptsize and cryptoff + cryptsize > limit:
                problem = "encrypted range lies outside the slice"
        elif command.ident == LC_NOTE:
            offset, size = struct.unpack_from("<QQ", raw, 24)
            if size and offset + size > limit:
                problem = "note data lies outside the slice"
        elif command.ident == LC_MAIN and struct.unpack_from("<Q", raw, 8)[0] >= limit:
            problem = "entry offset lies outside the slice"
        if problem:
            raise Reject("macho-invalid-load-commands", f"{command.name}: {problem}")

    @staticmethod
    def _linkedit_ranges(command: Command, symbols: int) -> list[tuple[str, int, int]]:
        """``(label, offset, size)`` of every __LINKEDIT range the command names."""
        raw, ident = command.raw, command.ident
        if ident == LC_SYMTAB:
            symoff, nsyms, stroff, strsize = struct.unpack_from("<IIII", raw, 8)
            return [("symbols", symoff, nsyms * 16), ("strings", stroff, strsize)]
        if ident == LC_DYSYMTAB:
            values = struct.unpack_from("<18I", raw, 8)
            partitions = [(values[0], values[1]), (values[2], values[3]), (values[4], values[5])]
            if any(index + count > symbols for index, count in partitions):
                raise Reject("macho-invalid-load-commands", f"{command.name}: a symbol partition runs past the symbol table")
            return [
                ("toc", values[6], values[7] * 8), ("modules", values[8], values[9] * 56),
                ("extrefs", values[10], values[11] * 4), ("indirect", values[12], values[13] * 4),
                ("external relocations", values[14], values[15] * 8), ("local relocations", values[16], values[17] * 8),
            ]
        if ident in (LC_DYLD_INFO, LC_DYLD_INFO_ONLY):
            values = struct.unpack_from("<10I", raw, 8)
            return [(label, values[2 * i], values[2 * i + 1]) for i, label in enumerate(("rebase", "bind", "weak bind", "lazy bind", "exports"))]
        if ident in LINKEDIT_DATA_COMMANDS and ident != LC_CODE_SIGNATURE:
            return [("data", *struct.unpack_from("<II", raw, 8))]
        return []

    def _validate_linkedit_range(self, command: Command, label: str, offset: int, size: int) -> None:
        low, high = self.linkedit.fileoff, self.linkedit.fileoff + self.linkedit.filesize
        if offset < low or offset + size > high:
            raise Reject("macho-invalid-load-commands", f"{command.name}: {label} range lies outside __LINKEDIT")
        if self.dataoff is not None and offset < self.dataoff + self.datasize and offset + size > self.dataoff:
            raise Reject("macho-invalid-load-commands", f"{command.name}: {label} range overlaps the code signature")

    def first_data_offset(self) -> int:
        offsets = [s["offset"] for g in self.segments for s in g.sections if s["size"] and not s["zerofill"] and s["offset"]]
        offsets += [g.fileoff for g in self.segments if g.filesize and g.fileoff]
        return min(offsets) if offsets else len(self.data)

    @property
    def page_size(self) -> int:
        return 0x4000 if self.cputype == CPU_TYPE_ARM64 else 0x1000

    @property
    def non_signature_commands(self) -> list[Command]:
        return [c for c in self.commands if c.ident != LC_CODE_SIGNATURE]

    @property
    def linkedit_data_end(self) -> int:
        """End of linkedit content that is not the signature."""
        return self.dataoff if self.dataoff is not None else self.linkedit.fileoff + self.linkedit.filesize


def masked_linkedit_command(segment: Segment) -> bytes:
    """The raw ``__LINKEDIT`` command with vmsize (bytes 32-40) and filesize (bytes 48-56) zeroed."""
    raw = bytearray(segment.command.raw)
    raw[32:40] = b"\x00" * 8
    raw[48:56] = b"\x00" * 8
    return bytes(raw)


def command_region(command: Command) -> str:
    if command.ident == LC_SEGMENT_64:
        return f"load-command:{command.name}:{command.raw[8:24].rstrip(b'\x00').decode('latin-1')}"
    return f"load-command:{command.name}"


# ---- embedded signature --------------------------------------------------------


class PlistRefused(ValueError):
    """A plist this tool will not compare: over budget, or a shape it cannot represent exactly."""


class _PlistWalk:
    """The state of one ``check_plist_budget`` walk."""

    END = object()  # no node is left (``None`` is a value)

    def __init__(self) -> None:
        self.nodes = self.scalar_bytes = 0
        self.ancestors: set[int] = set()  # containers on the current path only
        self.frames: list[tuple[Any, int, bool]] = []  # (child iterator, container id, is a dictionary)

    def visit(self, node: Any) -> None:
        self.nodes += 1
        if self.nodes > MAX_PLIST_NODES:
            raise PlistRefused(f"more than {MAX_PLIST_NODES} values (expansion budget)")
        if len(self.frames) + 1 > MAX_PLIST_DEPTH:
            raise PlistRefused(f"nested deeper than {MAX_PLIST_DEPTH} levels (budget)")
        if isinstance(node, (str, bytes, bytearray)):
            self._count_bytes(len(node))
        elif isinstance(node, (list, dict)):
            self._enter(node)

    def _enter(self, node: list | dict) -> None:
        ident = id(node)
        if ident in self.ancestors:
            raise PlistRefused("a container contains itself (cyclic reference)")
        self.ancestors.add(ident)
        is_dict = isinstance(node, dict)
        self.frames.append((iter(node.items() if is_dict else node), ident, is_dict))

    def _count_bytes(self, size: int) -> None:
        self.scalar_bytes += size
        if self.scalar_bytes > MAX_PLIST_SCALAR_BYTES:
            raise PlistRefused(f"more than {MAX_PLIST_SCALAR_BYTES} bytes of strings and data (expansion budget)")

    def next_node(self) -> Any:
        """Advance to the next unvisited node, closing exhausted containers on the way; ``END`` when none is left."""
        while self.frames:
            children, ident, is_dict = self.frames[-1]
            child = next(children, self.END)
            if child is self.END:
                self.frames.pop()
                self.ancestors.discard(ident)
                continue
            return self._dictionary_value(*child) if is_dict else child
        return self.END

    def _dictionary_value(self, key: Any, value: Any) -> Any:
        if not isinstance(key, str):
            raise PlistRefused(f"dictionary key {key!r} is not a string key")
        self._count_bytes(len(key))
        return value


def check_plist_budget(value: Any) -> None:
    """Walk the logical value (shared references expanded) and refuse it past the node/depth/byte budgets.

    Children are visited lazily: each container keeps only an iterator, so the pending state is one frame per
    nesting level (at most ``MAX_PLIST_DEPTH``) however wide a container is, and every visit is counted before the
    next child is even produced. The work and allocation done are therefore bounded by the budget, not by the
    fan-out the input claims. A container that contains itself (directly or through descendants) is refused as a
    cycle; a shared acyclic sub-structure is expanded and counted at every reference. Dictionary keys must be
    strings.
    """
    walk = _PlistWalk()
    node: Any = value
    while node is not walk.END:
        walk.visit(node)
        node = walk.next_node()


def _canonical_scalar(value: Any) -> list | None:
    """The canonical form of a value that holds no other value, else ``None``."""
    if value is None:  # "no entitlements slot at all", distinct from an empty dictionary
        return ["absent"]
    if isinstance(value, bool):  # before int: bool is an int subclass
        return ["bool", value]
    if isinstance(value, int):
        return ["int", str(value)]
    if isinstance(value, float):
        return ["real", "nan" if value != value else value.hex()]
    if isinstance(value, str):
        return ["string", value]
    if isinstance(value, (bytes, bytearray)):
        return ["data", bytes(value).hex()]
    if isinstance(value, datetime.datetime):
        return ["date", value.isoformat()]
    if isinstance(value, plistlib.UID):
        return ["uid", value.data]
    return None


def canonical_plist(value: Any) -> Any:
    """A JSON-able, type-preserving form of a decoded plist (``True`` is not ``1`` is not ``1.0``).

    Callers apply ``check_plist_budget`` first; keys are never coerced (a non-string key is refused).
    """
    scalar = _canonical_scalar(value)
    if scalar is not None:
        return scalar
    if isinstance(value, list):
        return ["array", [canonical_plist(item) for item in value]]
    if isinstance(value, dict):
        for key in value:
            if not isinstance(key, str):
                raise PlistRefused(f"dictionary key {key!r} is not a string key")
        return ["dict", {key: canonical_plist(item) for key, item in value.items()}]
    raise PlistRefused(f"unsupported plist value type {type(value).__name__}")


def canonical_plist_sha256(value: Any) -> str:
    return sha256(canonical_json(canonical_plist(value)))


def decode_entitlements_dict(payload: bytes, fmt, code: str, label: str) -> dict:
    """Decode an entitlements plist; it must be a dictionary of plist values."""
    if len(payload) > MAX_ENTITLEMENTS_BYTES:
        raise Reject(code, f"{label} is oversized")
    try:
        value = plistlib.loads(payload, fmt=fmt)
        check_plist_budget(value)  # logical size first: shared references must not be expanded unchecked
        canonical_plist(value)  # every nested value must be a type this tool can compare exactly
    except PlistRefused as error:
        raise Reject(code, f"{label} is refused: {error}") from error
    except Exception as error:  # plistlib raises several unrelated types
        raise Reject(code, f"{label} does not parse: {type(error).__name__}") from error
    if not isinstance(value, dict):
        raise Reject(code, f"{label} is not a dictionary")
    return value


# --- DER entitlements (Apple CoreEntitlements encoding) --------------------------------------
#
# The signed slot is produced by `CESerializeCFDictionary` (see Security's signer.cpp). Its
# shape, from the public `apple-codesign` decoder (src/plist_der.rs):
#   top level  : application-16 wrapper { INTEGER version, dictionary }
#                or a universal SET (0x31) of dictionary entries
#   dictionary : context-16 constructed (0xB0) of SEQUENCE { UTF8String key, value }
#   values     : BOOLEAN (0x01), INTEGER (0x02), UTF8String (0x0C), SEQUENCE array (0x30),
#                context-16 dictionary (0xB0)
# Only definite, minimal-length encodings are accepted. The decoded value is compared with the
# XML slot through canonical_plist, so the two representations must carry identical semantics.

MAX_DER_DEPTH = 16
MAX_DER_VALUES = 4096
_TAG_BOOLEAN = 0x01
_TAG_INTEGER = 0x02
_TAG_UTF8_STRING = 0x0C
_TAG_SEQUENCE = 0x30
_TAG_SET = 0x31
_TAG_APPLICATION_16 = 0x70
_TAG_DICTIONARY = 0xB0


class DerReader:
    """A bounded DER TLV reader over one byte buffer of the entitlements encoding."""

    def __init__(
        self,
        data: bytes,
        code: str = "macho-invalid-entitlements",
        label: str = "DER entitlements",
        budget: list[int] | None = None,
    ) -> None:
        self.data = data
        self.code = code
        self.label = label
        # One slot-wide value budget: nested readers share the same counter, so a
        # fan-out of small arrays cannot multiply the advertised limit.
        self.budget = [0] if budget is None else budget

    def refuse(self, detail: str) -> "Reject":
        return Reject(self.code, f"{self.label}: {detail}")

    def tlv(self, offset: int = 0) -> tuple[int, bytes, int]:
        """Read one TLV; return (tag, body, next_offset)."""
        data = self.data
        limit = len(data)
        if offset >= limit:
            raise self.refuse("truncated value")
        tag = data[offset]
        if tag & 0x1F == 0x1F:
            raise self.refuse("high-tag-number form is not used by entitlements")
        length, offset = self._length(offset + 1)
        if length > limit - offset:
            raise self.refuse("value overruns the slot")
        self.budget[0] += 1
        if self.budget[0] > MAX_DER_VALUES:
            raise self.refuse("more values than the slot may carry")
        return tag, data[offset : offset + length], offset + length

    def _length(self, offset: int) -> tuple[int, int]:
        """The definite, minimal length at ``offset`` and the offset after it."""
        data, limit = self.data, len(self.data)
        if offset >= limit:
            raise self.refuse("truncated length")
        first = data[offset]
        offset += 1
        if first < 0x80:
            return first, offset
        count = first & 0x7F
        if first == 0x80 or not 1 <= count <= 4:
            raise self.refuse("indefinite or implausible length")
        if offset + count > limit:
            raise self.refuse("truncated length")
        raw = data[offset : offset + count]
        if raw[0] == 0:
            raise self.refuse("non-minimal length")
        length = int.from_bytes(raw, "big")
        if length < 0x80:
            raise self.refuse("non-minimal long-form length")
        return length, offset + count

    def value(self, tag: int, body: bytes, depth: int) -> Any:
        if depth > MAX_DER_DEPTH:
            raise self.refuse("nesting deeper than the entitlements bound")
        if tag == _TAG_BOOLEAN:
            return self._boolean(body)
        if tag == _TAG_INTEGER:
            return self._integer(body)
        if tag == _TAG_UTF8_STRING:
            try:
                return body.decode("utf-8", "strict")
            except UnicodeDecodeError as error:
                raise self.refuse("a string is not UTF-8") from error
        if tag == _TAG_SEQUENCE:
            return self.array(body, depth + 1)
        if tag == _TAG_DICTIONARY:
            return self.dictionary_entries(body, depth + 1)
        raise Reject("macho-der-entitlements-unsupported", f"{self.label}: tag {tag:#x} has no plist meaning")

    def _boolean(self, body: bytes) -> bool:
        if body == b"\x00":
            return False
        if body == b"\xff":
            return True
        raise self.refuse("a BOOLEAN is not DER true or false")

    def _integer(self, body: bytes) -> int:
        if not 1 <= len(body) <= 8:
            raise self.refuse("an INTEGER is outside the plist integer range")
        if len(body) > 1 and body[0] == 0 and body[1] < 0x80:
            raise self.refuse("non-minimal INTEGER")
        if len(body) > 1 and body[0] == 0xFF and body[1] >= 0x80:
            raise self.refuse("non-minimal INTEGER")
        return int.from_bytes(body, "big", signed=True)

    def array(self, body: bytes, depth: int) -> list[Any]:
        reader = DerReader(body, self.code, self.label, self.budget)
        items: list[Any] = []
        offset = 0
        while offset < len(body):
            tag, raw, offset = reader.tlv(offset)
            items.append(reader.value(tag, raw, depth))
        return items

    def dictionary_entries(self, body: bytes, depth: int) -> dict:
        reader = DerReader(body, self.code, self.label, self.budget)
        result: dict[str, Any] = {}
        offset = 0
        while offset < len(body):
            tag, entry, offset = reader.tlv(offset)
            if tag != _TAG_SEQUENCE:
                raise self.refuse("a dictionary entry is not a SEQUENCE")
            entry_reader = DerReader(entry, self.code, self.label, self.budget)
            key_tag, key, cursor = entry_reader.tlv(0)
            if key_tag != _TAG_UTF8_STRING:
                raise self.refuse("a dictionary key is not a UTF8String")
            key = entry_reader.value(key_tag, key, depth)
            value_tag, value, cursor = entry_reader.tlv(cursor)
            if cursor != len(entry):
                raise self.refuse("a dictionary entry carries trailing bytes")
            if key in result:
                raise self.refuse(f"duplicate dictionary key {key!r}")
            result[key] = entry_reader.value(value_tag, value, depth)
        return result


def decode_entitlements_der(payload: bytes) -> dict:
    """Decode the DER entitlements slot into the same Python values as the XML slot."""
    code = "macho-invalid-entitlements"
    label = "DER entitlements"
    if len(payload) > MAX_ENTITLEMENTS_BYTES:
        raise Reject(code, f"{label} is oversized")
    reader = DerReader(payload, code, label)
    tag, body, cursor = reader.tlv()
    if cursor != len(payload):
        raise Reject(code, f"{label} carries trailing bytes")
    if tag == _TAG_APPLICATION_16:
        wrapper = DerReader(body, code, label, reader.budget)
        version_tag, version, offset = wrapper.tlv()
        if version_tag != _TAG_INTEGER or version != b"\x01":
            raise Reject(code, f"{label} version is not 1")
        value_tag, value, offset = wrapper.tlv(offset)
        if offset != len(body):
            raise Reject(code, f"{label} wrapper carries trailing bytes")
        decoded = wrapper.value(value_tag, value, 0)
    elif tag == _TAG_SET:
        decoded = reader.dictionary_entries(body, 0)
    else:
        raise Reject(code, f"{label} is not an application-16 wrapper or a SET")
    if not isinstance(decoded, dict):
        raise Reject(code, f"{label} is not a dictionary")
    return decoded


class SignatureInfo:
    def __init__(self) -> None:
        self.report: dict[str, Any] = {}
        self.entitlements: Any = None  # decoded plist from the XML entitlements blob, or None


def parse_blob_header(region: bytes, offset: int, code: str) -> tuple[int, int]:
    if offset < 0 or offset + 8 > len(region):
        raise Reject(code, "blob header outside the signature")
    magic, length = struct.unpack_from(">II", region, offset)
    if length < 8 or offset + length > len(region):
        raise Reject(code, f"blob {magic:#x} length overruns the signature")
    return magic, length


def _is_code_directory(slot: int) -> bool:
    return slot == SLOT_CODE_DIRECTORY or SLOT_ALTERNATE_FIRST <= slot <= SLOT_ALTERNATE_LAST


def _expected_magic(slot: int) -> int | None:
    if _is_code_directory(slot):
        return CSMAGIC_CODEDIRECTORY
    return {
        SLOT_REQUIREMENTS: CSMAGIC_REQUIREMENTS,
        SLOT_ENTITLEMENTS: CSMAGIC_ENTITLEMENTS,
        SLOT_DER_ENTITLEMENTS: CSMAGIC_DER_ENTITLEMENTS,
        SLOT_CMS: CSMAGIC_BLOBWRAPPER,
    }.get(slot)


def _superblob(region: bytes, code: str) -> tuple[bytes, int]:
    """The SuperBlob's own bytes and its blob count."""
    if len(region) < 12:
        raise Reject(code, "signature region is smaller than a SuperBlob header")
    magic, length, count = struct.unpack_from(">III", region, 0)
    if magic != CSMAGIC_EMBEDDED_SIGNATURE:
        raise Reject(code, f"SuperBlob magic {magic:#x} is not an embedded signature")
    # `length` is authoritative. Real codesign leaves non-zero allocation bytes
    # between the SuperBlob end and the LC_CODE_SIGNATURE `datasize` when it
    # replaces an existing signature (verified on macOS 26: the tail is the
    # previous signature's bytes). That tail is not covered by the CodeDirectory
    # and the kernel ignores it, so it is neither evidence nor a reason to refuse
    # an otherwise valid signature.
    if not 12 <= length <= len(region):
        raise Reject(code, "SuperBlob length is inconsistent with LC_CODE_SIGNATURE")
    if not 1 <= count <= MAX_SUPERBLOB_BLOBS or 12 + 8 * count > length:
        raise Reject(code, "SuperBlob blob count is implausible")
    return region[:length], count


def _read_blobs(region: bytes, count: int, code: str) -> dict[int, bytes]:
    """Every blob by slot: known slots with their magic, each once, and no two blobs overlapping."""
    blobs: dict[int, bytes] = {}
    spans = []
    for index in range(count):
        slot, offset = struct.unpack_from(">II", region, 12 + 8 * index)
        blob_magic, blob_length = parse_blob_header(region, offset, code)
        if offset < 12 + 8 * count:
            raise Reject(code, "blob overlaps the SuperBlob index")
        if slot in blobs:
            raise Reject(code, f"duplicate slot {slot:#x}")
        blobs[slot] = region[offset : offset + blob_length]
        spans.append((offset, offset + blob_length))
        expected = _expected_magic(slot)
        if expected is None:
            raise Reject("macho-unsupported-signature-slot", f"signature slot {slot:#x} is not understood")
        if blob_magic != expected:
            raise Reject(code, f"slot {slot:#x} has magic {blob_magic:#x}, expected {expected:#x}")
    for (_, left_end), (right_start, _) in _adjacent(sorted(spans)):
        if left_end > right_start:
            raise Reject(code, "signature blobs overlap")
    return blobs


def _slot_sha256(blob: bytes | None) -> str | None:
    return sha256(blob) if blob is not None else None


def _decode_entitlement_slots(blobs: dict[int, bytes]) -> tuple[Any, Any]:
    """The decoded XML and DER entitlements slots (``None`` for an absent one), which must agree."""
    xml_value = der_value = None
    if SLOT_ENTITLEMENTS in blobs:
        xml_value = decode_entitlements_dict(blobs[SLOT_ENTITLEMENTS][8:], plistlib.FMT_XML, "macho-invalid-entitlements", "entitlements plist")
    if SLOT_DER_ENTITLEMENTS in blobs:
        der_value = decode_entitlements_der(blobs[SLOT_DER_ENTITLEMENTS][8:])
    if xml_value is not None and der_value is not None and canonical_plist(xml_value) != canonical_plist(der_value):
        # Both forms are read by the OS. A signature that carries two different entitlement sets is
        # ambiguous, not a preference: fail closed rather than pick one.
        raise Reject("macho-entitlements-disagree", "the XML and DER entitlements slots carry different entitlements")
    return xml_value, der_value


def parse_signature(slice_: MachSlice, *, signed: bool = True) -> SignatureInfo:
    """Validate the SuperBlob at the slice's LC_CODE_SIGNATURE (structure, not trust).

    ``signed=False`` is for an *unsigned input* that already carries a linker (ad-hoc) signature: it gets
    the identical bounded structural checks, relaxing only the CMS-wrapper and ad-hoc requirements.
    """
    code = "macho-invalid-signature-blob"
    region, count = _superblob(slice_.data[slice_.dataoff : slice_.dataoff + slice_.datasize], code)
    blobs = _read_blobs(region, count, code)
    if SLOT_CODE_DIRECTORY not in blobs:
        raise Reject(code, "no primary CodeDirectory")
    cms = blobs.get(SLOT_CMS)
    if signed and (cms is None or len(cms) <= 8):
        raise Reject("macho-adhoc-signature", "no CMS signature wrapper: ad-hoc signatures are not an acceptable signed output")

    info = SignatureInfo()
    directories = [validate_code_directory(slot, blobs, slice_, allow_adhoc=not signed) for slot in sorted(blobs) if _is_code_directory(slot)]
    if len({d["identifier"] for d in directories}) != 1 or len({d["code_limit"] for d in directories}) != 1:
        raise Reject(code, "CodeDirectories disagree on identifier or code limit")
    xml_value, der_value = _decode_entitlement_slots(blobs)
    info.entitlements = xml_value if xml_value is not None else der_value
    info.report = {
        "dataoff": slice_.dataoff,
        "datasize": slice_.datasize,
        "superblob_length": len(region),
        "code_directory": directories[0],
        "alternate_code_directories": len(directories) - 1,
        "entitlements_sha256": _slot_sha256(blobs.get(SLOT_ENTITLEMENTS)),
        "entitlements_der_sha256": _slot_sha256(blobs.get(SLOT_DER_ENTITLEMENTS)),
        "entitlements_der_cross_checked": xml_value is not None and der_value is not None,
        "cms_sha256": _slot_sha256(cms),
        "cryptographic_signature_verified": False,
        "verify_separately": True,
    }
    return info


# CodeDirectory versions this tool implements, with their full fixed header sizes (cs_blobs.h):
#   0x20001 base (through spare2) / 0x20100 + scatterOffset / 0x20200 + teamOffset /
#   0x20300 + spare3, codeLimit64 / 0x20400 + execSegBase, execSegLimit, execSegFlags /
#   0x20500 + runtime, preEncryptOffset.
# Anything else (older, between layouts, or newer) is refused, never read as "an 88-byte header".
CODE_DIRECTORY_HEADER_SIZES = {0x20001: 44, 0x20100: 48, 0x20200: 52, 0x20300: 64, 0x20400: 88, 0x20500: 96}


HASHED_SLOTS = (SLOT_REQUIREMENTS, SLOT_ENTITLEMENTS, SLOT_DER_ENTITLEMENTS)  # special slots whose blob is in the SuperBlob


class _CodeDirectory:
    """One CodeDirectory blob. The methods are called in the order they are written in, each once."""

    code = "macho-invalid-signature-blob"
    unsupported = "macho-unsupported-signature-layout"
    mismatch = "macho-code-directory-hash-mismatch"

    def __init__(self, blob: bytes) -> None:
        self.blob = blob
        if len(blob) < 44:
            raise Reject(self.code, "CodeDirectory is truncated")
        (_magic, self.length, self.version, self.flags, self.hash_offset, self.ident_offset, self.n_special, self.n_code, self.code_limit) = struct.unpack_from(
            ">IIIIIIIII", blob, 0
        )
        self.hash_size, self.hash_type, _platform, self.page_log2 = struct.unpack_from(">BBBB", blob, 36)
        if self.length != len(blob):
            raise Reject(self.code, "CodeDirectory length disagrees with its blob")
        header_size = CODE_DIRECTORY_HEADER_SIZES.get(self.version)
        if header_size is None:
            raise Reject(self.unsupported, f"CodeDirectory version {self.version:#x} is not an implemented layout")
        if len(blob) < header_size:
            raise Reject(self.code, "CodeDirectory header is truncated")
        if self.ident_offset < header_size or self.ident_offset >= self.length:  # structure before layout selectors
            raise Reject(self.code, "CodeDirectory identifier offset is invalid")
        self.header_size = header_size

    def _u32(self, offset: int) -> int:
        return struct.unpack_from(">I", self.blob, offset)[0]

    def read_versioned_fields(self) -> None:
        """The fields that later header versions added; an unimplemented layout selector must be zero."""
        version = self.version
        if self._u32(40):
            raise Reject(self.unsupported, "CodeDirectory spare2 field is not zero")
        if version >= 0x20100 and self._u32(44):
            raise Reject(self.unsupported, "CodeDirectory declares scatter vector pages, which this tool does not implement")
        self.team_offset = self._u32(48) if version >= 0x20200 else 0
        if version >= 0x20300:
            self._read_code_limit64()
        if version >= 0x20400:
            exec_base, exec_limit = struct.unpack_from(">QQ", self.blob, 64)
            if exec_base + exec_limit > self.code_limit:
                raise Reject(self.code, "CodeDirectory executable segment lies outside the signed range")
        if version >= 0x20500 and self._u32(92):
            raise Reject(self.unsupported, "CodeDirectory declares pre-encryption hashes, which this tool does not implement")

    def _read_code_limit64(self) -> None:
        if self._u32(52):
            raise Reject(self.unsupported, "CodeDirectory spare3 field is not zero")
        # Apple's reader (CodeDirectory::signingLimit) uses codeLimit64 whenever it is non-zero and ignores
        # the 32-bit field then, so whatever that field holds is not a format condition. The effective limit
        # is still compared exactly with ``dataoff`` and hashed below.
        self.code_limit = struct.unpack_from(">Q", self.blob, 56)[0] or self.code_limit

    def check_coverage(self, dataoff: int, *, allow_adhoc: bool) -> None:
        """The hash type, and the pages: they cover exactly the bytes before the signature."""
        if self.hash_type not in HASH_TYPES or HASH_TYPES[self.hash_type][1] != self.hash_size:
            raise Reject(self.code, f"unsupported CodeDirectory hash type {self.hash_type} / size {self.hash_size}")
        self.algorithm = HASH_TYPES[self.hash_type][0]
        self.hash_name = {"sha1": "sha1", "sha256": "sha256", "sha256-truncated": "sha256", "sha384": "sha384"}[self.algorithm]
        if self.flags & CS_ADHOC and not allow_adhoc:
            raise Reject("macho-adhoc-signature", "CodeDirectory is flagged ad-hoc")
        if self.code_limit != dataoff:
            raise Reject(self.code, "CodeDirectory does not cover exactly the bytes before the signature")
        if self.page_log2 and not 12 <= self.page_log2 <= 16:
            raise Reject(self.code, f"implausible CodeDirectory page size 2^{self.page_log2}")
        self.page = (1 << self.page_log2) if self.page_log2 else self.code_limit or 1
        expected_slots = -(-self.code_limit // self.page) if self.code_limit else 0
        if self.n_code != expected_slots or self.n_special > 255:
            raise Reject(self.code, "CodeDirectory slot counts do not match the code limit")

    def read_names(self) -> None:
        """The identifier and the team identifier; both lie outside the hash arrays."""
        blob, hashes_end = self.blob, self.hash_offset + self.n_code * self.hash_size
        end = blob.find(b"\x00", self.ident_offset)
        if end < 0:
            raise Reject(self.code, "CodeDirectory identifier is not terminated")
        if self.hash_offset < max(self.header_size, end + 1) + self.n_special * self.hash_size or hashes_end > self.length:
            raise Reject(self.code, "CodeDirectory hash arrays are out of range")
        self.identifier = blob[self.ident_offset : end].decode("utf-8", "replace")
        self.team = None
        if self.team_offset:
            team_end = blob.find(b"\x00", self.team_offset) if self.header_size <= self.team_offset < self.length else -1
            hashes_start = self.hash_offset - self.n_special * self.hash_size
            if team_end < 0 or (self.team_offset < hashes_end and team_end >= hashes_start):
                raise Reject(self.code, "CodeDirectory team identifier offset is invalid")
            self.team = blob[self.team_offset : team_end].decode("utf-8", "replace")

    def _digest(self, chunk: bytes) -> bytes:
        return hashlib.new(self.hash_name, chunk).digest()[: self.hash_size]

    def _recorded(self, slot: int) -> bytes:
        """The hash recorded for a code page (from 0) or, below 0, a special slot."""
        return self.blob[self.hash_offset + slot * self.hash_size : self.hash_offset + (slot + 1) * self.hash_size]

    def check_pages(self, data: bytes) -> None:
        for index in range(self.n_code):
            start = index * self.page
            if self._digest(data[start : min(start + self.page, self.code_limit)]) != self._recorded(index):
                raise Reject(self.mismatch, f"code page {index} hash does not match the signed bytes")

    def check_special_slots(self, blobs: dict[int, bytes]) -> dict[int, str]:
        """The recorded special-slot hashes that are not zero, by slot."""
        special_hashes: dict[int, str] = {}
        for special in range(1, self.n_special + 1):
            recorded = self._recorded(-special)
            populated = bool(recorded.strip(b"\x00"))
            if special in HASHED_SLOTS:
                self._check_hashed_slot(special, recorded, blobs.get(special))
            elif special not in (1, 3, 4, 6) and populated:
                raise Reject(self.code, f"special slot {special} is populated but unknown")
            if populated:
                special_hashes[special] = recorded.hex()
        for special in HASHED_SLOTS:
            if special in blobs and special > self.n_special:
                raise Reject(self.mismatch, f"blob for special slot {special} is not hashed by the CodeDirectory")
        return special_hashes

    def _check_hashed_slot(self, special: int, recorded: bytes, blob: bytes | None) -> None:
        if blob is None:
            if recorded.strip(b"\x00"):
                raise Reject(self.mismatch, f"special slot {special} is hashed but its blob is absent")
        elif self._digest(blob) != recorded:
            raise Reject(self.mismatch, f"special slot {special} hash does not match its blob")


def validate_code_directory(slot: int, blobs: dict[int, bytes], slice_: MachSlice, *, allow_adhoc: bool = False) -> dict:
    directory = _CodeDirectory(blobs[slot])
    directory.read_versioned_fields()
    directory.check_coverage(slice_.dataoff, allow_adhoc=allow_adhoc)
    directory.read_names()
    directory.check_pages(slice_.data)
    special_hashes = directory.check_special_slots(blobs)
    return {
        "slot": slot,
        "version": f"{directory.version:#x}",
        "flags": f"{directory.flags:#x}",
        "hash_type": directory.algorithm,
        "identifier": directory.identifier,
        "team_identifier": directory.team,
        "code_limit": directory.code_limit,
        "page_size": directory.page,
        "n_code_slots": directory.n_code,
        "page_hashes_verified": True,
        "special_slot_hashes": {str(key): special_hashes[key] for key in sorted(special_hashes)},
    }


# ---- container + slice comparison -----------------------------------------------


class FatArch:
    def __init__(self, cputype, cpusubtype, offset, size, align):
        self.cputype, self.cpusubtype, self.offset, self.size, self.align = cputype, cpusubtype, offset, size, align

    @property
    def key(self) -> tuple[int, int]:
        return (self.cputype & 0xFFFFFFFF, self.cpusubtype & 0x00FFFFFF)


def fat_table_entry(arch: FatArch) -> dict:
    """The fat-table fields a signing step has no reason to change (everything except offset/size)."""
    return {"cputype": f"{arch.cputype & 0xFFFFFFFF:#010x}", "cpusubtype": f"{arch.cpusubtype & 0xFFFFFFFF:#010x}", "align": arch.align}


def _read_fat_table(data: bytes) -> list[FatArch]:
    if len(data) < 8:
        raise InputError("not a Mach-O image: truncated fat header")
    count = struct.unpack_from(">I", data, 4)[0]
    if not 1 <= count <= MAX_FAT_ARCHES or 8 + 20 * count > len(data):
        raise InputError("not a Mach-O image: implausible fat architecture count")
    arches = [FatArch(*struct.unpack_from(">iiIII", data, 8 + 20 * index)) for index in range(count)]
    keys = [a.key for a in arches]
    if len(set(keys)) != len(keys):
        raise Reject("macho-invalid-fat", "duplicate architecture in the fat header")
    return arches


def _read_fat_slice(data: bytes, arch: FatArch, cursor: int) -> MachSlice:
    """The slice of ``arch``, which must be packed directly after ``cursor``."""
    if arch.align > 15:
        raise Reject("macho-invalid-fat", "fat slice alignment is implausible")
    if arch.offset + arch.size > len(data) or arch.offset < cursor:
        raise Reject("macho-invalid-fat", "fat slice lies outside the file or overlaps another slice")
    if arch.offset != align_up(cursor, 1 << arch.align):
        raise Reject("macho-invalid-fat", "fat slice is not packed at the next alignment boundary (relocation or extra padding)")
    if data[cursor : arch.offset].strip(b"\x00"):
        raise Reject("macho-invalid-fat", "non-zero bytes between fat slices")
    slice_ = MachSlice(data[arch.offset : arch.offset + arch.size])
    if (slice_.cputype & 0xFFFFFFFF, slice_.cpusubtype & 0x00FFFFFF) != arch.key:
        raise Reject("macho-invalid-fat", "fat header architecture disagrees with the slice header")
    return slice_


def parse_macho_container(data: bytes) -> tuple[str, list[tuple[FatArch | None, MachSlice]], list[int]]:
    """``(kind, slices in table order, table indices in physical (file) order)``."""
    magic = data[:4]
    if magic == MH_MAGIC_64 or magic in OTHER_THIN_MAGICS:
        return "thin", [(None, MachSlice(data))], [0]
    if magic in (FAT_MAGIC_64,) + FAT_MAGIC_SWAPPED:
        raise Reject("macho-unsupported-format", "only 32-bit-offset big-endian fat headers are supported")
    if magic != FAT_MAGIC:
        raise InputError("not a Mach-O image: unrecognised magic")
    arches = _read_fat_table(data)
    cursor = 8 + 20 * len(arches)
    slices: dict[int, MachSlice] = {}
    # Physical layout is judged in file order. A signing step may grow slices, so offsets legitimately
    # move, but only to the one deterministic place: each slice at its own alignment boundary directly
    # after the previous slice (the first after the table). Any other offset is relocation or extra padding.
    physical = sorted(range(len(arches)), key=lambda i: arches[i].offset)
    for index in physical:
        arch = arches[index]
        slices[index] = _read_fat_slice(data, arch, cursor)
        cursor = arch.offset + arch.size
    if cursor != len(data):
        raise Reject("macho-trailing-data", "bytes follow the last fat slice")
    return "fat", [(arch, slices[index]) for index, arch in enumerate(arches)], physical  # table order, as written


class _SliceComparison:
    """One thin slice pair (both already parsed) and what was found about it so far."""

    LINKEDIT_NAME = b"__LINKEDIT".ljust(16, b"\x00")

    def __init__(self, u: MachSlice, s: MachSlice, tag: dict) -> None:
        self.u, self.s, self.tag = u, s, tag
        self.differences: list[dict] = []
        self.replaced = u.signature_command is not None
        self.data_end = u.linkedit_data_end
        self.padding = 0

    def bad(self, code: str, message: str, **extra) -> None:
        self.differences.append(difference(code, message, **self.tag, **extra))

    def reject(self, reject: Reject, side: str) -> None:
        self.differences.append(reject.difference(side, **self.tag))

    def compare_header(self) -> None:
        u, s = self.u.data, self.s.data
        if u[:4] != s[:4] or u[4:16] != s[4:16] or u[24:32] != s[24:32]:
            self.bad("macho-content-changed", "Mach-O header fields other than ncmds/sizeofcmds differ", region="header")

    def compare_commands(self) -> None:
        cu, cs = self.u.non_signature_commands, self.s.non_signature_commands
        if [c.ident for c in cu] != [c.ident for c in cs]:
            self.bad("macho-content-changed", "the set or order of load commands differs", region="load-commands")
        else:
            for left, right in zip(cu, cs):
                # The __LINKEDIT command is compared below with only its two extent fields masked.
                if left.raw != right.raw and not self._both_linkedit(left, right):
                    self.bad("macho-content-changed", f"{left.name} differs", region=command_region(left))
        # The whole raw segment command (address, file offset, protections, flags, section count and every
        # section header field) must match; only vmsize and filesize may change, judged by the extent check.
        if masked_linkedit_command(self.u.linkedit) != masked_linkedit_command(self.s.linkedit):
            self.bad("macho-content-changed", "__LINKEDIT differs beyond its extent", region="load-command:LC_SEGMENT_64:__LINKEDIT")

    def _both_linkedit(self, left: Command, right: Command) -> bool:
        return left.ident == LC_SEGMENT_64 and left.raw[8:24] == self.LINKEDIT_NAME == right.raw[8:24]

    def compare_linkedit_extent(self) -> None:
        """The linkedit extent must be exactly "old data, zero padding, signature"."""
        u, s, lu, ls = self.u, self.s, self.u.linkedit, self.s.linkedit
        # Re-signing keeps the old blob's offset (the bytes before it are untouched); a first
        # signature goes at the next 16-byte boundary after the old data, behind zero padding.
        expected_dataoff = u.dataoff if self.replaced else align_up(self.data_end, 16)
        self.padding = 0 if self.replaced else s.dataoff - self.data_end
        if s.dataoff != expected_dataoff or (self.padding and s.data[self.data_end : s.dataoff].strip(b"\x00")):
            self.bad("macho-invalid-linkedit-extent", "signature is not placed at the aligned end of the original __LINKEDIT data")
        elif ls.filesize != s.dataoff + s.datasize - ls.fileoff:
            self.bad("macho-invalid-linkedit-extent", "__LINKEDIT filesize does not end at the signature")
        elif not (ls.vmsize == lu.vmsize and ls.vmsize >= ls.filesize or ls.vmsize == align_up(ls.filesize, s.page_size)):
            self.bad(
                "macho-content-changed",
                "__LINKEDIT vmsize is neither unchanged nor the page-rounded signed size",
                region="load-command:LC_SEGMENT_64:__LINKEDIT.vmsize",
            )

    def compare_content(self) -> None:
        """Everything else, byte for byte."""
        u, s = self.u, self.s
        first = u.first_data_offset()
        if first != s.first_data_offset():
            self.bad("macho-content-changed", "first section data offset differs", region="sections")
            return
        for side, image in (("unsigned", u), ("signed", s)):
            if image.data[32 + image.sizeofcmds : first].strip(b"\x00"):
                self.bad("macho-content-changed", "non-zero bytes between the load commands and section data", region="load-command-padding", side=side)
        named_section_difference = self._compare_sections()
        body = slice(first, u.linkedit.fileoff)
        if u.data[body] != s.data[body] and not named_section_difference:
            self.bad("macho-content-changed", "segment data outside every section differs", region="segment-data")
        linkedit = slice(u.linkedit.fileoff, self.data_end)
        if u.data[linkedit] != s.data[linkedit]:
            self.bad("macho-content-changed", "__LINKEDIT data other than the signature differs", region="__LINKEDIT")

    def _compare_sections(self) -> bool:
        """Report every section whose bytes differ; whether there is one."""
        found = False
        for section in (x for segment in self.u.segments for x in segment.sections if _file_backed(x)):
            span = slice(section["offset"], section["offset"] + section["size"])
            if self.u.data[span] != self.s.data[span]:
                found = True
                self.bad("macho-content-changed", f"section {section['name']} differs", region=section["name"])
        return found

    def compare_entitlements(self, signature: SignatureInfo, policy: "Policy") -> bool:
        """Type-preserving comparison against the declared or inherited policy; ``False`` when no baseline can be read."""
        before = None
        if self.replaced:
            try:
                before = parse_signature(self.u, signed=False).entitlements
            except Reject as reject:  # an unreadable or ambiguous baseline is not evidence of "no entitlements"
                self.reject(reject, "unsigned")
                return False
        wanted = policy.value if policy.value is not None else before
        if canonical_plist(signature.entitlements) != canonical_plist(wanted):
            self.bad("macho-entitlements-mismatch", "entitlements embedded in the signature differ from the expected policy")
        return True

    def allowed(self, signature: SignatureInfo) -> list[dict]:
        """The signature-only mutations of a pair without differences."""
        u, s, tag, lu, ls = self.u, self.s, self.tag, self.u.linkedit, self.s.linkedit
        allowed: list[dict] = []
        if self.replaced:
            allowed.append({"code": "macho-code-signature-command", "action": "replaced", **tag, "dataoff": s.dataoff, "datasize": s.datasize, "previous": {"dataoff": u.dataoff, "datasize": u.datasize}})
        else:
            allowed.append({"code": "macho-load-command-count", **tag, "ncmds_delta": s.ncmds - u.ncmds, "sizeofcmds_delta": s.sizeofcmds - u.sizeofcmds})
            allowed.append({"code": "macho-code-signature-command", "action": "added", **tag, "dataoff": s.dataoff, "datasize": s.datasize})
        if (lu.vmsize, lu.filesize) != (ls.vmsize, ls.filesize):
            allowed.append(
                {
                    "code": "macho-linkedit-extent",
                    **tag,
                    "vmsize": {"unsigned": lu.vmsize, "signed": ls.vmsize},
                    "filesize": {"unsigned": lu.filesize, "signed": ls.filesize},
                }
            )
        if self.padding:
            allowed.append({"code": "macho-signature-alignment-padding", **tag, "offset": self.data_end, "size": self.padding})
        allowed.append({"code": "macho-code-signature-blob", **tag, **signature.report})
        return allowed


def compare_slice(u: MachSlice, s: MachSlice, policy: "Policy", index: int | None):
    """Differences/allowed for one thin slice pair (both already parsed)."""
    comparison = _SliceComparison(u, s, {} if index is None else {"slice": index})
    differences = comparison.differences
    if s.signature_command is None:
        comparison.bad("macho-slice-unsigned", "the signed image carries no LC_CODE_SIGNATURE for this slice")
        return differences, []
    try:
        signature = parse_signature(s)
    except Reject as reject:
        comparison.reject(reject, "signed")
        return differences, []
    comparison.compare_header()
    comparison.compare_commands()
    comparison.compare_linkedit_extent()
    comparison.compare_content()
    if not comparison.compare_entitlements(signature, policy) or differences:
        return differences, []
    return differences, comparison.allowed(signature)


class Policy:
    """The entitlement policy a comparison was run under: explicit (a plist file) or inherited."""

    def __init__(self, value: dict | None = None, file_sha256: str | None = None) -> None:
        self.value = value
        self.file_sha256 = file_sha256

    def report(self) -> dict:
        if self.value is None:
            return {"source": "inherited-from-unsigned", "file_sha256": None, "canonical_sha256": None}
        return {"source": "explicit", "file_sha256": self.file_sha256, "canonical_sha256": canonical_plist_sha256(self.value)}


def load_policy(path: Path | None) -> Policy:
    if path is None:
        return Policy()
    raw = read_regular_file(path)
    try:
        value = decode_entitlements_dict(raw, None, "macho-invalid-entitlements", "entitlements policy")
    except Reject as reject:
        raise InputError(f"cannot use entitlements policy {path}: {reject}") from reject
    return Policy(value, sha256(raw))


def _slice_keys(slices: list[tuple[FatArch | None, MachSlice]]) -> list[tuple[int, int]]:
    return sorted((a.key if a else (s.cputype & 0xFFFFFFFF, s.cpusubtype & 0xFFFFFF)) for a, s in slices)


def _container_difference(unsigned: tuple[str, list, list[int]], signed: tuple[str, list, list[int]]) -> dict | None:
    """Why the slices of the two containers cannot be compared one by one, or ``None``."""
    (kind_u, slices_u, order_u), (kind_s, slices_s, order_s) = unsigned, signed
    if kind_u != kind_s:
        return difference("macho-container-kind-changed", f"unsigned is {kind_u}, signed is {kind_s}")
    keys_u, keys_s = _slice_keys(slices_u), _slice_keys(slices_s)
    if keys_u != keys_s:
        return difference("macho-slice-set-changed", "architecture set differs", unsigned=keys_u, signed=keys_s)
    table_u = [fat_table_entry(a) for a, _ in slices_u if a]
    table_s = [fat_table_entry(a) for a, _ in slices_s if a]
    if table_u != table_s:
        return difference(
            "macho-fat-metadata-changed",
            "the fat table differs in order, CPU type/subtype (including capability bits) or alignment",
            region="fat-table",
            unsigned=table_u,
            signed=table_s,
        )
    # The table entries now agree, so the same table index names the same architecture on both sides: comparing
    # the file-order permutation of indices compares which architecture sits where. A signing step grows slices
    # in place; it never moves one architecture past another. (Offsets then follow from the packing rule.)
    if order_u != order_s:
        return difference(
            "macho-fat-physical-order-changed",
            "the slices are stored in a different physical order than in the unsigned input",
            region="fat-layout",
            unsigned=order_u,
            signed=order_s,
        )
    return None


def _slice_architecture(arch: FatArch | None, slice_: MachSlice) -> dict:
    """Full architecture identity (not only a position) so a consumer can tell which slice an entry is about."""
    if arch:
        return fat_table_entry(arch)
    return {"cputype": f"{slice_.cputype & 0xFFFFFFFF:#010x}", "cpusubtype": f"{slice_.cpusubtype & 0xFFFFFFFF:#010x}", "align": None}


def _with_architecture(items: list[dict], architecture: dict) -> list[dict]:
    """The items; those about a fat slice also name its architecture."""
    return [{**item, "architecture": architecture} if "slice" in item else item for item in items]


def compare_macho(unsigned: bytes, signed: bytes, policy: Policy) -> tuple[list, list, dict]:
    differences: list[dict] = []
    allowed: list[dict] = []
    hashes = {"unsigned_sha256": sha256(unsigned), "signed_sha256": sha256(signed)}
    containers: dict[str, tuple[str, list, list[int]]] = {}
    for side, data in (("unsigned", unsigned), ("signed", signed)):
        try:
            containers[side] = parse_macho_container(data)
        except Reject as reject:
            differences.append(reject.difference(side))
    hashes["signed_matches_invariant"] = False
    if len(containers) != 2:
        return differences, allowed, hashes, []
    mismatch = _container_difference(containers["unsigned"], containers["signed"])
    if mismatch:
        return [mismatch], allowed, hashes, []
    identities = []
    pairs = zip(containers["unsigned"][1], containers["signed"][1])
    for position, ((arch, slice_u), (_, slice_s)) in enumerate(pairs):
        architecture = _slice_architecture(arch, slice_u)
        identities.append({"index": position, "architecture": architecture})
        d, a = compare_slice(slice_u, slice_s, policy, None if arch is None else position)
        differences.extend(_with_architecture(d, architecture))
        allowed.extend(_with_architecture(a, architecture))
    hashes["signed_matches_invariant"] = not differences
    return differences, allowed, hashes, identities


# ================================================================ tree + driver


def _tree_roles(path: str) -> tuple[str, str] | None:
    """('seal'|'ticket', bundle) when ``path`` is a documented code-signing addition."""
    parts = path.split("/")
    for kind, tail in (("seal", ["Contents", "_CodeSignature", "CodeResources"]), ("ticket", ["Contents", "CodeResources"])):
        if parts[-len(tail) :] == tail:
            bundle = parts[: -len(tail)]
            if not bundle or bundle[-1].endswith(".app"):
                return kind, "/".join(bundle)
    return None


PE_SUFFIXES = (".exe", ".dll", ".sys", ".ocx", ".scr", ".cpl", ".efi", ".drv")


def _image_kind(data: bytes, path: str, executable: bool) -> str | None:
    """'macho' / 'pe' for anything that claims to be an executable image, else ``None`` (an ordinary resource).

    A *candidate* is classified by what it claims to be, not by whether it parses: an ``MZ`` file that
    is named like a PE or carries the execute bit is delegated to the strict reader, which rejects it
    if unreadable. Downgrading it to an ordinary resource would let a truncated executable skip the
    signing check entirely.
    """
    if data[:4] in (MH_MAGIC_64, FAT_MAGIC) + OTHER_THIN_MAGICS + (FAT_MAGIC_64,) + FAT_MAGIC_SWAPPED:
        return "macho"
    if data[:2] == b"MZ":
        if len(data) >= 0x40:
            lfanew = struct.unpack_from("<I", data, 0x3C)[0]
            if 0x40 <= lfanew <= len(data) - 4 and data[lfanew : lfanew + 4] == b"PE\x00\x00":
                return "pe"
        if executable or path.lower().endswith(PE_SUFFIXES):
            return "pe"
    return None


class TreeSource:
    """A directory or .zip/.tar payload with its deterministic inventory and bounded file reads.

    An archive is read from disk exactly once. The inventory, the archive's own SHA-256 and every later
    member read come from that one immutable ``bytes`` snapshot (``package_inputs.ArchiveSnapshot``), so
    replacing or editing the pathname after the inventory changes nothing the comparison sees, and member
    content is only ever decoded by the bounded decoder that inventoried it (never re-opened by name through
    ``zipfile``/``tarfile``, whose codecs are not output-bounded).
    """

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        try:
            info = os.lstat(self.path)
        except OSError as error:
            raise InputError(f"cannot read {self.path}: {error.strerror}") from error
        self.archive_sha256 = None
        self.snapshot = None
        if stat.S_ISDIR(info.st_mode):
            self.kind = "directory"
            self.inventory = package_inputs.build_inventory(self.path)
        elif stat.S_ISREG(info.st_mode):
            self.kind = "archive"
            package_inputs.check_archive_physical_size(info.st_size)  # before a byte of it is read
            # Memory: this holds one immutable snapshot per archive (each <= the 256 MiB cap). Two of them are NOT a
            # 512 MiB process ceiling: member reads join chunks next to the joined member and executable parsing adds
            # input/slice copies, so the CI runner needs headroom beyond 2 x 256 MiB.
            data = read_regular_file(self.path)
            self.archive_sha256 = sha256(data)
            self.snapshot = package_inputs.ArchiveSnapshot(data, self.path.name)
            self.inventory = self.snapshot.inventory
        else:
            raise InputError(f"not a directory or archive: {self.path}")
        self.entries = {entry["path"]: entry for entry in self.inventory["entries"]}

    def read(self, relative: str) -> bytes:
        entry = self.entries[relative]
        if self.snapshot is not None:
            data = self.snapshot.read(relative)
        else:
            data = read_regular_file(self.path.joinpath(*relative.split("/")))
        if len(data) != entry["size"] or sha256(data) != entry["sha256"]:
            raise InputError(f"{relative} changed while being compared")
        return data


class _TreeComparison:
    """Two readable trees and what was found about them so far."""

    def __init__(self, u: TreeSource, s: TreeSource, policy: Policy) -> None:
        self.u, self.s, self.policy = u, s, policy
        self.differences: list[dict] = []
        self.allowed: list[dict] = []

    def bad(self, code: str, message: str, path: str) -> None:
        self.differences.append(difference(code, message, path=path))

    def compare_entries(self) -> set[str]:
        """Every path of either tree, in order; returns the bundles that got a code seal."""
        seals: set[str] = set()
        for path in sorted(set(self.u.entries) | set(self.s.entries)):
            if path not in self.u.entries:
                self._added_entry(path, seals)
            elif path not in self.s.entries:
                self.bad("tree-missing-in-signed", "path exists only in the unsigned tree", path)
            else:
                self._common_entry(path)
        return seals

    def _allow_added(self, code: str, path: str) -> None:
        entry = self.s.entries[path]
        self.allowed.append({"code": code, "path": path, "size": entry["size"], "sha256": entry["sha256"], "verify_separately": True})

    def _added_entry(self, path: str, seals: set[str]) -> None:
        """A path that only the signed tree has; tickets are judged when every seal is known."""
        role = _tree_roles(path)
        if role is None:
            self.bad("tree-unexpected-in-signed", "path exists only in the signed tree", path)
        elif role[0] == "seal":
            seals.add(role[1])
            self._allow_added("tree-code-seal-added", path)

    def _common_entry(self, path: str) -> None:
        left, right = self.u.entries[path], self.s.entries[path]
        data = self.u.read(path)
        kind = _image_kind(data, path, left["executable"])
        if kind is not None:
            _delegate(kind, path, data, self.s, self.policy, self.differences, self.allowed)
        elif (left["sha256"], left["size"]) != (right["sha256"], right["size"]):
            self.bad("tree-content-changed", "file content differs", path)
        if left["executable"] != right["executable"]:
            self.bad("tree-mode-changed", "execute bit differs", path)

    def compare_tickets(self, seals: set[str]) -> None:
        for path in sorted(set(self.s.entries) - set(self.u.entries)):
            role = _tree_roles(path)
            if not role or role[0] != "ticket":
                continue
            if role[1] in seals:
                self._allow_added("tree-stapled-ticket-added", path)
            else:
                self.bad("tree-ticket-without-seal", "stapled ticket without a code-signature seal", path)

    def compare_empty_directories(self) -> None:
        before, after = set(self.u.inventory["empty_directories"]), set(self.s.inventory["empty_directories"])
        for path in sorted(before - after):
            self.bad("tree-missing-in-signed", "empty directory exists only in the unsigned tree", path)
        for path in sorted(after - before):
            self.bad("tree-unexpected-in-signed", "empty directory exists only in the signed tree", path)


def compare_tree(unsigned_path: Path, signed_path: Path, policy: Policy) -> tuple[list, list, dict]:
    refused: list[dict] = []
    sources: dict[str, TreeSource] = {}
    for side, path in (("unsigned", unsigned_path), ("signed", signed_path)):
        try:
            sources[side] = TreeSource(path)
        except package_inputs.InventoryError as error:
            refused.append(difference(error.code, str(error), side=side))
    if len(sources) != 2:
        return refused, [], {}
    u, s = sources["unsigned"], sources["signed"]
    hashes = {
        "unsigned_inventory_sha256": u.inventory["inventory_sha256"],
        "signed_inventory_sha256": s.inventory["inventory_sha256"],
    }
    for side, source in sources.items():
        if source.archive_sha256:
            hashes[f"{side}_sha256"] = source.archive_sha256
    comparison = _TreeComparison(u, s, policy)
    seals = comparison.compare_entries()
    comparison.compare_tickets(seals)
    comparison.compare_empty_directories()
    comparison.allowed.sort(key=lambda item: (item.get("path", ""), item["code"]))
    return comparison.differences, comparison.allowed, hashes


def _delegate(kind, path, unsigned_data, signed_source, policy, differences, allowed):
    signed_data = signed_source.read(path)
    try:
        if kind == "pe":
            d, a, _ = compare_pe(unsigned_data, signed_data)
        else:
            d, a, _, _ = compare_macho(unsigned_data, signed_data, policy)
    except InputError as error:
        differences.append(difference("tree-unparseable-executable", str(error), path=path))
        return
    unsigned_codes = {"macho-slice-unsigned", "pe-signed-input-has-no-certificate"}
    if any(item["code"] in unsigned_codes for item in d):
        differences.append(difference("tree-executable-not-signed", f"{kind} image was not signed", path=path))
    differences.extend({**item, "path": path} for item in d)
    allowed.extend({**item, "path": path} for item in a)


def compare(unsigned: Path, signed: Path, kind: str, *, entitlements: Path | None = None) -> dict:
    """Compare ``signed`` against ``unsigned``; raises ``InputError`` when no comparison is possible."""
    if kind not in KINDS:
        raise InputError(f"unsupported --kind {kind!r}; expected one of {', '.join(KINDS)}")
    unsigned, signed = Path(unsigned), Path(signed)
    policy = load_policy(entitlements) if kind != "pe" else Policy()
    extra: dict[str, Any] = {}
    if kind == "tree":
        differences, allowed, hashes = compare_tree(unsigned, signed, policy)
    else:
        data = (read_regular_file(unsigned), read_regular_file(signed))
        if kind == "pe":
            differences, allowed, hashes = compare_pe(*data)
        else:
            differences, allowed, hashes, extra["slices"] = compare_macho(*data, policy)
    if kind != "pe":
        # Self-describing evidence: which entitlement policy this verdict was produced under.
        extra["entitlement_policy"] = policy.report()
    return {
        "schema": SCHEMA,
        "verdict": "PASS" if not differences else "FAIL",
        "kind": kind,
        "differences": differences,
        # On FAIL nothing is "approved": a partial allowlist must not be mistaken for acceptance.
        "allowed_differences": allowed if not differences else [],
        "input_hashes": hashes,
        **extra,
    }


class _Parser(argparse.ArgumentParser):
    def error(self, message: str):  # argparse would print usage and exit 2 itself; keep it one code path
        raise InputError(f"usage: {message}")


def _write_report(path: Path, document: dict) -> None:
    if not path.parent.is_dir() or path.is_dir():
        raise InputError(f"cannot write report {path}")
    temporary = path.with_name(path.name + ".tmp")
    try:
        temporary.write_bytes(canonical_json(document))
        os.replace(temporary, path)
    except OSError as error:
        raise InputError(f"cannot write report {path}: {error.strerror}") from error


def _fail_closed(report_path: Path | None, console: str, recorded: str) -> int:
    """Exit 2 and replace any stale report with an ERROR document (never leave an old PASS behind)."""
    print(f"correspondence: {console}", file=sys.stderr)
    if report_path is not None:
        try:
            _write_report(report_path, {"schema": SCHEMA, "verdict": "ERROR", "error": recorded})
        except InputError:
            pass
    return 2


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = _Parser(
        description="Verify that a signed image/tree differs from its unsigned input only by signature material.",
        allow_abbrev=False,  # an abbreviated --report would otherwise be accepted but invisible to the recovery scan above
    )
    parser.add_argument("--unsigned", type=Path, required=True)
    parser.add_argument("--signed", type=Path, required=True)
    parser.add_argument("--kind", required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--entitlements", type=Path, help="expected entitlements plist (macho/tree); default: unchanged")
    # Argument errors must still replace a stale report, so find --report before parsing, in both spellings
    # argparse accepts (`--report PATH`, `--report=PATH`); the last occurrence wins, as it does in argparse.
    report_path = None
    for index, token in enumerate(argv):
        if token == "--report" and index + 1 < len(argv):
            report_path = Path(argv[index + 1])
        elif token.startswith("--report="):
            report_path = Path(token.partition("=")[2])
    try:
        if argv in (["-h"], ["--help"]):
            parser.print_help()
            return 0
        args = parser.parse_args(argv)
        report_path = args.report
        document = compare(args.unsigned, args.signed, args.kind, entitlements=args.entitlements)
        _write_report(args.report, document)
        return 0 if document["verdict"] == "PASS" else 1
    except InputError as error:
        return _fail_closed(report_path, f"invalid input: {error}", str(error))
    except Exception as error:  # noqa: BLE001 - the tool cannot account for this input; never PASS, never a traceback
        message = f"internal error ({type(error).__name__}); the comparison could not be completed"
        return _fail_closed(report_path, message, message)


if __name__ == "__main__":
    sys.exit(main())
