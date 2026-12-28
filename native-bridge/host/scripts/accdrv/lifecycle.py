"""Case runner: Chrome-owned lifecycle triggers and direct-launch diagnostics against the PRODUCTION host.

Design rules (each has a test):
* Fail fast: the first Blocked/ProductFailure stops the case (a trigger fired without proven preconditions
  would be meaningless); cleanup (Chrome, profile, registration) ALWAYS runs afterwards.
* Phone / adapter-condition / OS link-release steps go through an injected `rig`. The default rig raises
  Blocked for every call: this module contains no phone-bridge or radio control.
* The Chrome-owned stdout pipe cannot be tapped by the connector once the port or tab is gone, so
  observe_last_json / observe_stdout_close are Blocked unless an independent `pipe_tap` is injected - except
  after an explicit `shutdown`, where the connector itself receives shutdown_complete and then the disconnect.
* Hygiene observations are recorded one by one; an unmeasurable one stays absent (and blocks the case).
"""
import hashlib
import json
import struct
import subprocess
import threading
import time

from .errors import Blocked, Refused
from .recorder import NOT_OBSERVABLE, ProductFailure
from .registration import RestoreFailed

SERVICE_UUID = "8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51"
EXIT_WAIT_S = 10.0  # the host's own bound is 5 s (README); double it so only a genuine hang fails
LIVE_GAP_S = 1.0  # between the two checks of a living bridge
REOPEN_SCAN_S = 30.0
WRAPPER_SCOPE = "windows_chrome_never_visible_wrapper_only"  # the one exception that the validator knows
CONNECTOR_READY_S = 5.0  # extension page load budget before the native connect is attempted


class UnattachedRig:
    """Default rig: nothing is attached, so every phone/condition/link measurement is Blocked."""

    def __getattr__(self, name):
        if name.startswith("_") or name in ("cleanup", "fire_shutdown"):
            raise AttributeError(name)

        def blocked(ctx, st):
            raise Blocked(f"{name}: no phone/adapter rig attached (the controller owns the hardware)")
        return blocked


class Ctx:
    def __init__(self, case, rec, chrome=None, observer=None, host_exe=None, host_name=None, ext_dir=None, ext_id=None,
                 origin=None, rig=None, pipe_tap=None, clock=time.time, sleep=time.sleep, popen=subprocess.Popen, env=None, guard=None,
                 write_monitor=None, relay_exe=None):
        self.guard = guard  # callable(where): raises Blocked unless the host executable still has the anchored bytes
        self.case, self.rec, self.chrome, self.observer = case, rec, chrome, observer
        self.host_exe, self.host_name, self.ext_dir, self.ext_id, self.origin = host_exe, host_name, ext_dir, ext_id, origin
        self.rig = rig or UnattachedRig()
        self.write_monitor, self.relay_exe = write_monitor, relay_exe
        self.pipe_tap, self.clock, self.sleep, self.popen, self.env = pipe_tap, clock, sleep, popen, env or {}

    def js(self, st, expression, timeout=60):
        if self.guard is not None and "velesAcceptance.connect(" in expression:
            self.guard("immediately before connect_native/reconnect")  # Chrome execs the host on this call, every time
        reply = self.chrome.js(st["session"], expression, timeout)
        self.rec.redactor.learn(reply)  # handles must be known before any capture names them
        return reply


def _need(st, key, why):
    if key not in st:
        raise Blocked(f"{why} (earlier step did not complete)")
    return st[key]


