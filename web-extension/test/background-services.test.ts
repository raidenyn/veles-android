import { describe, expect, it, vi } from 'vitest';
import { setupBackgroundServices } from '../src/background/services';

function rig(channel?: 'production' | 'development') {
    const data: Record<string, unknown> = {};
    const local: Record<string, unknown> = {};
    const commits: unknown[] = [];
    const hooks: { beforeCommit?: () => void } = {};
    let listener!: (
        value: unknown,
        sender: chrome.runtime.MessageSender,
        respond: (result: unknown) => void,
    ) => boolean;
    let updated!: (id: number, change: chrome.tabs.OnUpdatedInfo) => void;
    let removed!: (id: number) => void;
    let replaced: ((added: number, removed: number) => void) | undefined;
    const writes: unknown[] = [];
    const badges: { text: string; tabId?: number }[] = [];
    const titles: string[] = [];
    let alarm!: (value: { name: string }) => void;
    let storedChange!: (changes: Record<string, { newValue?: unknown }>) => void;
    const alarms: unknown[] = [];
    const api = {
        runtime: {
            id: 'extension',
            getURL: (path: string) => `chrome-extension://extension/${path}`,
            onMessage: {
                addListener(fn: typeof listener) {
                    listener = fn;
                },
            },
            sendMessage: async (message: unknown) => {
                writes.push(message);
                const operationId = (message as { operationId: string }).operationId;
                hooks.beforeCommit?.();
                const response = await new Promise<{ ok: boolean }>((resolve) => {
                    listener(
                        { type: 'veles.clipboard.commit', operationId },
                        {
                            id: 'extension',
                            url: 'chrome-extension://extension/offscreen.html',
                        },
                        (result) => resolve(result as { ok: boolean }),
                    );
                });
                commits.push(response);
                return { ok: response.ok, operationId };
            },
        },
        storage: {
            local: {
                get: async (key: string) => ({ [key]: local[key] }),
                onChanged: {
                    addListener(fn: typeof storedChange) {
                        storedChange = fn;
                    },
                },
            },
            session: {
                get: async (key: string) => ({ [key]: data[key] }),
                set: async (value: Record<string, unknown>) => {
                    Object.assign(data, value);
                },
                remove: async (key: string) => {
                    Reflect.deleteProperty(data, key);
                },
            },
        },
        alarms: {
            onAlarm: {
                addListener(fn: typeof alarm) {
                    alarm = fn;
                },
            },
            create: async (_name: string, info: unknown) => {
                alarms.push(info);
            },
            clear: async () => undefined,
        },
        action: {
            setBadgeText: async (value: { text: string; tabId?: number }) => {
                badges.push(value);
            },
            setTitle: async ({ title }: { title: string }) => {
                titles.push(title);
            },
        },
        tabs: {
            get: async () => ({}),
            onUpdated: {
                addListener(fn: typeof updated) {
                    updated = fn;
                },
            },
            onRemoved: {
                addListener(fn: typeof removed) {
                    removed = fn;
                },
            },
            onReplaced: {
                addListener(fn: (added: number, removed: number) => void) {
                    replaced = fn;
                },
            },
        },
        offscreen: {
            Reason: { CLIPBOARD: 'CLIPBOARD' },
            hasDocument: async () => false,
            createDocument: async () => undefined,
            closeDocument: async () => undefined,
        },
    };
    const locks = {
        request: (_name: string, _options: unknown, callback: () => Promise<unknown>) => callback(),
    };
    setupBackgroundServices(api as unknown as typeof chrome, locks, channel);
    const sender = {
        id: 'extension',
        url: 'chrome-extension://extension/connector.html',
        documentId: 'doc-a',
        tab: { id: 7 },
    } as chrome.runtime.MessageSender;
    const send = (message: unknown, from = sender): Promise<Record<string, unknown>> =>
        new Promise((resolve) => {
            const handled = listener(message, from, (value) =>
                resolve(value as Record<string, unknown>),
            );
            if (!handled) resolve({});
        });
    return {
        /** A write by the connector page, as the worker sees it. */
        store: (key: string, value: unknown) => {
            local[key] = value;
            storedChange({ [key]: { newValue: value } });
        },
        send,
        sender,
        writes,
        badges,
        titles,
        alarms,
        alarm: (name: string) => alarm({ name }),
        updatedOther: (change: chrome.tabs.OnUpdatedInfo) => updated(9, change),
        updated: (change: chrome.tabs.OnUpdatedInfo) => updated(7, change),
        removed: () => removed(7),
        replaced: () => replaced?.(8, 7),
        data,
        local,
        commits,
        hooks,
    };
}

