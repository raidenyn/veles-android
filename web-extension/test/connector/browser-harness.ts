// Test-only packaged-browser harness.
//
// The built extension page is loaded in Chromium. This module runs before the
// production connector bundle in the ephemeral test copy and replaces only
// `chrome.runtime.connectNative` with an in-page simulated Native Port. The
// production bundle still performs the real bootstrap, controller, protocol,
// state and DOM rendering; nothing here is part of `dist/` or the package.
import type { NativePortLike } from '../../src/connector/port';
import { decodeFrame } from '../../src/session/frames';
import { RecordType } from '../../src/session/wire';
import { eventBytes } from '../delivery/event-bytes';
import { TestPhone } from '../session/client-harness';
import { PhoneSide } from '../session/phone-side';

type MessageListener = (message: unknown) => void;
type DisconnectListener = () => void;

class SimulatedNativePort implements NativePortLike {
    readonly posted: unknown[] = [];

    private readonly messageListeners: MessageListener[] = [];
    private readonly disconnectListeners: DisconnectListener[] = [];
    private readonly postedWaiters: ((message: Record<string, unknown>) => void)[] = [];
    private delivered = 0;
    private delivery: Promise<void> = Promise.resolve();

    readonly onMessage = {
        addListener: (listener: MessageListener): void => {
            this.messageListeners.push(listener);
        },
    };

    readonly onDisconnect = {
        addListener: (listener: DisconnectListener): void => {
            this.disconnectListeners.push(listener);
        },
    };

    postMessage(message: unknown): void {
        this.posted.push(message);
        this.flushPostedWaiters();
    }

    nextPosted(): Promise<Record<string, unknown>> {
        if (this.delivered < this.posted.length) {
            const message = this.posted[this.delivered];
            this.delivered += 1;
            return Promise.resolve(message as Record<string, unknown>);
        }
        return new Promise((resolve) => {
            this.postedWaiters.push(resolve);
        });
    }

    emit(value: unknown): Promise<void> {
        this.delivery = this.delivery.then(() => {
            for (const listener of [...this.messageListeners]) listener(value);
        });
        return this.delivery;
    }

    disconnect(): Promise<void> {
        this.delivery = this.delivery.then(() => {
            for (const listener of [...this.disconnectListeners]) listener();
        });
        return this.delivery;
    }

    private flushPostedWaiters(): void {
        while (this.postedWaiters.length > 0 && this.delivered < this.posted.length) {
            const waiter = this.postedWaiters.shift();
            if (waiter === undefined) return;
            const message = this.posted[this.delivered];
            this.delivered += 1;
            waiter(message as Record<string, unknown>);
        }
    }
}

const ports: SimulatedNativePort[] = [];
let active: SimulatedNativePort | null = null;

function connectSimulated(): NativePortLike {
    active = new SimulatedNativePort();
    ports.push(active);
    return active;
}

const chromeApi = (
    globalThis as unknown as {
        chrome?: { runtime?: { connectNative?: unknown } };
    }
).chrome;
if (chromeApi?.runtime === undefined || typeof chromeApi.runtime.connectNative !== 'function') {
    throw new Error('browser harness requires a Chrome extension runtime');
}
Object.defineProperty(chromeApi.runtime, 'connectNative', {
    configurable: true,
    writable: true,
    value: connectSimulated,
});

function requirePort(): SimulatedNativePort {
    if (active === null) throw new Error('the connector has not opened a simulated port');
    return active;
}

/** The identity of one seeded phone, as the test script keeps it between pages. */
interface PhoneKeys {
    installationId: string;
    privateKey: JsonWebKey;
    publicKey: JsonWebKey;
}

interface Sent {
    requestId: string;
    bytes: Uint8Array;
}

/** The next record that the page sends on this connection. */
async function nextSend(handle: string): Promise<Sent> {
    for (;;) {
        const message = await requirePort().nextPosted();
        if (message.type !== 'send' || message.connection_handle !== handle) continue;
        const text = atob(message.record_base64 as string);
        return {
            requestId: message.request_id as string,
            bytes: Uint8Array.from(text, (char) => char.charCodeAt(0)),
        };
    }
}

function acknowledge(handle: string, send: Sent): Promise<void> {
    return requirePort().emit({
        envelope_version: 1,
        api_version: 1,
        type: 'sent',
        request_id: send.requestId,
        connection_handle: handle,
    });
}

function deliver(handle: string, record: Uint8Array): Promise<void> {
    return requirePort().emit({
        envelope_version: 1,
        api_version: 1,
        type: 'message',
        connection_handle: handle,
        record_base64: btoa(String.fromCharCode(...record)),
    });
}

async function scriptedPhone(keys: PhoneKeys): Promise<TestPhone> {
    const curve = { name: 'ECDSA', namedCurve: 'P-256' };
    const identity = {
        privateKey: await crypto.subtle.importKey('jwk', keys.privateKey, curve, false, ['sign']),
        publicKey: await crypto.subtle.importKey('jwk', keys.publicKey, curve, true, ['verify']),
    };
    const id = keys.installationId.match(/../g) ?? [];
    return TestPhone.create({
        identity,
        installationId: Uint8Array.from(id, (byte) => parseInt(byte, 16)),
    });
}

/** Plays the phone half of one reconnect and answers the pull with one event. */
async function authenticate(handle: string, keys: PhoneKeys, code: string): Promise<void> {
    const side = new PhoneSide(await scriptedPhone(keys));
    const hello = await nextSend(handle);
    await acknowledge(handle, hello);
    await deliver(handle, await side.acceptClientHello(decodeFrame(hello.bytes).payload, null));
    await deliver(handle, await side.signatureFrame());
    const signature = await nextSend(handle);
    await side.acceptClientSignature(decodeFrame(signature.bytes).payload);
    await acknowledge(handle, signature);
    const confirm = await nextSend(handle);
    await acknowledge(handle, confirm);
    await deliver(handle, await side.confirmFrame());
    const pull = await nextSend(handle);
    await acknowledge(handle, pull);
    const event = eventBytes({
        phoneId: keys.installationId,
        n: 1,
        code,
        merchant: 'Fixture Shop',
        lifetimeSeconds: 600,
    });
    await deliver(
        handle,
        await side.applicationFrame(RecordType.PULL_EVENTS, 1n, Uint8Array.from([1, ...event])),
    );
}

Object.defineProperty(globalThis, '__velesConnectorHarness', {
    configurable: true,
    value: {
        portCount: (): number => ports.length,
        posted: (): unknown[] => requirePort().posted.slice(),
        nextPosted: (): Promise<Record<string, unknown>> => requirePort().nextPosted(),
        emit: (value: unknown): Promise<void> => requirePort().emit(value),
        disconnect: (): Promise<void> => requirePort().disconnect(),
        authenticate,
    },
});
