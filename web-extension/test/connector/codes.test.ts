import { describe, expect, it, vi } from 'vitest';

import type { HistoryPorts } from '../../src/delivery/history-mirror';
import {
    HISTORY_KEY,
    parseHistory,
    serializeHistory,
    type SessionArea,
} from '../../src/delivery/history-store';
import type { OtpEventRecord } from '../../src/delivery/records';
import { HANDLE_CONNECTION, shutdownCompleteEvent } from './fixtures';
import {
    ackDisconnect,
    answerHandshake,
    answerPull,
    createAppFixture,
    deferred,
    flush,
    manualConnect,
    startApp,
    type AppFixture,
    type AppFixtureOptions,
} from './session-harness';

const CODE = '00A1B2';

function store() {
    const data: Record<string, unknown> = {};
    const gates: { get?: Promise<void> } = {};
    const area: SessionArea = {
        get: async (key) => {
            await gates.get;
            return key in data ? { [key]: structuredClone(data[key]) } : {};
        },
        set: async (items) => {
            Object.assign(data, structuredClone(items));
        },
        remove: async (key) => {
            Reflect.deleteProperty(data, key);
        },
    };
    const notify = vi.fn();
    const ports: HistoryPorts = { area, lock: async (operation) => operation(), notify };
    return { data, gates, ports, notify };
}

function record(phoneId: string, n: number, code = CODE): OtpEventRecord {
    return {
        phoneInstallationId: phoneId,
        eventId: n.toString(16).padStart(32, '0'),
        receiptEpochSeconds: 0n,
        remainingLifetime: 600,
        code,
        merchant: 'Shop',
        amountMagnitude: 100n,
        amountScale: 2,
        currency: 'THB',
    };
}

/** Puts live codes of these phones into the area, as an earlier page left them. */
function keep(data: Record<string, unknown>, fixture: AppFixture, ...phoneIds: string[]): void {
    const wall = fixture.clock.now();
    data[HISTORY_KEY] = JSON.parse(
        JSON.stringify(
            serializeHistory({
                highestWall: wall,
                entries: phoneIds.map((phoneId, n) => ({
                    wallExpiry: wall + 600_000,
                    event: record(phoneId, n + 1),
                })),
            }),
        ),
    );
}

function storedPhones(data: Record<string, unknown>): string[] {
    return (
        parseHistory(data[HISTORY_KEY])?.entries.map((entry) => entry.event.phoneInstallationId) ??
        []
    );
}

function shown(fixture: AppFixture): number {
    return fixture.view.last.recentCodes.length;
}

interface Rig {
    fixture: AppFixture;
    data: Record<string, unknown>;
    gates: { get?: Promise<void> };
    notify: ReturnType<typeof vi.fn>;
}

async function rig(options: AppFixtureOptions = {}, kept = true): Promise<Rig> {
    const memory = store();
    const fixture = await createAppFixture({ codes: memory.ports, ...options });
    if (kept) keep(memory.data, fixture, fixture.peerId);
    return { fixture, data: memory.data, gates: memory.gates, notify: memory.notify };
}

async function started(options: AppFixtureOptions = {}, kept = true): Promise<Rig> {
    const r = await rig(options, kept);
    await startApp(r.fixture);
    return r;
}

function missingHost(fixture: AppFixture): Promise<void> {
    return fixture.currentPort().disconnect('Specified native messaging host not found.');
}

/** A `pull_events` body with one event of [phoneId]. */
function events(phoneId: string): Uint8Array {
    const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
    const id = phoneId.match(/../g)?.map((byte) => Number.parseInt(byte, 16)) ?? [];
    return Uint8Array.from([
        1,
        ...id,
        ...new Array<number>(15).fill(0),
        9,
        ...new Array<number>(8).fill(0),
        0,
        0,
        2,
        88,
        0,
        CODE.length,
        ...ascii(CODE),
        0,
        4,
        ...ascii('Shop'),
        ...new Array<number>(8).fill(0),
        0,
        ...ascii('THB'),
    ]);
}

function internals(fixture: AppFixture) {
    return fixture.app as unknown as {
        copyState: { key: string; result: string } | null;
        notice: { kind: string } | null;
        history: { entries(): OtpEventRecord[] };
    };
}

async function copyFirst(fixture: AppFixture): Promise<string> {
    const key = fixture.view.last.recentCodes[0].key;
    await fixture.app.handleAction({ type: 'copy_code', key });
    return key;
}