describe('worker service wiring', () => {
    it('revokes the removed tab generation when Chrome replaces a discarded tab', async () => {
        const r = rig();
        const { token } = await r.send({ type: 'veles.lifecycle.activate' });
        r.replaced();
        expect(await r.send({ type: 'veles.lifecycle.check', token })).toEqual({ ok: false });
        await vi.waitFor(() => expect(r.data['veles.lifecycle.7']).toBeNull());
    });
    it.each(['frozen', 'discarded', 'removed'])(
        'revokes generations on %s and rejects old copies/status',
        async (transition) => {
            const r = rig();
            const { token } = await r.send({ type: 'veles.lifecycle.activate' });
            expect(typeof token).toBe('string');
            expect(await r.send({ type: 'veles.clipboard.copy', token, code: '012345' })).toEqual({
                ok: true,
            });
            expect(r.writes).toEqual([
                expect.objectContaining({
                    type: 'veles.clipboard.write',
                    target: 'offscreen',
                    code: '012345',
                }),
            ]);
            if (transition === 'removed') r.removed();
            else r.updated({ [transition]: true });
            expect(await r.send({ type: 'veles.lifecycle.check', token })).toEqual({ ok: false });
            expect(await r.send({ type: 'veles.clipboard.copy', token, code: '654321' })).toEqual({
                ok: false,
            });
            expect(r.writes.length).toBe(1);
        },
    );
    async function counted() {
        const r = rig();
        const { token } = await r.send({ type: 'veles.lifecycle.activate' });
        const wallExpiry = Date.now() + 600_000;
        r.data['veles.history.v1'] = {
            version: 1,
            highestWall: Date.now(),
            entries: [
                {
                    wallExpiry,
                    event: {
                        phoneInstallationId: 'aa'.repeat(16),
                        eventId: 'bb'.repeat(16),
                        receiptEpochSeconds: '0',
                        remainingLifetime: 600,
                        code: '012345',
                        merchant: '',
                        amountMagnitude: '0',
                        amountScale: 0,
                        currency: 'THB',
                    },
                },
            ],
        };
        expect(await r.send({ type: 'veles.history.changed', token })).toEqual({ ok: true });
        return { ...r, token };
    }

    it('shows the count on every tab for a valid token', async () => {
        const r = await counted();

        expect(r.badges.at(-1)).toEqual({ text: '1' });
        expect(r.titles.at(-1)).toBe('Veles OTP: 1 recent code');
        expect(r.alarms).toHaveLength(1);
    });

    it('refuses extra fields, foreign senders and the removed status message', async () => {
        const r = await counted();
        const changed = { type: 'veles.history.changed', token: r.token };

        expect(await r.send({ ...changed, extra: 1 })).toEqual({ ok: false });
        expect(await r.send(changed, { ...r.sender, url: 'https://example.com/' })).toEqual({
            ok: false,
        });
        expect(await r.send({ type: 'veles.lifecycle.status', token: r.token })).toEqual({});
    });

    it.each(['frozen', 'discarded', 'removed', 'replaced'])(
        'clears the badge of a %s owner tab at once',
        async (transition) => {
            const r = await counted();

            if (transition === 'removed') r.removed();
            else if (transition === 'replaced') r.replaced();
            else r.updated({ [transition]: true });

            await vi.waitFor(() => expect(r.badges.at(-1)).toEqual({ text: '' }));
        },
    );

    it('leaves the badge when another tab goes', async () => {
        const r = await counted();

        r.updatedOther({ frozen: true });
        await r.send({ type: 'veles.lifecycle.check', token: r.token });

        expect(r.badges.at(-1)).toEqual({ text: '1' });
    });

    it('ignores an alarm with another name', async () => {
        const r = await counted();
        delete r.data['veles.history.v1'];
        const before = r.badges.length;

        r.alarm('other');
        await r.send({ type: 'veles.lifecycle.check', token: r.token });
        expect(r.badges).toHaveLength(before);
        r.alarm('veles.history.expiry');

        await vi.waitFor(() => expect(r.badges.at(-1)).toEqual({ text: '' }));
    });

    it('rejects wrong-page activation and unexpected payload fields', async () => {
        const r = rig();
        expect(
            await r.send(
                { type: 'veles.lifecycle.activate' },
                { ...r.sender, url: 'https://example.com' },
            ),
        ).toEqual({ token: null });
        expect(await r.send({ type: 'veles.lifecycle.activate', extra: true })).toEqual({
            ok: false,
        });
        expect(r.writes).toEqual([]);
    });
});

