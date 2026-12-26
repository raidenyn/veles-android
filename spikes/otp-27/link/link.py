"""The watch's radio side: a Bumble central that carries whole records over the virtual link.

JSON lines on stdin and stdout (design.md, "Link protocol"). Bumble logs go to stderr.
"""

import asyncio
import json
import logging
import random
import re
import signal
import sys
import threading

from bumble.core import UUID, AdvertisingData
from bumble.device import Device, Peer
from bumble.gatt import Characteristic
from bumble.hci import Address
from bumble.transport import open_transport

import fragments

SERVICE = UUID("8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51")
WRITE = UUID("8e400001-8f3c-4d1a-b64a-8e3c9b0d2a51")
NOTIFY = UUID("8e400002-8f3c-4d1a-b64a-8e3c9b0d2a51")
SCAN, CONNECT, GATT = 20.0, 15.0, 10.0
_ADDRESS = re.compile(r"(?i)\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b")


def emit(event, **fields):
    print(json.dumps({"event": event, **fields}), flush=True)


def random_static_address():
    # A new address per process: the phone may still hold a link to the previous one.
    octets = [random.SystemRandom().randrange(256) for _ in range(6)]
    octets[0] |= 0xC0
    return ":".join(f"{octet:02X}" for octet in octets)


def one(peer, uuid, wanted):
    found = peer.get_characteristics_by_uuid(uuid)
    if len(found) != 1 or not found[0].properties & wanted:
        raise RuntimeError(f"a characteristic is missing or lacks {wanted!r}")
    return found[0]


class Link:
    def __init__(self, device):
        self._device = device
        self._connection = None
        self._write = None
        self._mtu = 0
        self._reassembly = None
        self._transaction = 0

    async def connect(self, mtu):
        address = await asyncio.wait_for(self._scan(), SCAN)
        emit("found")
        self._connection = await asyncio.wait_for(self._device.connect(address), CONNECT)
        self._connection.on("disconnection", self._lost)
        peer = Peer(self._connection)
        self._mtu = await asyncio.wait_for(peer.request_mtu(mtu), GATT)
        self._reassembly = fragments.Reassembly(self._mtu)
        await self._discover(peer)
        emit("connected", mtu=self._mtu)

    async def _scan(self):
        found = asyncio.get_running_loop().create_future()

        def on_advertisement(advertisement):
            listed = advertisement.data.get_all(AdvertisingData.COMPLETE_LIST_OF_128_BIT_SERVICE_CLASS_UUIDS)
            if not found.done() and any(SERVICE in uuids for uuids in listed):
                found.set_result(advertisement.address)

        self._device.on("advertisement", on_advertisement)
        try:
            await self._device.start_scanning(active=True)
            return await found
        finally:
            self._device.remove_listener("advertisement", on_advertisement)
            await self._device.stop_scanning()

    async def _discover(self, peer):
        await asyncio.wait_for(peer.discover_services(), GATT)
        await asyncio.wait_for(peer.discover_characteristics(), GATT)
        self._write = one(peer, WRITE, Characteristic.Properties.WRITE_WITHOUT_RESPONSE)
        notify = one(peer, NOTIFY, Characteristic.Properties.NOTIFY)
        await asyncio.wait_for(peer.subscribe(notify, self._notified), GATT)
        self._peer = peer

    def _notified(self, value):
        try:
            found = self._reassembly.feed(bytes(value))
        except fragments.BadFragment as error:
            emit("error", text=f"bad fragment: {error}")
            asyncio.get_running_loop().create_task(self.disconnect())
            return
        if found:
            emit("record", hex=found[0].hex(), fragments=found[1])

    async def send(self, record):
        if self._connection is None:
            raise RuntimeError("not connected")
        self._transaction = self._transaction % 255 + 1
        frames = fragments.split(record, self._transaction, self._mtu)
        for frame in frames:
            await asyncio.wait_for(self._peer.write_value(self._write, frame, with_response=False), GATT)
        emit("sent", bytes=len(record), fragments=len(frames))

    def _lost(self, reason):
        self._connection = None
        emit("disconnected", reason=reason)

    async def disconnect(self):
        if self._connection is not None:
            await asyncio.wait_for(self._connection.disconnect(), CONNECT)


async def handle(link, request):
    operation = request.get("op")
    if operation == "connect":
        await link.connect(request["mtu"])
    elif operation == "send":
        await link.send(bytes.fromhex(request["hex"]))
    elif operation == "disconnect":
        await link.disconnect()
    else:
        raise ValueError("unknown request")


def describe(error):
    return _ADDRESS.sub("<address>", f"{type(error).__name__}: {error}")


async def serve(link, requests):
    while (line := await requests.get()) is not None:
        try:
            await handle(link, json.loads(line))
        except Exception as error:  # noqa: BLE001 - every failure is reported, then the link is dropped
            emit("error", text=describe(error))
            await link.disconnect()


def read_requests(loop, requests):
    """A thread, so that a blocked read never delays the exit."""
    def pump():
        for line in sys.stdin:
            loop.call_soon_threadsafe(requests.put_nowait, line)
        loop.call_soon_threadsafe(requests.put_nowait, None)

    threading.Thread(target=pump, daemon=True).start()


async def main():
    loop = asyncio.get_running_loop()
    requests = asyncio.Queue()
    task = asyncio.current_task()
    loop.add_signal_handler(signal.SIGTERM, task.cancel)
    async with await open_transport("android-netsim") as transport:
        device = Device.with_hci("watch", Address(random_static_address()), transport.source, transport.sink)
        await asyncio.wait_for(device.power_on(), GATT)
        link = Link(device)
        read_requests(loop, requests)
        emit("ready")
        try:
            await serve(link, requests)
        finally:
            await link.disconnect()


if __name__ == "__main__":
    logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
    asyncio.run(main())
