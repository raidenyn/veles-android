"""A scripted Bumble central against a synthetic Veles GATT server over a virtual link.

Prints one JSON line per step on stdout; Bumble's HCI log goes to stderr.
"""

import asyncio
import hashlib
import json
import logging
import sys

from bumble.controller import Controller
from bumble.core import UUID, AdvertisingData
from bumble.device import Device, Peer
from bumble.gatt import Characteristic, CharacteristicValue, Service
from bumble.hci import Address
from bumble.host import Host
from bumble.link import LocalLink

SERVICE = UUID("8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51")
WRITE = UUID("8e400001-8f3c-4d1a-b64a-8e3c9b0d2a51")
NOTIFY = UUID("8e400002-8f3c-4d1a-b64a-8e3c9b0d2a51")
MTU = 247
# What one notification or write without response carries at that MTU.
NOTIFIED = bytes((i * 7 + 3) % 256 for i in range(MTU - 3))
WRITTEN = bytes((i * 11 + 5) % 256 for i in range(MTU - 3))
LIMIT = 5.0


def step(name, **fields):
    print(json.dumps({"step": name, **fields}), flush=True)


def payload(name, sent, received):
    digests = (hashlib.sha256(data).hexdigest() for data in (sent, received))
    step(name, **dict(zip(("sent", "received"), digests)), length=len(received))


def device(link, name, address):
    controller = Controller(name, link=link)
    return Device(name=name, address=Address(address), host=Host(controller, controller))


async def limited(awaitable):
    return await asyncio.wait_for(awaitable, LIMIT)


async def serve(server, written):
    """The synthetic peripheral: the two frozen characteristics, then advertising."""
    write = Characteristic(
        WRITE,
        Characteristic.Properties.WRITE_WITHOUT_RESPONSE,
        Characteristic.WRITEABLE,
        CharacteristicValue(write=lambda _, value: written.set_result(bytes(value))),
    )
    notify = Characteristic(NOTIFY, Characteristic.Properties.NOTIFY, Characteristic.READABLE, b"")
    server.add_service(Service(SERVICE, [write, notify]))
    server.advertising_data = bytes(
        AdvertisingData([(AdvertisingData.COMPLETE_LIST_OF_128_BIT_SERVICE_CLASS_UUIDS, bytes(SERVICE))])
    )
    await server.power_on()
    await server.start_advertising(auto_restart=False)
    step("advertising")
    return notify


async def scan(central):
    found = asyncio.get_running_loop().create_future()

    def on_advertisement(advertisement):
        listed = advertisement.data.get_all(AdvertisingData.COMPLETE_LIST_OF_128_BIT_SERVICE_CLASS_UUIDS)
        if not found.done() and any(SERVICE in uuids for uuids in listed):
            found.set_result(advertisement.address)

    central.on("advertisement", on_advertisement)
    await central.power_on()
    await central.start_scanning()
    address = await limited(found)
    await central.stop_scanning()
    step("found")
    return address


def one(peer, uuid, wanted):
    characteristics = peer.get_characteristics_by_uuid(uuid)
    if len(characteristics) != 1 or not characteristics[0].properties & wanted:
        raise RuntimeError(f"characteristic {uuid} is missing or lacks {wanted!r}")
    return characteristics[0]


async def discover(connection):
    peer = Peer(connection)
    step("mtu", value=await limited(peer.request_mtu(MTU)))
    await limited(peer.discover_services())
    await limited(peer.discover_characteristics())
    write = one(peer, WRITE, Characteristic.Properties.WRITE_WITHOUT_RESPONSE)
    notify = one(peer, NOTIFY, Characteristic.Properties.NOTIFY)
    step("discovered")
    return peer, write, notify


async def exchange(server, notifying, peer, write, notify, written):
    received = asyncio.get_running_loop().create_future()
    await limited(peer.subscribe(notify, received.set_result))
    step("subscribed")
    await limited(server.notify_subscribers(notifying, NOTIFIED))
    payload("notified", NOTIFIED, await limited(received))
    await limited(peer.write_value(write, WRITTEN, with_response=False))
    payload("written", WRITTEN, await limited(written))


async def round_trip():
    link = LocalLink()
    server = device(link, "server", "F0:F1:F2:F3:F4:F5")
    central = device(link, "central", "F5:F4:F3:F2:F1:F0")
    written = asyncio.get_running_loop().create_future()
    notifying = await limited(serve(server, written))
    connection = await limited(central.connect(await scan(central)))
    step("connected")
    peer, write, notify = await discover(connection)
    await exchange(server, notifying, peer, write, notify, written)
    await limited(connection.disconnect())
    step("disconnected")


if __name__ == "__main__":
    logging.basicConfig(stream=sys.stderr, level=logging.DEBUG, format="%(name)s %(message)s")
    logging.getLogger("asyncio").setLevel(logging.WARNING)
    asyncio.run(round_trip())
