import { describe, expect, it, vi } from 'vitest';

import {
    CONNECTOR_CLAIM_RESULT_TYPE,
    CONNECTOR_CLAIM_TYPE,
    CONNECTOR_FOCUS_RESULT_TYPE,
    CONNECTOR_FOCUS_TYPE,
    CONNECTOR_OWNER_HERE_TYPE,
    CONNECTOR_OWNER_QUERY_TYPE,
    CONNECTOR_OWNER_PROBE_TYPE,
    CONNECTOR_RELEASE_TYPE,
    ConnectorOwnership,
    ConnectorOwnershipCoordinator,
    type ConnectorOwnershipApi,
    type OwnershipLockManager,
    type OwnershipMessageSender,
    type OwnershipRuntimeApi,
} from '../../src/connector/ownership';

const EXTENSION_ID = 'extension-id';

interface ProbeReply {
    type: string;
    documentId: string;
}

function backgroundApi(options: { alive?: boolean } = {}) {
    const probes: unknown[] = [];
    const focusCalls: string[] = [];
    let responder: ((message: ProbeReply) => unknown) | undefined;
    let alive = options.alive ?? true;
    let queryResponder: (() => unknown) | undefined;
    let tab: { id?: number; windowId?: number } = {};
    let updateFails = false;
    const api: OwnershipRuntimeApi = {
        runtime: {
            id: EXTENSION_ID,
            sendMessage: vi.fn(async (message: unknown) => {
                probes.push(message);
                if ((message as { type?: string }).type === CONNECTOR_OWNER_QUERY_TYPE) {
                    return queryResponder?.();
                }
                if (
                    typeof message === 'object' &&
                    message !== null &&
                    (message as { type?: string }).type === CONNECTOR_OWNER_PROBE_TYPE &&
                    responder !== undefined
                ) {
                    return responder(message as ProbeReply);
                }
                return undefined;
            }),
            onMessage: { addListener: vi.fn() },
        },
        tabs: {
            get: vi.fn(async () => {
                if (!alive) throw new Error('No tab');
                return tab;
            }),
            update: vi.fn(async (tabId: number) => {
                if (updateFails) throw new Error('No tab');
                focusCalls.push(`tab:${tabId}`);
                return {};
            }),
        },
        windows: {
            update: vi.fn(async (windowId: number) => {
                focusCalls.push(`window:${windowId}`);
                return {};
            }),
        },
        probeTimeoutMs: 25,
    };
    return {
        api,
        probes,
        focusCalls,
        setAlive(value: boolean) {
            alive = value;
        },
        setProbeResponder(value: ((message: ProbeReply) => unknown) | undefined) {
            responder = value;
        },
        setQueryResponder(value: (() => unknown) | undefined) {
            queryResponder = value;
        },
        setTab(value: { id?: number; windowId?: number }) {
            tab = value;
        },
        failUpdates() {
            updateFails = true;
        },
    };
}

function sender(tabId: number, windowId: number): OwnershipMessageSender {
    return { id: EXTENSION_ID, tab: { id: tabId, windowId } };
}

function claim(documentId: string, tabId: number, holdsLock = false) {
    return { type: CONNECTOR_CLAIM_TYPE, documentId, holdsLock };
}

