import { copyCode } from './background/clipboard';

/**
 * The worker's answer lets the write run. The end time that comes with it is checked here, where the
 * write happens: the answer may arrive after it. Null stands for a copy without an end time.
 */
function mayWrite(result: unknown, now: () => number): boolean {
    if (typeof result !== 'object' || result === null) return false;
    const { ok, expiresAt } = result as { ok?: unknown; expiresAt?: unknown };
    if (ok !== true) return false;
    return expiresAt === null || (typeof expiresAt === 'number' && now() < expiresAt);
}

export function setupOffscreen(
    runtime: typeof chrome.runtime,
    doc: Document,
    now: () => number = () => Date.now(),
): void {
    runtime.onMessage.addListener((message: unknown, sender, respond) => {
        if (
            sender.id !== runtime.id ||
            sender.tab !== undefined ||
            sender.url !== runtime.getURL('background.js')
        )
            return false;
        if (typeof message !== 'object' || message === null || Array.isArray(message)) return false;
        const value = message as Record<string, unknown>;
        if (
            Object.keys(value).sort().join(',') !== 'code,operationId,target,type' ||
            typeof value.operationId !== 'string' ||
            !/^[a-f0-9-]{36}$/.test(value.operationId) ||
            value.target !== 'offscreen' ||
            value.type !== 'veles.clipboard.write'
        )
            return false;
        // The worker linearizes admission here, at execution rather than dispatch.
        // Revoked operations waiting in runtime messaging never reach the DOM copy.
        void runtime
            .sendMessage({ type: 'veles.clipboard.commit', operationId: value.operationId })
            .then(
                (result: unknown) => {
                    respond({
                        ok: mayWrite(result, now) && copyCode(value.code, doc),
                        operationId: value.operationId,
                    });
                },
                () => respond({ ok: false, operationId: value.operationId }),
            );
        return true;
    });
}

if (typeof chrome !== 'undefined' && typeof document !== 'undefined')
    setupOffscreen(chrome.runtime, document);
