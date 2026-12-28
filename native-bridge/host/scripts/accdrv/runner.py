"""Assembles one case run (preflight -> context -> lifecycle) from explicit inputs and injectable dependencies.

Every refusal that happens BEFORE Chrome or the host is started still produces a BLOCKED run record (with the
executable hash and source identity) so a skipped case is visible, never silent. Nothing here signs, registers
globally outside the journalled Windows key, or touches a personal profile.
"""
import getpass
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from . import anchor as anchor_mod, ids, macid, observers, probes, registration as reg
from . import chrome as chrome_mod
from .chrome import ChromeSession
from .errors import Blocked, Refused
from .lifecycle import Ctx, UnattachedRig, run_case
from . import redact, wiring
from .recorder import Recorder

HOST_DIR = Path(__file__).resolve().parents[2]
EXT_DIR = HOST_DIR / "acceptance" / "driver-extension"


def host_family(plat=None):
    return {"win32": "windows", "darwin": "macos"}.get(plat or sys.platform, "linux")


def default_run(argv):
    """Run a read-only OS command. Launch failures and timeouts are Blocked (infrastructure), never an empty result."""
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.SubprocessError) as e:
        raise Blocked(f"{argv[0]} could not be run: {type(e).__name__}")
    return p.returncode, p.stdout, p.stderr


def anchor_fields(anchor, host, attest):
    """run.json source/evaluator/binary blocks from the externally computed anchor (validator.compute_anchor)."""
    data = Path(host).read_bytes()
    want = anchor.get("binary_sha256")
    if want and (hashlib.sha256(data).hexdigest() != want or len(data) != anchor.get("binary_size", len(data))):
        raise Blocked("the production executable differs from the anchored sha256/size at record time (swapped after verification)")
    if "externally_attested" in anchor:  # pinned external anchor: only ITS attestation counts, never a caller flag
        attest = anchor["externally_attested"] is True
    return {
        "source": {"revision": anchor["source_revision"], "tree_sha256": anchor["source_tree_sha256"]},
        "evaluator": {"revision": anchor["source_revision"], "files": anchor["evaluator_files"]},
        "binary": {"kind": "production", "name": Path(host).name, "path": anchor["binary_path"], "sha256": hashlib.sha256(data).hexdigest(),
                   "size": len(data), "role": "production_source_acceptance_build", "build_command": "VELES_ALLOWED_ORIGINS=<acceptance origin> ./gradlew bridgeHostBuild",
                   "built_from_source_revision": anchor["source_revision"] if attest else None,
                   "built_from_tree_sha256": anchor["source_tree_sha256"] if attest else None},
    }


def new_redactor(key=None):
    """The redactor of one run. Without the run set's private key the hashes are unlinkable between runs."""
    return redact.Redactor(key or os.urandom(32), login=getpass.getuser())


def os_fields(family, redactor):
    return {"os": {"name": family, "version": platform.release(), "build": platform.version(), "arch": platform.machine()},
            "account": {"id_sha256": redactor.identity("account", getpass.getuser())}}


def private_signing(signing, redactor):
    """The signing identity names a person: keep the certificate hash, key the rest. The identity was checked before."""
    return {**signing, "identity": "Apple Development (name withheld)",
            "authority_id": redactor.identity("authority", signing["identity"]),
            "team_id": redactor.identity("team", signing["team_id"])}


def blocked_record(case, host, out, reasons, fields=None):
    rec = Recorder(out, case)
    rec.fields.update(fields or {})
    for r in reasons:
        rec.block(r)
    rec.fields.setdefault("note", "No device, Chrome profile or global registration was used by this record.")
    return rec.finalize()


def _rehash_check(host, expected):
    """Post-run: the executable must still be the bytes that were hashed before launch (TOCTOU guard)."""
    def check(rec):
        now = hashlib.sha256(Path(host).read_bytes()).hexdigest()
        rec.fields.setdefault("binary", {})["sha256_after_run"] = now
        if now != expected:
            rec.block("the production executable changed during the run (sha256 differs from the pre-launch hash)")
    return check