describe('service-worker ownership arbitration', () => {
    it('grants one owner and denies a competing live document', async () => {
        const context = backgroundApi();
        context.setProbeResponder(() => ({
            type: CONNECTOR_OWNER_HERE_TYPE,
            documentId: 'doc-a',
        }));
        const coordinator = new ConnectorOwnershipCoordinator(context.api);

        await expect(coordinator.handle(claim('doc-a', 10), sender(10, 2))).resolves.toEqual({
            type: CONNECTOR_CLAIM_RESULT_TYPE,
            granted: true,
            owner: { tabId: 10, windowId: 2 },
        });
        await expect(coordinator.handle(claim('doc-b', 11), sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_CLAIM_RESULT_TYPE,
            granted: false,
            owner: { tabId: 10, windowId: 2 },
        });
        expect(coordinator.currentOwner()).toEqual({
            documentId: 'doc-a',
            tabId: 10,
            windowId: 2,
        });
    });

    it('serializes simultaneous claims without a lock so only one is granted', async () => {
        const context = backgroundApi();
        context.setProbeResponder(() => ({
            type: CONNECTOR_OWNER_HERE_TYPE,
            documentId: 'doc-a',
        }));
        const coordinator = new ConnectorOwnershipCoordinator(context.api);

        const [first, second] = await Promise.all([
            coordinator.handle(claim('doc-a', 10), sender(10, 2)),
            coordinator.handle(claim('doc-b', 11), sender(11, 3)),
        ]);
        expect(
            [first, second].filter((value) => (value as { granted: boolean }).granted),
        ).toHaveLength(1);
    });

    it('replaces a dead hidden owner instead of blocking forever', async () => {
        const context = backgroundApi();
        context.setProbeResponder(() => ({
            type: CONNECTOR_OWNER_HERE_TYPE,
            documentId: 'doc-a',
        }));
        const coordinator = new ConnectorOwnershipCoordinator(context.api);
        await coordinator.handle(claim('doc-a', 10), sender(10, 2));

        // The old document is gone; its tab may even be gone too.
        context.setAlive(false);
        context.setProbeResponder(undefined);
        await expect(coordinator.handle(claim('doc-b', 11), sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_CLAIM_RESULT_TYPE,
            granted: true,
            owner: { tabId: 11, windowId: 3 },
        });
    });

    it('treats the Web Lock holder as authoritative over a stale record', async () => {
        const context = backgroundApi();
        context.setProbeResponder(() => ({
            type: CONNECTOR_OWNER_HERE_TYPE,
            documentId: 'doc-a',
        }));
        const coordinator = new ConnectorOwnershipCoordinator(context.api);
        await coordinator.handle(claim('doc-a', 10), sender(10, 2));

        await expect(coordinator.handle(claim('doc-b', 11, true), sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_CLAIM_RESULT_TYPE,
            granted: true,
            owner: { tabId: 11, windowId: 3 },
        });
        expect(coordinator.currentOwner()?.documentId).toBe('doc-b');
    });

    it('releases only the matching document and focuses the owner window before its tab', async () => {
        const context = backgroundApi();
        context.setProbeResponder(() => ({
            type: CONNECTOR_OWNER_HERE_TYPE,
            documentId: 'doc-a',
        }));
        const coordinator = new ConnectorOwnershipCoordinator(context.api);
        await coordinator.handle(claim('doc-a', 10), sender(10, 2));

        await coordinator.handle(
            { type: CONNECTOR_RELEASE_TYPE, documentId: 'doc-b' },
            sender(11, 3),
        );
        expect(coordinator.currentOwner()?.documentId).toBe('doc-a');
        await coordinator.handle(
            { type: CONNECTOR_RELEASE_TYPE, documentId: 'doc-a' },
            sender(10, 2),
        );
        expect(coordinator.currentOwner()).toBeNull();

        await coordinator.handle(claim('doc-a', 10), sender(10, 2));
        await expect(
            coordinator.handle({ type: CONNECTOR_FOCUS_TYPE }, sender(11, 3)),
        ).resolves.toEqual({
            type: CONNECTOR_FOCUS_RESULT_TYPE,
            focused: true,
            owner: { tabId: 10, windowId: 2 },
        });
        expect(context.focusCalls).toEqual(['window:2', 'tab:10']);
    });

    it('ignores claims from outside the extension', async () => {
        const context = backgroundApi();
        const coordinator = new ConnectorOwnershipCoordinator(context.api);
        await expect(
            coordinator.handle(claim('doc-a', 10), {
                id: 'someone-else',
                tab: { id: 10, windowId: 2 },
            }),
        ).resolves.toBeUndefined();
        expect(coordinator.currentOwner()).toBeNull();
    });
});

const HERE = { type: CONNECTOR_OWNER_HERE_TYPE, documentId: 'doc-a', tabId: 10, windowId: 2 };
const OWNER_A = { tabId: 10, windowId: 2 };

function restarted() {
    const context = backgroundApi();
    context.setQueryResponder(() => HERE);
    return { context, coordinator: new ConnectorOwnershipCoordinator(context.api) };
}

const focusMessage = { type: CONNECTOR_FOCUS_TYPE };

function queries(context: ReturnType<typeof backgroundApi>) {
    return context.probes.filter(
        (message) => (message as { type?: string }).type === CONNECTOR_OWNER_QUERY_TYPE,
    );
}