const SETTING = 'veles.settings.v1';

async function autoCopy(on: boolean | undefined) {
    const r = rig();
    const { token } = await r.send({ type: 'veles.lifecycle.activate' });
    if (on !== undefined) r.local[SETTING] = { version: 1, automaticCopy: on };
    const message = { type: 'veles.clipboard.auto-copy', token, code: '00A1B2' };
    return { ...r, token, message };
}

describe('automatic copy in the worker', () => {
    it('copies while the stored setting is on', async () => {
        const r = await autoCopy(true);

        expect(await r.send(r.message)).toEqual({ ok: true });
        expect(r.writes).toHaveLength(1);
        expect(Object.keys(r.writes[0] as object).sort()).toEqual([
            'code',
            'operationId',
            'target',
            'type',
        ]);
        expect(r.writes[0]).toMatchObject({ code: '00A1B2', type: 'veles.clipboard.write' });
    });

    it.each([undefined, false])('refuses with the setting %s', async (on) => {
        const r = await autoCopy(on);

        expect(await r.send(r.message)).toEqual({ ok: false });
        expect(r.writes).toEqual([]);
    });

    it('refuses the admission of a request whose setting was turned off meanwhile', async () => {
        const r = await autoCopy(true);
        r.hooks.beforeCommit = () => {
            r.local[SETTING] = { version: 1, automaticCopy: false };
        };

        expect(await r.send(r.message)).toEqual({ ok: false });
        expect(r.writes).toHaveLength(1);
        expect(r.commits).toEqual([{ ok: false }]);
    });

    it('refuses a request that waited through a turn off and on', async () => {
        const r = await autoCopy(true);
        r.hooks.beforeCommit = () => {
            delete r.hooks.beforeCommit;
            r.store(SETTING, { version: 1, automaticCopy: false });
            r.store(SETTING, { version: 1, automaticCopy: true });
        };

        expect(await r.send(r.message)).toEqual({ ok: false });
        expect(r.commits).toEqual([{ ok: false }]);
        expect(await r.send(r.message)).toEqual({ ok: true });
    });

    it('keeps a waiting request when a stored change leaves the setting on', async () => {
        const r = await autoCopy(true);
        r.hooks.beforeCommit = () => {
            r.store(SETTING, { version: 1, automaticCopy: true });
            r.store('another.key', 1);
        };

        expect(await r.send(r.message)).toEqual({ ok: true });
    });

    it('refuses extra fields, other senders and a frozen tab', async () => {
        const r = await autoCopy(true);

        expect(await r.send({ ...r.message, extra: 1 })).toEqual({ ok: false });
        expect(await r.send(r.message, { ...r.sender, url: 'https://example.com/' })).toEqual({
            ok: false,
        });
        r.updated({ frozen: true });
        expect(await r.send(r.message)).toEqual({ ok: false });
        expect(r.writes).toEqual([]);
    });

    it('leaves the diagnostic copy independent of the setting', async () => {
        const r = await autoCopy(false);

        expect(
            await r.send({ type: 'veles.clipboard.copy', token: r.token, code: '012345' }),
        ).toEqual({ ok: true });
    });
});

describe('the clipboard test message', () => {
    it.each(['production', 'development'] as const)('in a %s worker', async (channel) => {
        const r = rig(channel);
        const { token } = await r.send({ type: 'veles.lifecycle.activate' });

        const answer = await r.send({ type: 'veles.clipboard.copy', token, code: '012345' });

        // Production does not know the message: nothing answers it and nothing is written.
        expect(answer).toEqual(channel === 'production' ? {} : { ok: true });
        expect(r.writes).toHaveLength(channel === 'production' ? 0 : 1);
    });
});
