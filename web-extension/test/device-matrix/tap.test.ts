import { describe, expect, it, vi } from 'vitest';

import { installTap, type LogEntry } from './tap';

class FakePort {
    readonly posted: unknown[] = [];
    disconnects = 0;
    private readonly messages: ((message: unknown) => void)[] = [];
    private readonly ends: ((port: unknown) => void)[] = [];
    readonly onMessage = {
        addListener: (listener: (message: unknown) => void): void => {
            this.messages.push(listener);
        },
    };
    readonly onDisconnect = {
        addListener: (listener: (port: unknown) => void): void => {
            this.ends.push(listener);
        },
    };
    postMessage(message: unknown): void {
        this.posted.push(message);
    }
    disconnect(): void {
        this.disconnects += 1;
    }
    emit(message: unknown): void {
        for (const listener of this.messages) listener(message);
    }
    drop(): void {
        for (const listener of this.ends) listener(this);
    }
}

function setup() {
    const real: FakePort[] = [];
    const names: string[] = [];
    const runtime = {
        lastError: undefined as { message: string } | undefined,
        connectNative(name: string): unknown {
            names.push(name);
            const port = new FakePort();
            real.push(port);
            return port;
        },
    };
    const log: LogEntry[] = [];
    const controls = installTap(
        runtime,
        (entry) => log.push(entry),
        () => 5,
    );
    const open = () => {
        const facade = runtime.connectNative('host') as FakePort;
        const events: unknown[] = [];
        const ends = vi.fn();
        facade.onMessage.addListener((message) => events.push(message));
        facade.onDisconnect.addListener(ends);
        return { facade, events, ends, port: real[real.length - 1] };
    };
    return { runtime, real, names, log, controls, open };
}

const of = (log: LogEntry[], dir: LogEntry['dir']) => log.filter((entry) => entry.dir === dir);

describe('device-matrix tap', () => {
    it('passes posts and events through unchanged, once and in order', () => {
        const { open, log } = setup();
        const { facade, events, port } = open();
        const sent = [{ n: 1 }, { n: 2 }];
        const got = [{ n: 3 }, { n: 4 }];

        for (const message of sent) facade.postMessage(message);
        for (const message of got) port.emit(message);

        expect(port.posted).toHaveLength(2);
        expect(port.posted[0]).toBe(sent[0]);
        expect(events).toHaveLength(2);
        expect(events[0]).toBe(got[0]);
        expect(of(log, 'out').map((entry) => entry.data)).toEqual(sent);
        expect(of(log, 'in').map((entry) => entry.data)).toEqual(got);
        expect(of(log, 'open')).toEqual([
            { at: 5, port: 1, dir: 'open', by: 'page', data: 'host' },
        ]);
    });

    it('keeps lastError readable inside the end callback and names Chrome as the maker', () => {
        const { open, log, runtime } = setup();
        const { facade, port } = open();
        let seen: string | undefined;
        facade.onDisconnect.addListener(() => {
            seen = runtime.lastError?.message;
        });

        runtime.lastError = { message: 'host exited' };
        port.drop();

        expect(seen).toBe('host exited');
        expect(of(log, 'end')).toEqual([
            { at: 5, port: 1, dir: 'end', by: 'chrome', data: 'host exited' },
        ]);
    });

    it('closes the present port and tells its listeners, which Chrome does not', () => {
        const { open, log, controls } = setup();
        const { facade, ends, port } = open();

        controls.closePort();
        facade.disconnect();

        expect(ends).toHaveBeenCalledTimes(1);
        expect(port.disconnects).toBe(2);
        expect(of(log, 'control')).toHaveLength(2);
        expect(of(log, 'end').map((entry) => entry.by)).toEqual(['tap']);
    });

    it('names the page as the maker of its own disconnect, once', () => {
        const { open, log } = setup();
        const { facade, port } = open();

        facade.disconnect();
        port.drop();

        expect(of(log, 'end').map((entry) => entry.by)).toEqual(['page']);
    });

    it('holds events back and gives them on in order', () => {
        const { open, log, controls } = setup();
        const { events, port } = open();

        controls.hold();
        for (const n of [1, 2, 3]) port.emit(n);
        expect(events).toEqual([]);
        expect(of(log, 'in')).toEqual([]);
        controls.release();

        expect(events).toEqual([1, 2, 3]);
        expect(of(log, 'in').map((entry) => entry.data)).toEqual([1, 2, 3]);
    });

    it('replays events of an old port to the old or the present listeners', () => {
        const { open, log, controls } = setup();
        const first = open();
        first.port.emit('a');
        first.facade.disconnect();
        const second = open();

        controls.replay(1, [0], 'old');
        expect(first.events).toEqual(['a', 'a']);
        expect(second.events).toEqual([]);
        controls.replay(1, [0], 'current');

        expect(second.events).toEqual(['a']);
        expect(of(log, 'in')).toHaveLength(1);
        expect(of(log, 'control')).toHaveLength(2);
    });

    it('refuses to replay an event that the port never had', () => {
        const { open, controls } = setup();
        const { events } = open();

        expect(() => controls.replay(1, [99], 'current')).toThrow('no such event');
        expect(events).toEqual([]);
    });

    it('wraps the runtime only once when installed twice', () => {
        const { runtime, open, log, controls } = setup();

        const again = installTap(
            runtime,
            (entry) => log.push(entry),
            () => 9,
        );
        open().facade.postMessage({ n: 1 });

        expect(again).toBe(controls);
        expect(of(log, 'out')).toHaveLength(1);
    });
});