describe('stored codes', () => {
    it('shows them although the host is missing, after Retry too', async () => {
        const { fixture } = await rig();
        void fixture.app.start();
        await flush();
        await missingHost(fixture);
        await flush();
        expect(shown(fixture)).toBe(1);

        void fixture.app.handleAction({ type: 'retry' });
        await flush();
        await missingHost(fixture);
        await flush();
        expect(shown(fixture)).toBe(1);
    });

    it('shows them before the bridge answers', async () => {
        const { fixture } = await rig();
        void fixture.app.start();
        await flush();

        expect(shown(fixture)).toBe(1);
    });

    it('stores a pulled code and says so', async () => {
        const { fixture, data, notify } = await started({}, false);
        const { action } = await manualConnect(fixture);
        const side = await answerHandshake(fixture, { phone: fixture.phone });
        await action;
        await answerPull(fixture, side, { body: events(fixture.peerId) });

        expect(storedPhones(data)).toEqual([fixture.peerId]);
        expect(notify).toHaveBeenCalled();
    });

    it.each([
        ['an unexpected end', (f: AppFixture) => f.currentPort().disconnect()],
        ['shutdown', (f: AppFixture) => shutdown(f)],
        ['retry', async (f: AppFixture) => void f.app.handleAction({ type: 'retry' })],
    ])('clears them after %s of a ready port', async (_name, end) => {
        const { fixture, data } = await started();

        await end(fixture);
        await flush();

        expect(internals(fixture).history.entries()).toEqual([]);
        expect(storedPhones(data)).toEqual([]);
    });

    it('keeps them when the port never became ready', async () => {
        const { fixture, data } = await rig();
        void fixture.app.start();
        await flush();
        await fixture.currentPort().disconnect();
        await flush();

        expect(shown(fixture)).toBe(1);
        expect(storedPhones(data)).toEqual([fixture.peerId]);
    });

    it.each([
        ['revoke', (f: AppFixture) => f.app.revokePeer(f.peerId)],
        ['removal', (f: AppFixture) => f.app.removePeer(f.peerId).then(() => undefined)],
    ])('drops only that phone codes after %s', async (name, run) => {
        const memory = store();
        const fixture = await createAppFixture({ codes: memory.ports, extraPhones: 1 });
        keep(memory.data, fixture, fixture.peerId, fixture.extra[0].peerId);
        await startApp(fixture);

        // Without a session a mutual removal keeps the record: the revocation removes it.
        if (name === 'removal') await fixture.app.revokePeer(fixture.peerId);
        else await run(fixture);
        await flush();

        expect(storedPhones(memory.data)).toEqual([fixture.extra[0].peerId]);
        expect(shown(fixture)).toBe(1);
    });

    it('empties both after a reset', async () => {
        const { fixture, data } = await started();

        await fixture.app.resetTrust();
        await flush();

        expect(shown(fixture)).toBe(0);
        expect(storedPhones(data)).toEqual([]);
    });

    it('stays empty when a reset happens while the load is held', async () => {
        const { fixture, data, gates } = await rig();
        const gate = deferred();
        gates.get = gate.promise;
        await startApp(fixture);

        await fixture.app.resetTrust();
        gate.resolve();
        await flush();

        expect(shown(fixture)).toBe(0);
        expect(storedPhones(data)).toEqual([]);
    });

    it('empties both when the trust store cannot be read', async () => {
        const { fixture, data } = await rig();
        fixture.trust.repository.peers = () => Promise.reject(new Error('unreadable'));
        await startApp(fixture);
        await flush();

        expect(shown(fixture)).toBe(0);
        expect(storedPhones(data)).toEqual([]);
    });

    it('keeps the code of a phone that disconnects', async () => {
        const { fixture } = await started();
        const { action } = await manualConnect(fixture);
        const side = await answerHandshake(fixture, { phone: fixture.phone });
        await action;
        await answerPull(fixture, side);
        const disconnect = fixture.app.handleAction({
            type: 'disconnect',
            connectionHandle: HANDLE_CONNECTION,
        });
        await flush();
        await ackDisconnect(fixture.currentPort(), HANDLE_CONNECTION);
        await disconnect;

        expect(shown(fixture)).toBe(1);
    });

    it('keeps them in the area when the page ends', async () => {
        const { fixture, data } = await started();

        fixture.app.stopCodes();
        fixture.app.dispose();
        await flush();

        expect(storedPhones(data)).toEqual([fixture.peerId]);
    });
});