describe('service-worker ownership after a lost record', () => {
    it('finds the owner again after a restart', async () => {
        const { context, coordinator } = restarted();
        await expect(coordinator.handle(focusMessage, sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_FOCUS_RESULT_TYPE,
            focused: true,
            owner: OWNER_A,
        });
        expect(context.focusCalls).toEqual(['window:2', 'tab:10']);
        expect(coordinator.currentOwner()?.documentId).toBe('doc-a');
    });

    it('asks when the recorded owner is dead', async () => {
        const { context, coordinator } = restarted();
        await coordinator.handle(claim('doc-x', 9), sender(9, 1));
        await coordinator.handle(focusMessage, sender(11, 3));
        expect(context.focusCalls).toEqual(['window:2', 'tab:10']);
    });

    it('focuses the window that holds the tab now', async () => {
        const context = backgroundApi();
        context.setProbeResponder(() => ({
            type: CONNECTOR_OWNER_HERE_TYPE,
            documentId: 'doc-a',
        }));
        const coordinator = new ConnectorOwnershipCoordinator(context.api);
        await coordinator.handle(claim('doc-a', 10), sender(10, 2));
        context.setTab({ id: 10, windowId: 7 });
        await expect(coordinator.handle(focusMessage, sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_FOCUS_RESULT_TYPE,
            focused: true,
            owner: { tabId: 10, windowId: 7 },
        });
        expect(context.focusCalls).toEqual(['window:7', 'tab:10']);
    });

    it('refuses a second page without a lock after a restart', async () => {
        const { coordinator } = restarted();
        await expect(coordinator.handle(claim('doc-b', 11), sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_CLAIM_RESULT_TYPE,
            granted: false,
            owner: OWNER_A,
        });
    });

    it('grants a lock holder without asking', async () => {
        const { context, coordinator } = restarted();
        await expect(coordinator.handle(claim('doc-b', 11, true), sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_CLAIM_RESULT_TYPE,
            granted: true,
            owner: { tabId: 11, windowId: 3 },
        });
        expect(queries(context)).toEqual([]);
    });

    it.each([
        [
            'rejected',
            () => {
                throw new Error('no receiver');
            },
        ],
        ['empty document id', () => ({ ...HERE, documentId: '' })],
        ['negative tab id', () => ({ ...HERE, tabId: -1 })],
        ['fractional window id', () => ({ ...HERE, windowId: 1.5 })],
    ])('grants the first page when the query answer is %s', async (_name, answer) => {
        const { context, coordinator } = restarted();
        context.setQueryResponder(answer);
        await expect(coordinator.handle(claim('doc-b', 11), sender(11, 3))).resolves.toEqual({
            type: CONNECTOR_CLAIM_RESULT_TYPE,
            granted: true,
            owner: { tabId: 11, windowId: 3 },
        });
    });

    it('grants the first page when the query is not answered in time', async () => {
        const { context, coordinator } = restarted();
        context.setQueryResponder(() => new Promise(() => undefined));
        const timers: (() => void)[] = [];
        context.api.setTimeout = (fn) => timers.push(fn);
        context.api.clearTimeout = () => undefined;
        const result = coordinator.handle(claim('doc-b', 11), sender(11, 3));
        await vi.waitFor(() => expect(timers).toHaveLength(1));
        timers[0]();
        await expect(result).resolves.toMatchObject({ granted: true });
    });

    it.each(['tabs.get', 'tabs.update'])(
        'reports no focus when the owner closed meanwhile (%s fails)',
        async (which) => {
            const { context, coordinator } = restarted();
            if (which === 'tabs.get') context.setAlive(false);
            else context.failUpdates();
            await expect(coordinator.handle(focusMessage, sender(11, 3))).resolves.toMatchObject({
                focused: false,
            });
            await expect(
                coordinator.handle(claim('doc-b', 11, true), sender(11, 3)),
            ).resolves.toMatchObject({ granted: true });
        },
    );
});

class FakeLocks implements OwnershipLockManager {
    held = false;
    requests: string[] = [];

    constructor(private readonly available = true) {}