# ---- Chrome-owned steps ----------------------------------------------------------------------------------------------
def launch_chrome_disposable(ctx, st):
    before = ctx.observer.host_processes(ctx.host_exe)
    if before:
        raise Refused(f"{len(before)} production host process(es) already running; a baseline must be empty")
    ctx.rec.capture("baseline-processes", "process", {"host_processes_before_launch": before})
    ctx.rec.control("baseline_observation_before_launch", "pass", "baseline-processes")
    st["before"] = before
    if ctx.write_monitor is not None:
        ctx.write_monitor.start()  # what is there now is not the run's doing
    version = ctx.chrome.start()
    placed = st.get("registration")
    if placed is not None:
        _record_manifest(ctx, placed.read_back(ctx.chrome.profile), placed.manifest_bytes)
    prov = ctx.chrome.provenance()
    prov.update(channel=(version.get("product") or "").split("/")[0] or None, extension_id=ctx.ext_id,
                extension_origin=ctx.origin)
    ctx.rec.capture("chrome-launch", "chrome_cdp", {"version": version, "provenance": prov})
    prov["provenance"] = {"source": "Browser.getVersion over DevTools", "recorded_at": ctx.rec.clock(), "capture_ref": "chrome-launch"}
    ctx.rec.fields["chrome"] = prov


def load_extension(ctx, st):
    result = ctx.chrome.load_extension(ctx.ext_dir)
    if result.get("id") != ctx.ext_id:
        raise Blocked(f"Chrome loaded the extension as {result.get('id')!r}, not the keyed id {ctx.ext_id!r}")
    ctx.rec.capture("extension-load", "chrome_cdp", result)


def connect_native(ctx, st):
    target, session = ctx.chrome.open_page(f"chrome-extension://{ctx.ext_id}/connector.html")
    st.update(target=target, session=session)
    # Target.createTarget/attach returns before connector.js necessarily runs; evaluating connect() earlier
    # raises a ReferenceError for an undefined `velesAcceptance` and aborts the case as a driver error.
    deadline = ctx.clock() + CONNECTOR_READY_S
    while ctx.js(st, "typeof window.velesAcceptance === 'object'") is not True:
        if ctx.clock() >= deadline:
            raise Blocked(f"the connector page did not expose window.velesAcceptance within {CONNECTOR_READY_S:g}s; "
                          "native connect was not attempted")
        ctx.sleep(0.1)
    ctx.js(st, f"velesAcceptance.connect({json.dumps(ctx.host_name)})")


def negotiate_ready(ctx, st):
    reply = ctx.js(st, "velesAcceptance.hello()")
    ctx.rec.capture("hello-reply", "host_events", reply)
    if not isinstance(reply, dict) or reply.get("type") != "ready":
        raise ProductFailure(f"hello did not yield ready: type={reply.get('type') if isinstance(reply, dict) else None!r} "
                             f"code={reply.get('code') if isinstance(reply, dict) else None!r} "
                             f"stage={reply.get('stage') if isinstance(reply, dict) else None!r}")
    deadline = ctx.clock() + 10
    new = []
    while ctx.clock() < deadline:
        new = [r for r in ctx.observer.host_processes(ctx.host_exe) if r not in st["before"]]
        if new:
            break
        ctx.sleep(0.2)
    if len(new) != 1:
        raise Blocked(f"expected exactly one new production host process after ready, saw {len(new)}")
    st["host_pid"] = new[0]["pid"]
    st["host_row"] = new[0]
    ctx.rec.capture("host-process", "process", {"host": new[0], "ready": {k: reply.get(k) for k in ("platform", "bridge_version", "api_version")}})


def start_scan(ctx, st):
    reply = ctx.js(st, f"velesAcceptance.startScan({json.dumps(SERVICE_UUID)})")
    ctx.rec.capture("start-scan-reply", "host_events", reply)
    if reply.get("type") != "scan_state" or reply.get("status") != "started":
        raise ProductFailure(f"start_scan: {reply.get('type')!r} code={reply.get('code')!r} stage={reply.get('stage')!r}")
    st["scan_handle"] = reply.get("scan_handle")