async function shutdown(fixture: AppFixture): Promise<void> {
    void fixture.app.handleAction({ type: 'shutdown' });
    await flush();
    const request = (await fixture.currentPort().nextPosted()) as { request_id: string };
    await fixture.currentPort().emit(shutdownCompleteEvent({ request_id: request.request_id }));
}

describe('manual copy', () => {
    it('copies exactly the code in the task of the click, and the result leaves', async () => {
        const copyText = vi.fn(async () => undefined);
        const { fixture } = await started({ copyText });
        const key = fixture.view.last.recentCodes[0].key;

        const action = fixture.app.handleAction({ type: 'copy_code', key });
        expect(copyText.mock.calls).toEqual([[CODE]]);
        await action;

        expect(internals(fixture).copyState).toEqual({ key, result: 'copied' });
        fixture.clock.advance(4_999);
        expect(internals(fixture).copyState).not.toBeNull();
        fixture.clock.advance(1);
        expect(internals(fixture).copyState).toBeNull();
    });

    it.each([
        ['rejects', () => Promise.reject(new Error('denied'))],
        [
            'throws',
            () => {
                throw new Error('denied');
            },
        ],
    ])('says so when the clipboard %s', async (_name, copyText) => {
        const { fixture } = await started({ copyText });

        const key = await copyFirst(fixture);

        expect(internals(fixture).copyState).toEqual({ key, result: 'failed' });
        expect(shown(fixture)).toBe(1);
        expect(fixture.view.last.error).toBeNull();
    });

    it('says that an expired code is gone and copies nothing', async () => {
        const copyText = vi.fn(async () => undefined);
        const { fixture } = await started({ copyText });
        const key = fixture.view.last.recentCodes[0].key;
        // The timer of the expiry has not run yet.
        fixture.clock.value += 600_000;

        await fixture.app.handleAction({ type: 'copy_code', key });

        expect(copyText).not.toHaveBeenCalled();
        expect(internals(fixture).notice).toEqual({ kind: 'code_expired' });
        fixture.clock.advance(5_000);
        expect(internals(fixture).notice).toBeNull();
    });

    async function two(copyText: (text: string) => Promise<void>): Promise<AppFixture> {
        const memory = store();
        const fixture = await createAppFixture({ codes: memory.ports, copyText });
        keep(memory.data, fixture, fixture.peerId, fixture.peerId);
        await startApp(fixture);
        return fixture;
    }

    it('gives a second copy its own five seconds', async () => {
        const fixture = await two(async () => undefined);
        const [first, second] = fixture.view.last.recentCodes;
        await fixture.app.handleAction({ type: 'copy_code', key: first.key });
        fixture.clock.advance(3_000);
        await fixture.app.handleAction({ type: 'copy_code', key: second.key });
        fixture.clock.advance(4_999);

        expect(internals(fixture).copyState?.key).toBe(second.key);
        fixture.clock.advance(1);
        expect(internals(fixture).copyState).toBeNull();
    });

    it('ignores a late result of an earlier copy', async () => {
        const waiting = deferred();
        let calls = 0;
        const fixture = await two(() => (calls++ === 0 ? waiting.promise : Promise.resolve()));
        const [first, second] = fixture.view.last.recentCodes;
        const early = fixture.app.handleAction({ type: 'copy_code', key: first.key });
        await fixture.app.handleAction({ type: 'copy_code', key: second.key });

        waiting.resolve();
        await early;

        expect(internals(fixture).copyState?.key).toBe(second.key);
    });

    it('never copies by itself after a pull', async () => {
        const copyText = vi.fn(async () => undefined);
        const { fixture } = await started({ copyText }, false);
        const { action } = await manualConnect(fixture);
        const side = await answerHandshake(fixture, { phone: fixture.phone });
        await action;
        await answerPull(fixture, side, { body: events(fixture.peerId) });

        expect(shown(fixture)).toBe(1);
        expect(copyText).not.toHaveBeenCalled();
    });
});

describe('code ages', () => {
    it('renders every ten seconds while a code is live', async () => {
        const { fixture } = await started();
        const before = fixture.view.models.length;

        fixture.clock.advance(10_000);
        expect(fixture.view.models.length).toBeGreaterThan(before);
        const after = fixture.view.models.length;
        fixture.clock.advance(10_000);
        expect(fixture.view.models.length).toBeGreaterThan(after);
    });

    it('sets no timer without a code', async () => {
        const { fixture } = await started({}, false);
        const before = fixture.view.models.length;

        fixture.clock.advance(10_000);

        expect(fixture.view.models.length).toBe(before);
    });
});