class _Assembly:
    """The parts of one case run, put together step by step. It owns the work directory and the run lock, so whatever was
    acquired before a step failed is still given back by `release`."""

    def __init__(self, case, host, family, rec, run, guard, launch):
        self.case, self.host, self.family, self.rec, self.run, self.guard = case, host, family, rec, run, guard
        self.launch = launch
        self.host_name = self.work = self.lock = self.observer = self.chrome = self.registration = None

    def choose_host_name(self):
        self.host_name = reg.host_name_for(hashlib.sha256(os.urandom(16)).hexdigest()[:12])

    def record_identity(self, temp_root, probe, adapter_run):
        """False when the signing identity or the Bluetooth adapter could not be read; the reason is recorded."""
        return self._record_signing(temp_root) and self._record_adapter(probe, adapter_run)

    def _record_signing(self, temp_root):
        try:
            self.work = Path(tempfile.mkdtemp(prefix=reg.WORK_PREFIX, dir=temp_root))
            if self.case["requires_signing"] or self.family == "macos":
                signing = macid.read_signing(self.host, self.run, self.work / "certs")
                self.rec.fields["signing"] = private_signing(signing, self.rec.redactor)
                self.guard("after codesign")  # the signature read must describe the bytes that were anchored
            elif self.family == "windows":
                self.rec.fields["signing"] = {"authenticode": macid.windows_authenticode(str(self.host), self.run)}
                self.guard("after Authenticode")
        except (Blocked, Refused) as e:
            self.rec.block(f"signing identity: {e}")
            return False
        return True

    def _record_adapter(self, probe, adapter_run):
        try:
            adapter = probe(self.family, adapter_run)
            self.rec.fields["adapter"] = {**adapter, "id_sha256": self.rec.redactor.identity("adapter", adapter["id_sha256"])}
        except Blocked as e:
            self.rec.block(f"adapter identity: {e}")
            return False
        return True

    def monitor_writes(self, factory, child_env):
        """The write monitor of a Chrome case, or None. What it sets in the environment applies to Chrome."""
        if factory is None or self.case["kind"] != "chrome":
            return None
        monitor = factory(self.family, self.case, self.work, self.host)
        child_env.update(getattr(monitor, "env", {}))
        return monitor

    def add_observer(self, windows_census):
        self.observer = observers.Observer("windows" if self.family == "windows" else "macos", self.run, windows_census)

    def prepare_chrome(self, origin, new_session, home, system_root, backend_factory, state_dir, env):
        """The manifest registration and the unstarted Chrome session of a Chrome case. False when the start is refused; the
        reason is recorded."""
        if self.case["kind"] != "chrome":
            return True
        self.launch.prepare(self.work, _sha256_of)
        self.rec.fields["launch"] = self.launch.block()
        manifest = reg.build_manifest(self.host_name, self.launch.path, origin, _path_family(self.case), self.launch.program)
        if self.family == "macos":
            self._prepare_macos_chrome(manifest, home, system_root, new_session)
            return True
        backend = (backend_factory or reg.WinregBackend)()
        sdir = reg.ensure_state_dir(state_dir or reg.state_dir_for(env))
        return self._prepare_windows_chrome(manifest, backend, sdir, new_session)

    def _prepare_macos_chrome(self, manifest, home, system_root, new_session):
        dirs = reg.native_messaging_dirs(home, system_root)
        registration = reg.ProfileManifestRegistration(self.host_name, manifest, lambda: reg.snapshot_native_hosts(dirs))

        def before_launch(profile):
            self.guard("immediately before launch")
            registration.place(profile)
        self.registration = registration
        self.chrome = new_session(self.work, before_launch)

    def _prepare_windows_chrome(self, manifest, backend, sdir, new_session):
        try:
            self.lock = reg.RunLock(sdir)
            self.lock.acquire()
            reg.startup_check(backend, sdir)
        except (Refused, Blocked) as e:
            self.rec.block(f"startup refused (nothing was changed): {e}")
            return False
        manifest_bytes = (json.dumps(manifest, indent=2) + "\n").encode()
        mdir = self.work / "manifests"
        mdir.mkdir(mode=0o700)
        mpath = mdir / f"{self.host_name}.json"
        reg.write_exclusive(mpath, manifest_bytes)
        self.registration = reg.WindowsRegistration(backend, sdir / reg.JOURNAL_NAME, self.host_name, mpath, manifest_bytes, work_dir=self.work)
        self.chrome = new_session(self.work, lambda profile: self.guard("immediately before launch"))
        return True

    def release(self, state_dir, env):
        # An unrecovered journal keeps BOTH the lock (no second run may start) and the work dir (recovery reads it).
        if state_dir_journal_exists(state_dir, env, self.family):
            return
        if self.lock is not None:
            self.lock.release()
        if self.work is not None:
            _rmtree(self.work)