def _monitored(ctx, wanted, blocked):
    """Records what the write monitor says and returns the observation names that it answers for."""
    covered = set(wanted) & set(getattr(ctx.write_monitor, "covers", ()))
    if not covered:
        return covered
    try:
        results = ctx.write_monitor.observe()
    except Blocked as e:
        blocked.append(f"{sorted(covered)}: {e}")
        return covered
    for name in sorted(covered):
        word, detail = results[name]
        ref = ctx.rec.capture(f"hygiene-{name}", "hygiene", {"observed": word, "detail": detail})
        ctx.rec.observation(name, word, ref)
    return covered


def _chrome_pid(ctx):
    return getattr(getattr(ctx.chrome, "proc", None), "pid", None)


def _window_list(census):
    return [w for kind in ("top_visible", "top_hidden", "message_only") for w in census.get(kind, [])]


def _is_relay(ctx, row):
    command = (row.get("path") or row["command"]).casefold()
    relay = str(ctx.relay_exe).casefold() if ctx.relay_exe else None
    return bool(relay) and (command == relay or command.startswith(relay + " "))


def _live_sample(ctx, row):
    chrome = _chrome_pid(ctx)
    between = [{"pid": p["pid"], "relay": _is_relay(ctx, p), "windows": ctx.observer.windows(p["pid"], chrome)}
               for p in ctx.observer.between(row, chrome)]
    sample = {"windows": ctx.observer.windows(row["pid"], chrome), "endpoints": ctx.observer.endpoints(row), "between": between}
    if not ctx.observer.alive(row):
        raise Blocked("the bridge ended during the live checks")
    return sample


def _record_wrapper(ctx, between):
    wrappers = [p for p in between if not p["relay"]]
    visible = any(p["windows"].get("top_visible") for p in wrappers)
    ctx.rec.fields["wrapper_exception"] = {"scope": WRAPPER_SCOPE, "used": bool(wrappers), "visible": visible,
                                           "capture_ref": "live-hygiene"}
    if visible:
        raise ProductFailure("the launch wrapper showed a visible window")


def observe_live_hygiene(ctx, st):
    """Windows and endpoints while the bridge lives, twice."""
    row = _need(st, "host_row", "no host process to observe")
    ctx.observer.endpoint_control()
    first = _live_sample(ctx, row)
    ctx.sleep(LIVE_GAP_S)
    samples = [first, _live_sample(ctx, row)]
    between = [p for sample in samples for p in sample["between"]]
    st["live_hygiene"] = {
        "windows": [w for sample in samples for w in _window_list(sample["windows"])],
        "endpoints": [e for sample in samples for e in sample["endpoints"]]}
    ctx.rec.capture("live-hygiene", "hygiene", {"host_pid": row["pid"], "samples": samples})
    confirm = st.pop("after_live_hygiene", None)  # what a case needs to have lived through the two samples
    if confirm is not None:
        confirm()
    if ctx.case["platform"] == "windows":
        _record_wrapper(ctx, between)


def _live_and_now(ctx, st, key, query):
    """The live values, with a new query only while the bridge still lives. A dead process is never asked."""
    live = st.get("live_hygiene")
    seen = list(live[key]) if live else []
    if ctx.observer.alive(st.get("host_row") or st["host_pid"]):
        return seen + list(query())
    if live is None:
        raise Blocked("the bridge has ended and no check was made while it lived")
    return seen


