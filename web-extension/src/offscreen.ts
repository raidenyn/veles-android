import { copyCode } from './background/clipboard';

/**
 * The worker's answer lets the write run. Its end is checked here, where the write happens, as
 * the answer may arrive after it: on the wall clock, and against the time that has passed since
 * the request left, which a wall clock set back cannot shorten. Both null stand for a copy
 * without an end time.
 */
function mayWrite(result: unknown, now: () => number, waited: number): boolean {
    if (typeof result !== 'object' || result === null) return false;
    const { ok, expiresAt, remainingMillis } = result as Record<string, unknown>;
    if (ok !== true) return false;
    if (expiresAt === null && remainingMillis === null) return true;
    if (typeof expiresAt !== 'number' || typeof remainingMillis !== 'number') return false;
    return now() < expiresAt && waited < remainingMillis;
}

export function setupOffscreen(
    runtime: typeof chrome.runtime,
    doc: Document,
    now: () => number = () => Date.now(),
    monotonic: () => number = () => performance.now(),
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
        const asked = monotonic();
        void runtime
            .sendMessage({ type: 'veles.clipboard.commit', operationId: value.operationId })
            .then(
                (result: unknown) => {
                    respond({
                        ok: mayWrite(result, now, monotonic() - asked) && copyCode(value.code, doc),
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