def _sha256_of(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _launch_guard(host, sha256, launch):
    """The bridge, and the relay once it is in place, still have the anchored bytes."""
    bridge = anchor_mod.host_guard(host, sha256)

    def check(where):
        bridge(where)
        if launch.sha256 is not None and _sha256_of(launch.path) != launch.sha256:
            raise Blocked(f"the relay changed {where}")
    return check


def _given(**options):
    """The options that were given a value; the callee's own defaults apply to the others."""
    return {name: value for name, value in options.items() if value}


def _session_options(popen, sleep):
    return _given(popen=None if popen is subprocess.Popen else popen, sleep=sleep)


def _path_family(case):
    return "windows" if case["platform"] == "windows" else "posix"


def _identify(case, host, anchor, family, attest, extension_dir, operator):
    """(run.json identity fields, extension (id, origin) or None, blocker or None) before anything is started."""
    try:
        fields = {"operator": operator, **anchor_fields(anchor, host, attest)}
    except Blocked as e:
        return {}, None, str(e)
    if case["platform"] != family:
        return fields, None, f"case targets {case['platform']} but this machine is {family}"
    ext_id, origin = ids.read_extension_identity(extension_dir)
    try:
        ids.binary_embeds_origin(host, origin)
    except Blocked as e:
        return fields, None, str(e)
    return fields, (ext_id, origin), None


def execute_case(case, host, chrome_path, out, anchor, *, family=None, attest=False, run=None, backend_factory=None,
                 session_factory=ChromeSession, popen=subprocess.Popen, rig=None, pipe_tap=None, windows_census=None,
                 home=None, env=None, extension_dir=EXT_DIR, clock=None, sleep=None, rec_clock=None, state_dir=None,
                 system_root="/", temp_root=None, adapter=None, operator="agent-operator", key=None, launch="chrome-direct",
                 relay=None, write_monitor=None):
    """Returns the finalized run.json dict (never PASS). Anything that goes wrong after the output directory exists
    still yields a BLOCKED record (unexpected exceptions are flagged `driver_errors`).

    `run` is the read-only OS command runner (tests inject a fake; production uses the bounded default_run).
    `adapter(family, run) -> dict` is injectable; when omitted the real, read-only platform probe is used with the
    probe's own bounded runner unless a run was injected."""
    family = family or host_family()
    adapter_run = run
    run = run or default_run
    home = home or str(Path.home())
    env = dict(os.environ if env is None else env)
    out = Path(out)
    if out.exists():
        raise Refused(f"{out} exists; evidence is never overwritten")
    reg.check_executable(host, _path_family(case))
    started = wiring.launch_for(case, launch, host, relay, anchor)
    fields, extension, blocker = _identify(case, host, anchor, family, attest, extension_dir, operator)
    if blocker is not None:
        return blocked_record(case, host, out, [blocker], fields)
    ext_id, origin = extension
    anchored_sha = anchor.get("binary_sha256") or fields["binary"]["sha256"]
    guard = _launch_guard(host, anchored_sha, started)
    redactor = new_redactor(key)
    fields.update(os_fields(family, redactor))
    child_env = chrome_mod.clean_env(env)  # one scrubbed environment for Chrome AND direct launches
    rec = Recorder(out, case, redactor=redactor, **_given(clock=rec_clock))
    rec.fields.update(fields)
    rec.fields["launch"] = started.block()

    def new_session(work, before_launch):
        return session_factory(chrome_path, work, home, child_env, before_launch=before_launch, **_session_options(popen, sleep))
    parts = _Assembly(case, host, family, rec, run, guard, started)
    try:
        parts.choose_host_name()
        rec.fields["chrome_extension"] = {"id": ext_id, "origin": origin}
        if not parts.record_identity(temp_root, adapter or probes.adapter_context, adapter_run):
            return rec.finalize()
        monitor = parts.monitor_writes(write_monitor, child_env)
        parts.add_observer(windows_census)
        if not parts.prepare_chrome(origin, new_session, home, system_root, backend_factory, state_dir, env):
            return rec.finalize()
        ctx = Ctx(case, rec, chrome=parts.chrome, observer=parts.observer, host_exe=str(host), host_name=parts.host_name, ext_dir=str(extension_dir),
                  ext_id=ext_id, origin=origin, rig=rig or UnattachedRig(), pipe_tap=pipe_tap or started.tap,
                  popen=guarded_popen(popen, guard), guard=guard, env=child_env, write_monitor=monitor,
                  relay_exe=started.relay_exe,
                  **_given(sleep=sleep, clock=clock))
        return run_case(ctx, parts.registration, post_checks=(_rehash_check(host, anchored_sha),))
    except (KeyboardInterrupt, SystemExit):
        raise
    except (Blocked, Refused) as e:
        rec.block(f"refused before the run started: {e}")
        return rec.finalize()
    except Exception as e:  # noqa: BLE001 - assembly failure: still leave a BLOCKED record, flagged as a driver error
        rec.driver_error("assembly", e)
        return rec.finalize()
    finally:
        parts.release(state_dir, env)


def guarded_popen(popen, guard):
    def launch(*a, **k):
        guard("immediately before direct launch")
        return popen(*a, **k)
    return launch


def state_dir_journal_exists(state_dir, env, family):
    if family != "windows":
        return False
    try:
        return (Path(state_dir) if state_dir else reg.state_dir_for(env)).joinpath(reg.JOURNAL_NAME).exists()
    except (Blocked, OSError):
        return False


def _rmtree(path):
    shutil.rmtree(path, ignore_errors=True)
