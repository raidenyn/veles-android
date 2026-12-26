"""The watch side as a process: one request line in, one reply line out."""

import contextlib
import json
import os
import queue
import signal
import subprocess
import threading


class WatchError(Exception):
    """A failed step of the client; the message never holds what was sent."""


class Watch:
    def __init__(self, argv, link_argv, limit=45.0, replies=None):
        self._argv = [*argv, json.dumps(link_argv)]
        self._limit = limit
        self._replies = replies if replies is not None else queue.Queue()
        self._events = []
        self.process = None

    def __enter__(self):
        # Its own process group, so that the link it starts ends with it.
        self.process = subprocess.Popen(
            self._argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, start_new_session=True
        )
        threading.Thread(target=self._pump, args=(self.process.stdout,), daemon=True).start()
        return self

    def __exit__(self, *exit_info):
        with contextlib.suppress(OSError):
            self.process.stdin.close()
        try:
            self.process.wait(10)
        except subprocess.TimeoutExpired:
            pass
        with contextlib.suppress(OSError):
            os.killpg(self.process.pid, signal.SIGKILL)
        self.process.wait()

    def _pump(self, stream):
        for line in stream:
            self._replies.put(line)
        self._replies.put(None)

    def ask(self, do, **fields):
        try:
            self.process.stdin.write(json.dumps({"do": do, **fields}) + "\n")
            self.process.stdin.flush()
        except OSError as error:
            raise WatchError(f"{do}: the client has ended") from error
        return self._reply(do)

    def _reply(self, do):
        try:
            line = self._replies.get(timeout=self._limit)
        except queue.Empty as error:
            raise WatchError(f"{do}: no answer within the time limit") from error
        if line is None:
            raise WatchError(f"{do}: the client has ended")
        reply = json.loads(line)
        self._events.extend(reply.pop("link", []))
        if not reply.get("ok"):
            raise WatchError(f"{do}: {reply.get('error')}")
        return reply

    def link_events(self):
        return "".join(json.dumps(event) + "\n" for event in self._events)
