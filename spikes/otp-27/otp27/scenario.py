"""Steps 2 to 13 of the trace table, in order; a failed one ends the run."""

from dataclasses import dataclass

from otp27.trace import ORDER, problems_of

MTU, SMALL_MTU = 517, 185


@dataclass(frozen=True)
class Outcome:
    passed: bool
    failed_step: str
    secrets: tuple


@dataclass
class _Run:
    phone: object
    watch: object
    code: str = ""
    installation_id: str = ""
    fingerprint: str = ""
    logged: bool = False

    def secrets(self):
        shown = (self.code, self.installation_id, self.fingerprint, self.fingerprint.replace(" ", ""))
        return tuple(value for value in shown if value)

    def connect(self, mtu):
        reply = self.watch.ask("connect", mtu=mtu)
        return {"mtu": reply["mtu"], "found_ms": reply["found_ms"]}


def _plain(fingerprint):
    return (fingerprint or "").replace(" ", "").upper()


def _sharing(run):
    run.phone.fresh_with_sharing()
    run.installation_id = run.watch.ask("hello")["installation_id"]
    return {}


def _connected(run):
    run.code = run.phone.open_window()
    return run.connect(MTU)


def _wrong_code(run):
    wrong = run.code[:-1] + str((int(run.code[-1]) + 1) % 10)
    reply = run.watch.ask("enroll", code=wrong)
    stored = run.phone.peer_state() is not None
    run.watch.ask("disconnect")
    return {"failed": reply["failed"], "client_peers": reply["peers"], "phone_peer": stored}


def _enrolled(run):
    run.connect(MTU)
    reply = run.watch.ask("enroll", code=run.code)
    run.fingerprint = reply["fingerprint"] or ""
    state = run.phone.peer_state()
    shown = _plain(run.phone.fingerprint())
    same = bool(shown) and shown == _plain(run.fingerprint)
    return {"client": reply["state"], "phone": state, "same_fingerprint": same, "ended_by": reply["ended_by"]}


def _session(run, mtu):
    connected = run.connect(mtu)
    reply = run.watch.ask("session")
    return {"class": reply["class"], "mtu": connected["mtu"], "prefix_changed": reply["prefix_changed"]}


def _first_session(run):
    fields = _session(run, MTU)
    run.watch.ask("disconnect")
    return fields


def _second_session(run):
    return _session(run, SMALL_MTU)


def _pulled(run):
    seeded = run.phone.seed()
    reply = run.watch.ask("pull")
    return {
        "count": reply["count"],
        "same_events": sorted(reply["events"]) == sorted(seeded),
        "bytes": reply["bytes"],
        "fragments": reply["fragments"],
    }


def _pushed(run):
    run.phone.schedule_push()
    reply = run.watch.ask("push")
    run.watch.ask("ack")
    # The phone's line for this id appears only after the acknowledgement.
    run.logged = run.phone.acknowledged(reply["event"])
    return {"same_event": run.logged, "lifetime": reply["lifetime"]}


def _acked(run):
    return {"phone_logged": run.logged}


def _revoked(run):
    run.watch.ask("disconnect")
    return {"phone_logged": run.phone.revoke(run.installation_id)}


def _rejected(run):
    run.connect(MTU)
    reply = run.watch.ask("rejected")
    run.watch.ask("disconnect")
    return {name: reply[name] for name in ("frame_type", "protected_records", "closed")}


def _done(run):
    return {}


_STEPS = (
    _sharing, _connected, _wrong_code, _enrolled, _first_session, _second_session,
    _pulled, _pushed, _acked, _revoked, _rejected, _done,
)


def _text(error, run):
    text = str(error) or type(error).__name__
    for secret in run.secrets():
        text = text.replace(secret, "<secret>")
    return text


def _attempt(position, action, run, trace):
    """The problem that ends the run, or None after the step's line was written."""
    try:
        fields = action(run)
    except Exception as error:  # noqa: BLE001 - every failure of a step is its result
        return _text(error, run)
    problems = problems_of(position, fields)
    if problems:
        return "; ".join(problems)
    trace.step(ORDER[position], **fields)
    return None


def play(phone, watch, trace):
    """Step 1, `booted`, is the caller's: it belongs to the emulator."""
    run = _Run(phone, watch)
    for position, action in enumerate(_STEPS, start=1):
        problem = _attempt(position, action, run, trace)
        if problem is not None:
            trace.failed(ORDER[position], problem)
            return Outcome(False, ORDER[position], run.secrets())
    return Outcome(True, None, run.secrets())
