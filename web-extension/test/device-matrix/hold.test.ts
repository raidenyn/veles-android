import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';

import { describe, expect, it } from 'vitest';

import { computerId, holdDevices, holdName } from './hold.ts';

const linux = process.platform === 'linux';
const phone = (role = 'phone a', id = randomUUID()) => ({ role, id });

describe.runIf(linux)('holdDevices', () => {
    it('refuses a second holder with the role and without the id', async () => {
        const device = phone();
        const first = await holdDevices([device]);
        const refused = holdDevices([device]);
        await expect(refused).rejects.toThrow('phone a is held by another run');
        await expect(holdDevices([device])).rejects.not.toThrow(device.id);
        await first.release();
        await (await holdDevices([device])).release();
    });

    it('frees the earlier holds when a later one fails', async () => {
        const [a, b] = [phone(), phone('phone b')];
        const other = await holdDevices([b]);
        await expect(holdDevices([a, b])).rejects.toThrow('phone b');
        await (await holdDevices([a])).release();
        await other.release();
    });

    it('frees the hold of a killed process', async () => {
        const id = randomUUID();
        const code = `require('node:net').createServer().listen('\\0' + ${JSON.stringify(
            holdName(id),
        )}, () => console.log('held'));`;
        const child = spawn(process.execPath, ['-e', code]);
        await once(child.stdout, 'data');
        await expect(holdDevices([phone('phone a', id)])).rejects.toThrow('held');
        const exit = once(child, 'exit');
        child.kill('SIGKILL');
        await exit;
        await (await holdDevices([phone('phone a', id)])).release();
    });
});

describe('device names', () => {
    it('are 32 hex digits behind a prefix', () => {
        expect(holdName('x')).toMatch(/^veles-device-[0-9a-f]{32}$/);
    });

    it('give the same computer for both ways to it', () => {
        expect(computerId('http://localhost:9333/')).toBe(computerId('http://127.0.0.1:9333'));
    });

    it('refuses a run on another system than Linux', async () => {
        await expect(holdDevices([phone()], 'darwin')).rejects.toThrow('needs Linux');
    });
});
