# veles: observe.py
# Reports each host of the test folder when it is seen and when it ends (no exit code on macOS),
# until observe.stop exists.
import os
import re
import select
import subprocess
import sys
import time

root = sys.argv[1]
stop = os.path.join(root, 'observe.stop')
if os.path.exists(stop):
    os.remove(stop)
pattern = '^' + re.escape(root) + '/(bundle|host2)/'
milliseconds = lambda: int(time.time() * 1000)
queue = select.kqueue()
seen = set()
live = set()


def watch_new():
    found = subprocess.run(['pgrep', '-f', pattern], capture_output=True, text=True).stdout
    for pid in map(int, found.split()):
        if pid in seen:
            continue
        seen.add(pid)
        event = select.kevent(pid, select.KQ_FILTER_PROC, select.KQ_EV_ADD, select.KQ_NOTE_EXIT)
        queue.control([event], 0)
        live.add(pid)
        print(f'seen at={milliseconds()} pid={pid}', flush=True)


def write_exits(wait):
    for event in queue.control(None, 8, wait):
        live.discard(event.ident)
        print(f'exit at={milliseconds()} pid={event.ident}', flush=True)


print('observer ready', flush=True)
end = time.time() + 600
while time.time() < end and not os.path.exists(stop):
    watch_new()
    write_exits(0.05)
write_exits(0)
for pid in sorted(live):
    print(f'still running pid={pid}')
print('observer done', flush=True)