    request(
        name: string,
        _options: { ifAvailable: true },
        callback: (lock: unknown | null) => Promise<void> | void,
    ): Promise<unknown> {
        this.requests.push(name);
        if (!this.available) {
            return Promise.resolve(callback(null));
        }
        this.held = true;
        const result = callback({ name });
        if (result === undefined) {
            this.held = false;
            return Promise.resolve();
        }
        return Promise.resolve(result).then(() => {
            this.held = false;
        });
    }
}

function pageApi(
    options: {
        locks?: FakeLocks | null;
        claim?: unknown;
        focus?: unknown;
        claimRejects?: boolean;
        currentTab?: () => Promise<{ id?: number; windowId?: number } | undefined>;
    } = {},
) {
    const sent: Record<string, unknown>[] = [];
    const listeners: ((
        message: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void,
    ) => boolean | undefined)[] = [];
    const api: ConnectorOwnershipApi = {
        runtime: {
            sendMessage: vi.fn(async (message: unknown) => {
                const value = message as Record<string, unknown>;
                sent.push(value);
                if (value.type === CONNECTOR_CLAIM_TYPE) {
                    if (options.claimRejects === true) throw new Error('worker unavailable');
                    return options.claim;
                }
                if (value.type === CONNECTOR_FOCUS_TYPE) return options.focus;
                return { type: CONNECTOR_RELEASE_TYPE, released: true };
            }),
            onMessage: {
                addListener: (listener) => {
                    listeners.push(listener);
                },
            },
        },
        ...(options.locks === undefined ? { locks: null } : { locks: options.locks }),
        currentTab: options.currentTab ?? (async () => ({ id: 5, windowId: 1 })),
        documentId: 'doc-page',
        requestTimeoutMs: 100,
    };
    return { api, sent, listeners };
}

describe('connector-page ownership client', () => {
    it('does not claim without the Web Lock and asks the worker to focus the owner', async () => {
        const locks = new FakeLocks(false);
        const context = pageApi({
            locks,
            focus: {
                type: CONNECTOR_FOCUS_RESULT_TYPE,
                focused: true,
                owner: { tabId: 10, windowId: 2 },
            },
        });
        const ownership = new ConnectorOwnership(context.api);
        await expect(ownership.claim()).resolves.toEqual({
            owner: false,
            reason: 'another-document',
            ownerTab: { tabId: 10, windowId: 2 },
        });
        expect(context.sent.map((message) => message.type)).toEqual([CONNECTOR_FOCUS_TYPE]);
    });

    it('announces a held Web Lock and becomes the owner before any native port exists', async () => {
        const locks = new FakeLocks(true);
        const context = pageApi({
            locks,
            claim: { type: CONNECTOR_CLAIM_RESULT_TYPE, granted: true },
        });
        const ownership = new ConnectorOwnership(context.api);
        await expect(ownership.claim()).resolves.toEqual({ owner: true });
        expect(ownership.isOwner()).toBe(true);
        expect(context.sent[0]).toMatchObject({
            type: CONNECTOR_CLAIM_TYPE,
            documentId: 'doc-page',
            holdsLock: true,
        });
        await ownership.release();
        expect(context.sent.at(-1)).toMatchObject({
            type: CONNECTOR_RELEASE_TYPE,
            documentId: 'doc-page',
        });
        expect(locks.held).toBe(false);
    });

    it('keeps a lock-held owner usable even when the worker answer is unavailable', async () => {
        const locks = new FakeLocks(true);
        const context = pageApi({ locks, claimRejects: true });
        const ownership = new ConnectorOwnership(context.api);
        await expect(ownership.claim()).resolves.toEqual({ owner: true });
    });

    it('fails closed without Web Locks when arbitration cannot answer', async () => {
        const context = pageApi({ locks: null, claimRejects: true });
        const ownership = new ConnectorOwnership(context.api);
        await expect(ownership.claim()).resolves.toEqual({ owner: false, reason: 'claim-failed' });
    });

    it('answers only its own owner-liveness probe', async () => {
        const context = pageApi({ locks: null, claim: { granted: false } });
        new ConnectorOwnership(context.api);
        const listener = context.listeners[0];
        const responses: unknown[] = [];
        listener?.({ type: CONNECTOR_OWNER_PROBE_TYPE, documentId: 'doc-page' }, {}, (response) =>
            responses.push(response),
        );
        listener?.({ type: CONNECTOR_OWNER_PROBE_TYPE, documentId: 'other-page' }, {}, (response) =>
            responses.push(response),
        );
        expect(responses).toEqual([{ type: CONNECTOR_OWNER_HERE_TYPE, documentId: 'doc-page' }]);
    });
});

