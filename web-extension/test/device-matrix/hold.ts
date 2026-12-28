// Holds devices for one run of this machine: a listening abstract Unix socket per device. The kernel
// frees the name when the process ends in any way, so no lock can stay behind.

import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:net';

export function holdName(id: string): string {
    return `veles-device-${createHash('sha256').update(id).digest('hex').slice(0, 32)}`;
}

/** The same Chrome, however its address is written. */
export function computerId(cdp: string): string {
    return cdp.trim().replace('//localhost', '//127.0.0.1').replace(/\/+$/, '');
}

function listen(name: string): Promise<Server> {
    return new Promise((done, fail) => {
        const server = createServer((socket) => socket.destroy());
        server.once('error', fail);
        server.listen(`\0${name}`, () => done(server.unref()));
    });
}

const close = (server: Server): Promise<void> => new Promise((done) => server.close(() => done()));

export async function holdDevices(
    devices: { role: string; id: string }[],
    platform: NodeJS.Platform = process.platform,
): Promise<{ release(): Promise<void> }> {
    if (platform !== 'linux') throw new Error('a run with real devices needs Linux');
    const held: Server[] = [];
    const release = async (): Promise<void> => {
        await Promise.all(held.splice(0).map(close));
    };
    for (const { role, id } of devices) {
        try {
            held.push(await listen(holdName(id)));
        } catch (error) {
            await release();
            if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
            throw new Error(`${role} is held by another run`);
        }
    }
    return { release };
}
