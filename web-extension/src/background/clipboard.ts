import { isOtpCode } from '../delivery/event-bounds';

/** When the code of a copy ends, for the context that writes it. */
export interface CopyEnd {
    /** Wall clock, milliseconds. */
    expiresAt: number;
    /** What is left now, on the shorter of the wall clock and a monotonic clock. */
    remaining(): number;
}

export interface ClipboardApi {
    create(): Promise<void>;
    write(code: string, admit: () => Promise<boolean>, end: CopyEnd | null): Promise<boolean>;
    close(): Promise<void>;
}

export class ClipboardCoordinator {
    private queue: Promise<unknown> = Promise.resolve();
    private pending = 0;
    constructor(private readonly api: ClipboardApi) {}

    /**
     * [authorize] is asked before the helper exists, before the write, at admission and after it.
     * [end] goes to the writer with the admission; null for a copy without an end time.
     */
    copy(
        code: unknown,
        authorize: () => Promise<boolean>,
        end: CopyEnd | null = null,
    ): Promise<{ ok: boolean }> {
        if (!isOtpCode(code) || this.pending >= 16) {
            return Promise.resolve({ ok: false });
        }
        this.pending++;
        const operation = this.queue
            .then(async () => {
                let ok = false;
                let attempted = false;
                try {
                    if (!(await authorize())) return { ok: false };
                    attempted = true;
                    await this.api.create();
                    if (await authorize()) ok = await this.api.write(code, authorize, end);
                    // A revoked result cannot update current UI/status.
                    ok = ok && (await authorize());
                } catch {
                    ok = false;
                } finally {
                    if (attempted) {
                        try {
                            await this.api.close();
                        } catch {
                            ok = false;
                        }
                    }
                }
                return { ok };
            })
            .finally(() => {
                this.pending--;
            });
        this.queue = operation.catch(() => undefined);
        return operation;
    }
}

interface ClipboardDocument {
    createElement(tag: 'textarea'): { value: string; select(): void; remove(): void };
    body: { appendChild(element: unknown): unknown };
    execCommand(command: string): boolean;
}

// Deliberately no navigator.clipboard fallback: offscreen clipboard support
// uses DOM execCommand; clipboard denial is a reported result, never a retry.
export function copyCode(code: unknown, doc: ClipboardDocument): boolean {
    if (!isOtpCode(code)) return false;
    const input = doc.createElement('textarea');
    try {
        input.value = code;
        doc.body.appendChild(input);
        input.select();
        return doc.execCommand('copy');
    } catch {
        return false;
    } finally {
        input.value = '';
        input.remove();
    }
}