def observe_hygiene(ctx, st):
    pid = _need(st, "host_pid", "no host process to observe")
    blocked = []
    wanted = set(ctx.case["observations"])
    monitored = _monitored(ctx, wanted, blocked)

    def measure(name, fn):
        if name not in wanted - monitored:
            return
        try:
            seen = fn()
        except Blocked as e:
            blocked.append(f"{name}: {e}")
            return
        ref = ctx.rec.capture(f"hygiene-{name}", "hygiene", {"host_pid": pid, "observed": seen})
        ctx.rec.observation(name, "none_observed" if not seen else "observed", ref)

    def windows():
        return _live_and_now(ctx, st, "windows", lambda: _window_list(ctx.observer.windows(pid, _chrome_pid(ctx))))

    def endpoints():
        return _live_and_now(ctx, st, "endpoints", lambda: ctx.observer.endpoints(st.get("host_row") or pid))

    measure("no_top_level_window", windows)
    measure("no_network_endpoint", endpoints)
    for name, what in (("no_filesystem_write_outside_test_dirs", "file writes"),
                       ("no_registry_write_outside_test_manifest", "registry writes"),
                       ("no_launchservices_registration_change", "LaunchServices registration")):
        measure(name, lambda what=what: ctx.observer.no_write_monitor(what))
    if blocked:
        raise Blocked("; ".join(blocked))


def _old_handles(st):
    links = (st.get("rig") or {}).get("links") or {}
    link = next(iter(links.values()), None)
    if link is None or not st.get("scan_handle"):
        raise Blocked("the old handles of this session are not known (no link or no scan)")
    return {"stop_scan": st["scan_handle"], "disconnect": link["connection"], "connect": link["device"]}


def _refuse_old(ctx, st, old):
    calls = {"stop_scan": "velesAcceptance.stopScan({})", "disconnect": "velesAcceptance.disconnectDevice({})",
             "connect": "velesAcceptance.connectDevice({{device_handle: {}}})"}
    refused = {}
    for message, call in calls.items():
        reply = ctx.js(st, call.format(json.dumps(old[message])))
        refused[message] = {"type": reply.get("type"), "code": reply.get("code"), "stage": reply.get("stage")}
        if reply.get("type") != "error" or reply.get("code") != "unknown_handle":
            raise ProductFailure(f"an old handle was not refused: {message} answered {refused[message]}")
    return refused


def _new_device(ctx, st, scan):
    deadline = ctx.clock() + REOPEN_SCAN_S
    while ctx.clock() < deadline:
        for entry in ctx.js(st, "velesAcceptance.drainEvents()") or []:
            event = entry.get("message", entry)  # the connector keeps each event with the time it arrived
            if event.get("type") == "device_found" and event.get("scan_handle") in (None, scan):
                return event["device_handle"]
        ctx.sleep(0.2)
    raise Blocked("no device was found again after the reopen")


def _new_handles(ctx, st, old):
    reply = ctx.js(st, f"velesAcceptance.startScan({json.dumps(SERVICE_UUID)})")
    if reply.get("type") != "scan_state" or reply.get("status") != "started":
        raise ProductFailure(f"start_scan after the reopen: {reply.get('type')!r} code={reply.get('code')!r}")
    scan = reply.get("scan_handle")
    if scan == old["stop_scan"]:
        raise ProductFailure("the new session gave the same scan handle as the old one")
    device = _new_device(ctx, st, scan)
    reply = ctx.js(st, f"velesAcceptance.connectDevice({{device_handle: {json.dumps(device)}}})")
    if reply.get("type") != "connected":
        raise ProductFailure(f"connect after the reopen: {reply.get('type')!r} code={reply.get('code')!r}")
    if device == old["connect"] or reply["connection_handle"] == old["disconnect"]:
        raise ProductFailure("the new session gave the same handle as the old one")


def reopen_and_refuse_old_handles(ctx, st):
    """A new session of the same connector: the old handles are refused, a new connect gives new ones."""
    old = _old_handles(st)
    ctx.js(st, f"velesAcceptance.connect({json.dumps(ctx.host_name)})")
    reply = ctx.js(st, "velesAcceptance.hello()")
    if reply.get("type") != "ready":
        raise ProductFailure(f"hello after the reopen did not yield ready: {reply.get('type')!r} code={reply.get('code')!r}")
    refused = _refuse_old(ctx, st, old)
    _new_handles(ctx, st, old)
    _shut_down_reopened(ctx, st)
    ctx.rec.capture("reopen-old-handles", "host_events", {"refused": refused, "new_handles": True})


