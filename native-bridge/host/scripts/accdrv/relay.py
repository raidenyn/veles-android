"""Pipe tap: what the recording relay (acceptance/pipe-relay) stored about the bridge's last output (design D7).

The relay makes one `start-<n>` folder for each start. The tap reads the one whose `child_pid` is the bridge that
ran at the trigger. A log without its end, or output that stops inside a frame, is Blocked: nothing is guessed.
"""
import json
import struct
import time

from .errors import Blocked

WAIT_S = 10.0  # the bridge's own bound is 5 s; the relay writes its end lines right after


class RelayTap:
    def __init__(self, log_dir, clock=time.time, sleep=time.sleep):
        self.log_dir, self.clock, self.sleep = log_dir, clock, sleep
        self.pid = None

    def bind(self, pid):
        """The process that ran at the trigger."""
        self.pid = pid

    def _events(self, folder):
        try:
            text = (folder / "events.jsonl").read_text(encoding="utf-8")
        except OSError:
            return []
        lines = text.split("\n")[:-1]  # a line without its newline is still being written
        try:
            return [json.loads(line) for line in lines]
        except ValueError:
            raise Blocked(f"the relay log {folder.name} holds a line that is not JSON")

    def _folder(self):
        if self.pid is None:
            raise Blocked("no bridge process was bound to the pipe tap")
        for folder in sorted(self.log_dir.glob("start-*")):
            if any(e.get("kind") == "start" and e.get("child_pid") == self.pid for e in self._events(folder)):
                return folder
        raise Blocked("no relay log names the bridge process that ran at the trigger")

    def _end(self, kind, what):
        """(folder, the event of `kind`), waited for up to the time limit."""
        deadline = self.clock() + WAIT_S
        while True:
            folder = self._folder()
            for event in self._events(folder):
                if event.get("kind") == kind:
                    return folder, event
            if self.clock() >= deadline:
                raise Blocked(f"the relay log has no {what}")
            self.sleep(0.1)

    def stdout_closed(self):
        _, event = self._end("out_eof", "end of output")
        return {"stdout_eof": True, "wall_ms": event.get("wall_ms"), "source": "relay"}

    def exit_code(self):
        _, event = self._end("exit", "exit line")
        return {"signal": event["signal"]} if "signal" in event else {"exit_code": event.get("code")}

    def last_json(self):
        folder, _ = self._end("out_eof", "end of output")
        frames, rest = _frames((folder / "stdout.bin").read_bytes())
        if rest:
            raise Blocked(f"the bridge's output ends inside a frame ({rest} bytes left over)")
        if not frames:
            raise Blocked("the bridge wrote no frame")
        return {"last_frame": _without_record(frames[-1]), "frames": len(frames), "rest_bytes": 0}


def _frames(data):
    """(complete frames, bytes left over) of Native Messaging output."""
    frames = []
    while len(data) >= 4:
        (size,) = struct.unpack("<I", data[:4])
        if len(data) < 4 + size:
            break
        try:
            frames.append(json.loads(data[4:4 + size]))
        except ValueError:
            raise Blocked("a frame of the bridge's output is not JSON")
        data = data[4 + size:]
    return frames, len(data)


def _without_record(frame):
    """A record is private content: only its encoded length is kept."""
    if not isinstance(frame, dict) or "record_base64" not in frame:
        return frame
    kept = {k: v for k, v in frame.items() if k != "record_base64"}
    kept["record_length"] = len(str(frame["record_base64"]))
    return kept
