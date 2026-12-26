// The port tap of the device matrix: it records what crosses the real Native Messaging port of the
// unmodified extension, and can close, hold and replay. Test tool, not product code.

export interface LogEntry {
    /** Epoch ms of the page. */
    at: number;
    /** 0 = no port. */
    port: number;
    dir: 'open' | 'out' | 'in' | 'end' | 'control' | 'page' | 'action';
    by: 'page' | 'chrome' | 'tap' | 'driver';
    /** Raw in memory, redacted in the file. */
    data: unknown;
}

export interface TapControls {
    closePort(): void;
    hold(): void;
    release(): void;
    replay(oldPort: number, indexes: number[], target: 'old' | 'current'): void;
}

/**
 * Self-contained: Playwright sends the source of this function to the page, so it uses nothing from
 * outside its body.
 */
export function installTap(
    runtime: { connectNative(name: string): unknown },
    report: (entry: LogEntry) => void,
    now: () => number,
): TapControls {
    type Listener = (...args: unknown[]) => void;
    interface Real {
        postMessage(message: unknown): void;
        disconnect(): void;
        onMessage: { addListener(listener: Listener): void };
        onDisconnect: { addListener(listener: Listener): void };
    }
    interface Tapped {
        id: number;
        real: Real;
        ended: boolean;
        events: unknown[];
        messages: Listener[];
        ends: Listener[];
    }
    const marked = runtime.connectNative as { tap?: TapControls };
    if (marked.tap !== undefined) return marked.tap;

    const ports: Tapped[] = [];
    let held: (() => void)[] | null = null;
    const log = (port: number, dir: LogEntry['dir'], by: LogEntry['by'], data: unknown): void =>
        report({ at: now(), port, dir, by, data });
    const end = (port: Tapped, by: LogEntry['by'], data: unknown): boolean => {
        if (port.ended) return false;
        port.ended = true;
        log(port.id, 'end', by, data);
        return true;
    };
    const tell = (listeners: Listener[], args: unknown[]): void => {
        for (const listener of [...listeners]) listener(...args);
    };
    const receive = (port: Tapped, args: unknown[]): void => {
        const deliver = (): void => {
            port.events.push(args[0]);
            log(port.id, 'in', 'chrome', args[0]);
            tell(port.messages, args);
        };
        if (held === null) deliver();
        else held.push(deliver);
    };
    const facade = (port: Tapped) => ({
        postMessage(message: unknown): void {
            log(port.id, 'out', 'page', message);
            port.real.postMessage(message);
        },
        disconnect(): void {
            end(port, 'page', null);
            port.real.disconnect();
        },
        onMessage: { addListener: (listener: Listener) => void port.messages.push(listener) },
        onDisconnect: { addListener: (listener: Listener) => void port.ends.push(listener) },
    });

    const connect = runtime.connectNative.bind(runtime);
    const tapped = (name: string) => {
        const port: Tapped = {
            id: ports.length + 1,
            real: connect(name) as Real,
            ended: false,
            events: [],
            messages: [],
            ends: [],
        };
        ports.push(port);
        log(port.id, 'open', 'page', name);
        port.real.onMessage.addListener((...args) => receive(port, args));
        port.real.onDisconnect.addListener((...args) => {
            const lastError = (runtime as { lastError?: { message?: string } }).lastError;
            end(port, 'chrome', lastError?.message ?? null);
            tell(port.ends, args);
        });
        return facade(port);
    };

    const controls: TapControls = {
        closePort(): void {
            const port = ports.at(-1);
            if (port === undefined || port.ended) return;
            log(port.id, 'control', 'tap', { control: 'closePort' });
            port.ended = true;
            port.real.disconnect();
            log(port.id, 'end', 'tap', null);
            // Chrome does not tell the side that disconnected, so the tap does.
            log(port.id, 'control', 'tap', { control: 'tell-listeners' });
            tell(port.ends, []);
        },
        hold(): void {
            held ??= [];
            log(ports.length, 'control', 'tap', { control: 'hold' });
        },
        release(): void {
            const waiting = held ?? [];
            held = null;
            log(ports.length, 'control', 'tap', { control: 'release' });
            for (const deliver of waiting) deliver();
        },
        replay(oldPort, indexes, target): void {
            const from = ports[oldPort - 1];
            const to = target === 'old' ? from : ports.at(-1);
            if (from === undefined || to === undefined) throw new Error('no such port');
            if (indexes.some((index) => !(index in from.events))) throw new Error('no such event');
            for (const index of indexes) {
                const event = from.events[index];
                log(to.id, 'control', 'tap', { control: 'replay', from: oldPort, index, event });
                tell(to.messages, [event]);
            }
        },
    };
    (tapped as { tap?: TapControls }).tap = controls;
    runtime.connectNative = tapped;
    return controls;
}