def _shut_down_reopened(ctx, st):
    """The second bridge has to end inside the observed window: its answer and then the end of its port."""
    reply = ctx.js(st, "velesAcceptance.shutdown()")
    if reply.get("type") != "shutdown_complete":
        raise ProductFailure(f"shutdown after the reopen answered {reply.get('type')!r}, not shutdown_complete")
    deadline = ctx.clock() + EXIT_WAIT_S
    while not ctx.js(st, "velesAcceptance.snapshot()").get("disconnect"):
        if ctx.clock() >= deadline:
            raise ProductFailure("the reopened bridge did not close its port after shutdown_complete")
        ctx.sleep(0.1)


def _trigger(ctx, st, how, fn):
    st["host_pid"] = _need(st, "host_pid", "no host process")
    st["trigger"] = how
    bind = getattr(ctx.pipe_tap, "bind", None)
    if bind is not None:
        bind(st["host_pid"])
    st["trigger_wall"] = ctx.rec.clock()
    out = fn()
    ctx.rec.capture(f"trigger-{how}", "chrome_cdp", {"trigger": how, "at": st["trigger_wall"], "result": out})


def literal_port_disconnect(ctx, st):
    _trigger(ctx, st, "literal_port_disconnect", lambda: ctx.js(st, "velesAcceptance.closePort()"))


def close_connector_tab(ctx, st):
    _trigger(ctx, st, "close_connector_tab", lambda: ctx.chrome.close_tab(_need(st, "target", "no connector tab")))


def chrome_owned_pipe_closure(ctx, st):
    _trigger(ctx, st, "chrome_owned_pipe_closure", lambda: ctx.chrome.browser_close())


def shutdown_request(ctx, st):
    def go():
        fire = getattr(ctx.rig, "fire_shutdown", None)  # the rig may post requests in the same step, to prove them pending
        reply = fire(ctx, st) if fire else ctx.js(st, "velesAcceptance.shutdown()")
        st["shutdown_reply"] = reply
        return reply
    _trigger(ctx, st, "shutdown_request", go)
    if st["shutdown_reply"].get("type") != "shutdown_complete":
        raise ProductFailure(f"shutdown answered {st['shutdown_reply'].get('type')!r}, not shutdown_complete")


def observe_last_json(ctx, st):
    if st.get("trigger") == "shutdown_request":
        ctx.rec.capture("last-json", "host_events", st["shutdown_reply"])
    elif ctx.pipe_tap is not None:
        ctx.rec.capture("last-json", "host_events", ctx.pipe_tap.last_json())
    elif ctx.case.get("pipe_tap") == "relay_companion":
        return NOT_OBSERVABLE
    else:
        raise Blocked("the connector is detached once the port/tab/Chrome is gone and Chrome owns the stdout pipe: "
                      "last JSON needs an independent pipe tap, which is not available")


def observe_stdout_close(ctx, st):
    if st.get("trigger") == "shutdown_request":
        deadline = ctx.clock() + EXIT_WAIT_S
        snap = None
        while ctx.clock() < deadline:
            snap = ctx.js(st, "velesAcceptance.snapshot()")
            if snap.get("disconnect"):
                ctx.rec.capture("stdout-close", "host_events", snap)
                return
            ctx.sleep(0.1)
        raise ProductFailure("no port disconnect (stdout close) after shutdown_complete")
    if ctx.pipe_tap is not None:
        ctx.rec.capture("stdout-close", "host_events", ctx.pipe_tap.stdout_closed())
    elif ctx.case.get("pipe_tap") == "relay_companion":
        return NOT_OBSERVABLE
    else:
        raise Blocked("stdout close is not observable under Chrome-owned launching without an independent pipe tap")