type PageContext = ReturnType<typeof pageApi>;

/** Sends the owner query to the page and records what it answers. */
function ask(context: PageContext) {
    const answers: unknown[] = [];
    const returned = context.listeners.map((listener) =>
        listener({ type: CONNECTOR_OWNER_QUERY_TYPE }, {}, (response) => answers.push(response)),
    );
    return { answers, returned };
}

async function owningPage(options: Parameters<typeof pageApi>[0] = {}) {
    const context = pageApi({
        locks: new FakeLocks(true),
        claim: { type: CONNECTOR_CLAIM_RESULT_TYPE, granted: true },
        ...options,
    });
    const ownership = new ConnectorOwnership(context.api);
    await ownership.claim();
    return { context, ownership };
}

async function flush() {
    for (let n = 0; n < 8; n++) await Promise.resolve();
}

describe('connector page as the owner', () => {
    it('answers the owner query with its tab', async () => {
        const { context } = await owningPage();
        const { answers, returned } = ask(context);
        await flush();
        expect(returned).toEqual([true]);
        expect(answers).toEqual([
            {
                type: CONNECTOR_OWNER_HERE_TYPE,
                documentId: 'doc-page',
                tabId: 5,
                windowId: 1,
            },
        ]);
    });

    it('stays silent before a claim', async () => {
        const context = pageApi();
        new ConnectorOwnership(context.api);
        const { answers, returned } = ask(context);
        await flush();
        expect(returned).toEqual([false]);
        expect(answers).toEqual([]);
    });

    it('stays silent after a refused claim', async () => {
        const context = pageApi({
            locks: null,
            claim: { type: CONNECTOR_CLAIM_RESULT_TYPE, granted: false, owner: OWNER_A },
        });
        const ownership = new ConnectorOwnership(context.api);
        await ownership.claim();
        const { answers, returned } = ask(context);
        await flush();
        expect(returned).toEqual([false]);
        expect(answers).toEqual([]);
    });

    it('stays silent after it released ownership', async () => {
        const { context, ownership } = await owningPage();
        await ownership.release();
        const { answers, returned } = ask(context);
        await flush();
        expect(returned).toEqual([false]);
        expect(answers).toEqual([]);
    });

    it('answers nothing when it is released while the tab is read', async () => {
        let resolve: (tab: { id: number; windowId: number }) => void = () => undefined;
        const { context, ownership } = await owningPage({
            currentTab: () => new Promise((done) => (resolve = done)),
        });
        const { answers } = ask(context);
        await ownership.release();
        resolve({ id: 5, windowId: 1 });
        await flush();
        expect(answers).toEqual([undefined]);
    });

    it.each([
        [
            'rejects',
            async () => {
                throw new Error('gone');
            },
        ],
        ['has no tab id', async () => ({ windowId: 1 })],
    ])('answers nothing when the tab %s', async (_name, currentTab) => {
        const { context } = await owningPage({ currentTab });
        const { answers } = ask(context);
        await flush();
        expect(answers).toEqual([undefined]);
    });

    it('names the owner tab only when Chrome focused it', async () => {
        const context = pageApi({
            locks: new FakeLocks(false),
            focus: { type: CONNECTOR_FOCUS_RESULT_TYPE, focused: false, owner: OWNER_A },
        });
        await expect(new ConnectorOwnership(context.api).claim()).resolves.toEqual({
            owner: false,
            reason: 'another-document',
        });
    });

    it.each([
        [true, { owner: false, reason: 'another-document', ownerTab: OWNER_A }],
        [false, { owner: false, reason: 'another-document' }],
    ])('asks for the focus when the worker refused it (focused %s)', async (focused, expected) => {
        const context = pageApi({
            locks: null,
            claim: { type: CONNECTOR_CLAIM_RESULT_TYPE, granted: false, owner: OWNER_A },
            focus: { type: CONNECTOR_FOCUS_RESULT_TYPE, focused, owner: OWNER_A },
        });
        await expect(new ConnectorOwnership(context.api).claim()).resolves.toEqual(expected);
        expect(context.sent.map((message) => message.type)).toContain(CONNECTOR_FOCUS_TYPE);
    });
});
