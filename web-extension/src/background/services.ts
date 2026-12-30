import { LifecycleCoordinator } from './lifecycle';
import { ClipboardCoordinator, type CopyEnd } from './clipboard';
import { AutomaticCopies } from './automatic-copies';
import { readAutomaticCopy, turnsOff } from '../delivery/copy-setting';
import { HISTORY_KEY } from '../delivery/history-store';
import { EXPIRY_ALARM, HistoryBadge, stealingLock, type StealableLocks } from './history-badge';

function createHistoryBadge(
    api: typeof chrome,
    locks: StealableLocks,
    now: () => number,
): HistoryBadge {
    return new HistoryBadge({
        area: api.storage.session,
        lock: stealingLock(locks, {
            setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
            clearTimeout: (handle) =>
                globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
        }),
        wall: now,
        setBadge: async (text, title) => {
            await Promise.all([api.action.setBadgeText({ text }), api.action.setTitle({ title })]);
        },
        setAlarm: async (when) => {
            if (when === null) await api.alarms.clear(EXPIRY_ALARM);
            else await api.alarms.create(EXPIRY_ALARM, { when });
        },
    });
}

export function setupBackgroundServices(
    api: typeof chrome,
    locks: StealableLocks = navigator.locks as unknown as StealableLocks,
    channel: 'production' | 'development' = __VELES_CHANNEL__,
    now: () => number = () => Date.now(),
    monotonic: () => number = () => performance.now(),
): void {
    const badge = createHistoryBadge(api, locks, now);
    const lifecycle = new LifecycleCoordinator({
        id: api.runtime.id,
        getURL: (path) => api.runtime.getURL(path),
        storage: api.storage.session,
        getTab: (id) => api.tabs.get(id),
        ended: (tabId) => badge.ended(tabId),
        token: () => crypto.randomUUID(),
    });
    interface Admission {
        admit: () => Promise<boolean>;
        end: CopyEnd | null;
    }
    const admissions = new Map<string, Admission>();
    const clipboard = new ClipboardCoordinator({
        create: async () => {
            // Recover a helper left by a terminated worker; no stale payload is reused.
            if (await api.offscreen.hasDocument()) await api.offscreen.closeDocument();
            await api.offscreen.createDocument({
                url: 'offscreen.html',
                reasons: [api.offscreen.Reason.CLIPBOARD],
                justification: 'Copy a one-time code to the clipboard',
            });
        },
        write: async (code, admit, end) => {
            const operationId = crypto.randomUUID();
            admissions.set(operationId, { admit, end });
            try {
                const result: unknown = await api.runtime.sendMessage({
                    type: 'veles.clipboard.write',
                    target: 'offscreen',
                    code,
                    operationId,
                });
                return (
                    typeof result === 'object' &&
                    result !== null &&
                    Object.keys(result).length === 2 &&
                    (result as { ok?: unknown }).ok === true &&
                    (result as { operationId?: unknown }).operationId === operationId
                );
            } finally {
                admissions.delete(operationId);
            }
        },
        close: () => api.offscreen.closeDocument(),
    });
    const generation = (token: unknown, sender: chrome.runtime.MessageSender) => () =>
        lifecycle.valid(token, sender);
    let turnOffs = 0;
    api.storage.local.onChanged.addListener((changes) => {
        if (turnsOff(changes)) turnOffs++;
    });
    const copies = new AutomaticCopies(now, monotonic);
    const fromConnector = (sender: chrome.runtime.MessageSender): boolean =>
        sender.id === api.runtime.id &&
        sender.url === api.runtime.getURL('connector.html') &&
        sender.tab?.id !== undefined;
    /**
     * An automatic copy also needs the stored setting, read again at each admission, no turn off
     * since the request arrived (a request that waited through off and on copies nothing), and a
     * code that still lives and was not cancelled. The last check is made after the slow ones.
     */
    const automatic = async (
        value: Record<string, unknown>,
        sender: chrome.runtime.MessageSender,
    ): Promise<{ ok: boolean }> => {
        const arrived = turnOffs;
        // Registered before the first await, so that a cancel which follows finds it.
        const copy = copies.begin(
            value.copyId,
            value.expiresAt,
            value.remainingMillis,
            value.token,
        );
        if (copy === null) return { ok: false };
        const admit = async () =>
            (await lifecycle.valid(value.token, sender)) &&
            (await readAutomaticCopy(api.storage.local)) &&
            turnOffs === arrived &&
            copy.live();
        try {
            return await clipboard.copy(value.code, admit, copy.end);
        } finally {
            copies.end(value.copyId as string);
        }
    };
    /**
     * Marked without an await, so that it is in time for an admission that is under way. A cancel
     * only stops a write, so the sender and the token of the copy are enough.
     */
    const cancel = (
        value: Record<string, unknown>,
        sender: chrome.runtime.MessageSender,
    ): { ok: boolean } => ({
        ok: fromConnector(sender) && copies.cancel(value.copyId, value.token),
    });
    /** Answers the clipboard page, once. It checks the end time itself, directly before the write. */
    const commit = async (
        value: Record<string, unknown>,
        sender: chrome.runtime.MessageSender,
    ): Promise<{ ok: boolean; expiresAt?: number | null; remainingMillis?: number | null }> => {
        if (
            sender.id !== api.runtime.id ||
            sender.tab !== undefined ||
            sender.url !== api.runtime.getURL('offscreen.html') ||
            typeof value.operationId !== 'string'
        )
            return { ok: false };
        const admission = admissions.get(value.operationId);
        admissions.delete(value.operationId);
        if (admission === undefined || !(await admission.admit())) return { ok: false };
        const { end } = admission;
        return {
            ok: true,
            expiresAt: end?.expiresAt ?? null,
            remainingMillis: end?.remaining() ?? null,
        };
    };
    api.tabs.onUpdated.addListener((id, change) => {
        if (change.frozen === true || change.discarded === true)
            void lifecycle.invalidate(id).catch(() => undefined);
    });
    api.tabs.onRemoved.addListener((id) => {
        void lifecycle.invalidate(id).catch(() => undefined);
    });
    api.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
        void lifecycle.invalidate(removedTabId).catch(() => undefined);
    });
    api.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name === EXPIRY_ALARM) void badge.expired().catch(() => undefined);
    });
    // The page may close or freeze between a write and its message, so the write itself also
    // sets the removal alarm.
    api.storage.session.onChanged.addListener((changes) => {
        if (HISTORY_KEY in changes) void badge.expired().catch(() => undefined);
    });
    const historyChanged = async (
        token: unknown,
        sender: chrome.runtime.MessageSender,
    ): Promise<{ ok: boolean }> => {
        const tabId = sender.tab?.id;
        if (!fromConnector(sender) || tabId === undefined) return { ok: false };
        return { ok: await badge.changed(tabId, () => lifecycle.valid(token, sender)) };
    };
    api.runtime.onMessage.addListener((message: unknown, sender, respond) => {
        if (typeof message !== 'object' || message === null || Array.isArray(message)) return false;
        const value = message as Record<string, unknown>;
        const fields: Record<string, string> = {
            'veles.lifecycle.activate': 'type',
            'veles.lifecycle.check': 'token,type',
            'veles.history.changed': 'token,type',
            'veles.lifecycle.end': 'token,type',
            'veles.clipboard.auto-copy': 'code,copyId,expiresAt,remainingMillis,token,type',
            'veles.clipboard.cancel': 'copyId,token,type',
            'veles.clipboard.commit': 'operationId,type',
        };
        // The clipboard test of the development build. The constant lets the bundler remove it.
        if (__VELES_CHANNEL__ === 'development' && channel === 'development') {
            fields['veles.clipboard.copy'] = 'code,token,type';
        }
        if (typeof value.type !== 'string' || !Object.hasOwn(fields, value.type)) return false;
        if (Object.keys(value).sort().join(',') !== fields[value.type]) {
            respond({ ok: false });
            return false;
        }
        const handle = async (): Promise<unknown> => {
            if (__VELES_CHANNEL__ === 'development' && value.type === 'veles.clipboard.copy')
                return clipboard.copy(value.code, generation(value.token, sender));
            switch (value.type) {
                case 'veles.clipboard.commit':
                    return commit(value, sender);
                case 'veles.lifecycle.activate':
                    return { token: await lifecycle.activate(sender) };
                case 'veles.lifecycle.check':
                    return { ok: await lifecycle.valid(value.token, sender) };
                case 'veles.history.changed':
                    return historyChanged(value.token, sender);
                case 'veles.lifecycle.end': {
                    return { ok: await lifecycle.end(value.token, sender) };
                }
                case 'veles.clipboard.auto-copy':
                    return automatic(value, sender);
                case 'veles.clipboard.cancel':
                    return cancel(value, sender);
            }
        };
        void handle().then(respond, () => respond({ ok: false }));
        return true;
    });
}