def observe_process_exit(ctx, st):
    pid = _need(st, "host_pid", "no host process")
    start = ctx.clock()
    deadline = start + EXIT_WAIT_S
    while ctx.clock() < deadline:
        if not ctx.observer.alive(st.get("host_row") or pid):
            gone_after = round(ctx.clock() - start, 3)
            code = ctx.pipe_tap.exit_code() if hasattr(ctx.pipe_tap, "exit_code") else {"exit_code": "not observable (Chrome-owned)"}
            ctx.rec.capture("process-exit", "process", {"host_pid": pid, "gone_after_s": gone_after, "trigger": st.get("trigger"), **code})
            return
        ctx.sleep(0.1)
    ctx.rec.capture("process-exit", "process", {"host_pid": pid, "survived_s": EXIT_WAIT_S, "trigger": st.get("trigger")})
    raise ProductFailure(f"host pid {pid} survived {EXIT_WAIT_S}s after {st.get('trigger')}")


# ---- direct-launch diagnostics (NOT Chrome-owned) ----------------------------------------------------------------------
def frame(obj):
    data = json.dumps(obj, separators=(",", ":")).encode()
    return struct.pack("<I", len(data)) + data


class DirectHost:
    """The production host started directly with the allowed origin as its only argument, over real pipes."""

    def __init__(self, popen, exe, origin, env, cwd):
        self.proc = popen([str(exe), origin], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, cwd=cwd)
        self.out, self.err, self.eof = bytearray(), bytearray(), threading.Event()
        threading.Thread(target=self._drain, args=(self.proc.stdout, self.out, self.eof), daemon=True).start()
        threading.Thread(target=self._drain, args=(self.proc.stderr, self.err, None), daemon=True).start()

    @staticmethod
    def _drain(stream, sink, done):
        try:
            while True:
                chunk = stream.read1(65536) if hasattr(stream, "read1") else stream.read(65536)
                if not chunk:
                    break
                sink += chunk
        finally:
            if done:
                done.set()

    def send(self, data):
        self.proc.stdin.write(data)
        self.proc.stdin.flush()

    def frames(self):
        buf, out = bytes(self.out), []
        while len(buf) >= 4:
            (n,) = struct.unpack("<I", buf[:4])
            if len(buf) < 4 + n:
                break
            out.append(json.loads(buf[4:4 + n]))
            buf = buf[4 + n:]
        return out, len(buf)

    def wait_frame(self, clock, sleep, timeout=15):
        deadline = clock() + timeout
        while clock() < deadline:
            fr, _ = self.frames()
            if fr:
                return fr[0]
            sleep(0.05)
        return None

    def close(self):
        if self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait(timeout=10)
        for stream in (self.proc.stdin, self.proc.stdout, self.proc.stderr):
            try:
                if stream is not None:
                    stream.close()
            except OSError:
                pass


def direct_launch(ctx, st):
    ctx.rec.control("not_chrome_owned_lifecycle", "pass", ctx.rec.capture("direct-launch", "process", {
        "launch": "direct", "argv": ["<exe>", ctx.origin], "chrome": False}))
    st["direct"] = DirectHost(ctx.popen, ctx.host_exe, ctx.origin, ctx.env, ctx.rec.out)


def direct_negotiate_ready(ctx, st):
    d = _need(st, "direct", "no direct host")
    d.send(frame({"envelope_version": 1, "type": "hello", "request_id": "d-hello", "api_versions": [1]}))
    reply = d.wait_frame(ctx.clock, ctx.sleep)
    ctx.rec.capture("hello-reply", "host_events", reply if reply is not None else {"no_reply": True})
    if not reply or reply.get("type") != "ready":
        raise ProductFailure(f"direct hello did not yield ready: {reply and reply.get('type')!r}")


def close_stdin_clean(ctx, st):
    st["direct"].proc.stdin.close()


def send_truncated_frame_then_eof(ctx, st):
    d = st["direct"]
    d.send(struct.pack("<I", 100) + b'{"envelope_version":1')  # declares 100 bytes, delivers 21, then EOF
    d.proc.stdin.close()


def direct_observe_last_json(ctx, st):
    d = st["direct"]
    d.eof.wait(EXIT_WAIT_S)
    frames, leftover = d.frames()
    ctx.rec.capture("last-json", "host_events", {"frames": frames, "trailing_partial_bytes": leftover})


def direct_observe_stdout_close(ctx, st):
    if not st["direct"].eof.wait(EXIT_WAIT_S):
        raise ProductFailure("stdout did not close after stdin EOF")
    ctx.rec.capture("stdout-close", "host_events", {"stdout_eof": True, "stderr_bytes": len(st["direct"].err)})


def direct_observe_process_exit(ctx, st):
    d = st["direct"]
    try:
        code = d.proc.wait(timeout=EXIT_WAIT_S)
    except subprocess.TimeoutExpired:
        raise ProductFailure("host did not exit after stdin EOF")
    ctx.rec.fields["process"] = {"exit_code": code}
    ctx.rec.capture("process-exit", "process", {"exit_code": code, "stderr": bytes(d.err[:512]).decode("ascii", "replace")})


CHROME = {"launch_chrome_disposable": launch_chrome_disposable, "load_extension": load_extension, "connect_native": connect_native,
          "negotiate_ready": negotiate_ready, "start_scan": start_scan, "observe_hygiene": observe_hygiene,
          "observe_live_hygiene": observe_live_hygiene, "reopen_and_refuse_old_handles": reopen_and_refuse_old_handles,
          "literal_port_disconnect": literal_port_disconnect, "close_connector_tab": close_connector_tab,
          "chrome_owned_pipe_closure": chrome_owned_pipe_closure, "shutdown_request": shutdown_request,
          "observe_last_json": observe_last_json, "observe_stdout_close": observe_stdout_close,
          "observe_process_exit": observe_process_exit}
DIRECT = {"direct_launch": direct_launch, "negotiate_ready": direct_negotiate_ready, "close_stdin_clean": close_stdin_clean,
          "send_truncated_frame_then_eof": send_truncated_frame_then_eof, "observe_last_json": direct_observe_last_json,
          "observe_stdout_close": direct_observe_stdout_close, "observe_process_exit": direct_observe_process_exit}


def handler_for(ctx, name):
    table = DIRECT if ctx.case["kind"] == "direct" else CHROME
    if name in table:
        return table[name]
    if ctx.case["kind"] == "direct":
        return lambda c, s: (_ for _ in ()).throw(Blocked(f"no direct handler for {name}"))
    return getattr(ctx.rig, name)  # phone/condition/link steps: rig or Blocked


def _record_manifest(ctx, data, intended):
    """Record the manifest bytes that Chrome will read; a difference from the intended bytes blocks."""
    rec = ctx.rec
    rec.capture("test-manifest", "test_manifest", data)
    rec.fields["test_manifest"] = {
        "path": "captures/test-manifest", "sha256": hashlib.sha256(data).hexdigest(),
        "host_sha256": rec.fields.get("binary", {}).get("sha256"), "allowed_origin": ctx.origin,
        "scope": "test_only_not_production_registration", "host_name": ctx.host_name}
    if data != intended:
        raise Blocked("the manifest that Chrome will read differs from the one the driver wrote")


def _register(ctx, st, registration):
    """Register the test manifest and record it. Returns the registration that cleanup must undo, or None."""
    rec = ctx.rec
    try:
        rec.capture("registration-setup", "registration", registration.register())
        if getattr(registration, "reads_back_after_launch", False):
            st["registration"] = registration  # read after Chrome placed it, before the native connect
        else:
            _record_manifest(ctx, registration.read_back(), registration.manifest_bytes)
    except (Refused, Blocked, OSError) as e:
        rec.block(f"registration refused: {e}")
        st["skip_actions"] = True
        # Cleanup is decided by what was actually mutated (journal written), NOT by the exception type.
        if not getattr(registration, "registered", False):
            return None
    return registration


def _run_actions(ctx, st):
    for name in ctx.case["required_actions"]:
        fn = handler_for(ctx, name)
        try:
            ctx.rec.run_action(name, lambda fn=fn: fn(ctx, st))
        except (Blocked, Refused, ProductFailure):
            break  # recorded by run_action; later steps would rest on a missing precondition
        except Exception:
            break  # recorded as a driver error by run_action: BLOCKED, record still written


def _run_post_checks(rec, post_checks):
    """Every check runs. Returns the first interrupt (or None), to be raised once the record is finalized."""
    interrupt = None
    for check in post_checks:
        try:
            check(rec)
        except Exception as e:  # noqa: BLE001
            rec.driver_error("post_check", e)
        except BaseException as e:  # noqa: BLE001 - finalize first, re-raise afterwards
            rec.driver_error("post_check", e)
            interrupt = interrupt or e
    return interrupt


def run_case(ctx, registration=None, post_checks=()):
    """Run every required action in order; stop at the first Blocked/ProductFailure/driver error; ALWAYS clean up
    and ALWAYS finalize a record. An unexpected exception is recorded as a driver error (BLOCKED, never FAIL)."""
    st = {}
    rec = ctx.rec
    interrupted = None
    try:
        if registration is not None:
            registration = _register(ctx, st, registration)
        if not st.get("skip_actions"):
            _run_actions(ctx, st)
    except BaseException as e:  # noqa: BLE001 - e.g. KeyboardInterrupt: finalize first, then re-raise
        interrupted = e
        rec.driver_error("run_case", e)
    finally:
        cleanup_interrupt = _cleanup(ctx, st, registration)
    post_interrupt = _run_post_checks(rec, post_checks)
    doc = rec.finalize()
    for interrupt in (interrupted, cleanup_interrupt, post_interrupt):
        if interrupt is not None:
            raise interrupt  # the record is already finalized
    return doc


def _stage(rec, label, fn, deferred, on_error=None):
    """Run one cleanup stage. An ordinary failure is recorded as a blocker; ANY BaseException (KeyboardInterrupt/SystemExit) is
    recorded, remembered in `deferred`, and swallowed for now so that every later stage still runs. It is re-raised by run_case
    only after the record is finalized."""
    try:
        fn()
    except Exception as e:  # noqa: BLE001 - reported, never hidden
        rec.block(on_error(e) if on_error else f"cleanup: {label} failed: {type(e).__name__}")
    except BaseException as e:  # noqa: BLE001
        rec.block(f"cleanup: {label} interrupted ({type(e).__name__}); remaining cleanup still runs")
        deferred.append(e)


def _cleanup(ctx, st, registration):
    """Every stage is attempted whatever happened in the earlier ones, in this order: rig, direct host, Chrome/profile, registration.
    Returns the first deferred interrupt (or None)."""
    rec = ctx.rec
    deferred = []
    cleanup = getattr(ctx.rig, "cleanup", None)
    if cleanup is not None:
        _stage(rec, "rig cleanup", lambda: cleanup(ctx, st), deferred)
    if "direct" in st:
        _stage(rec, "direct host close", lambda: st["direct"].close(), deferred)
    if ctx.chrome is not None:
        _stage(rec, "Chrome/profile disposal", lambda: ctx.chrome.dispose(), deferred)
    if registration is not None and getattr(registration, "registered", True):
        hint = getattr(registration, "recovery_hint", "")

        def restore():
            rec.capture("registration-restore", "registration", registration.unregister())

        def not_restored(e):
            return f"cleanup: REGISTRATION NOT RESTORED{' - ' + hint if hint else ''}: {type(e).__name__}: {e}"
        _stage(rec, "registration restore", restore, deferred, on_error=not_restored)
    return deferred[0] if deferred else None
