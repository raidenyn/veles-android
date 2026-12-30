import { describe, it, expect } from 'vitest';
import { AutomaticCopies } from '../src/background/automatic-copies';
import { setupOffscreen } from '../src/offscreen';

describe('offscreen worker provenance and execution admission', () => {
    const DEADLINE = 100;
    function rig(
        admitted: boolean,
        expiresAt: unknown = DEADLINE,
        remainingMillis: unknown = expiresAt === null ? null : DEADLINE - 99,
        approve?: () => Promise<unknown>,
    ) {
        const clock = { now: 99, mono: 5_000 };
        let approvalTravel = 0;
        let listener!: (
            message: unknown,
            sender: chrome.runtime.MessageSender,
            respond: (result: unknown) => void,
        ) => boolean;
        let copies = 0;
        const input = {
            value: '',
            select() {
                return;
            },
            remove() {
                return;
            },
        };
        const runtime = {
            id: 'extension',
            getURL: (path: string) => `chrome-extension://extension/${path}`,
            onMessage: {
                addListener(fn: typeof listener) {
                    listener = fn;
                },
            },
            sendMessage: async () => {
                if (approve !== undefined) return approve();
                clock.now += approvalTravel;
                clock.mono += approvalTravel;
                return { ok: admitted, expiresAt, remainingMillis };
            },
        };
        setupOffscreen(
            runtime as unknown as typeof chrome.runtime,
            {
                createElement: () => input,
                body: {
                    appendChild() {
                        return;
                    },
                },
                execCommand() {
                    copies++;
                    return true;
                },
            } as unknown as Document,
            () => clock.now,
            () => clock.mono,
        );
        const message = {
            type: 'veles.clipboard.write',
            target: 'offscreen',
            code: '012345',
            operationId: '12345678-1234-1234-1234-123456789abc',
        };
        const sender = { id: 'extension', url: 'chrome-extension://extension/background.js' };
        const send = (from = sender, value: unknown = message): Promise<unknown> =>
            new Promise((resolve) => {
                if (!listener(value, from, resolve)) resolve(undefined);
            });
        const delayApproval = (ms: number) => (approvalTravel = ms);
        return { send, message, sender, copies: () => copies, input, delayApproval, clock };
    }
    it('does not copy when the worker revokes execution admission', async () => {
        const r = rig(false);
        expect(await r.send()).toEqual({ ok: false, operationId: r.message.operationId });
        expect(r.copies()).toBe(0);
    });
    it('copies once after admission and erases its temporary text', async () => {
        const r = rig(true);
        expect(await r.send()).toEqual({ ok: true, operationId: r.message.operationId });
        expect(r.copies()).toBe(1);
        expect(r.input.value).toBe('');
    });
    it.each([1, 2])(
        'does not copy when the approval arrives %i ms later, at the end',
        async (ms) => {
            const r = rig(true);
            r.delayApproval(ms);
            expect(await r.send()).toEqual({ ok: false, operationId: r.message.operationId });
            expect(r.copies()).toBe(0);
        },
    );
    it('copies under an approval without an end time, as of the diagnostic copy', async () => {
        const r = rig(true, null);
        r.delayApproval(1_000);
        expect(await r.send()).toEqual({ ok: true, operationId: r.message.operationId });
    });
    it.each([false, '200', Number.NaN])('refuses an approval with end time %s', async (end) => {
        const r = rig(true, end);
        expect(await r.send()).toEqual({ ok: false, operationId: r.message.operationId });
        expect(r.copies()).toBe(0);
    });
    it.each([false, '1', Number.NaN, null])(
        'refuses an approval with %s time left',
        async (left) => {
            const r = rig(true, DEADLINE, left);
            expect(await r.send()).toEqual({ ok: false, operationId: r.message.operationId });
            expect(r.copies()).toBe(0);
        },
    );
    // The wall clock is set back while the approval travels, so only the monotonic time can tell.
    it.each([
        [0, true],
        [1, false],
        [2, false],
    ])('counts the time of an approval that travels %i ms on its own clock', async (ms, ok) => {
        const worker = { wall: 10_000, mono: 0 };
        const copies = new AutomaticCopies(
            () => worker.wall,
            () => worker.mono,
        );
        const copy = copies.begin('0b5c8d0e-2f5a-4c3e-9a4b-1d2e3f405162', 11_000, 1_000);
        const r = rig(true, null, null, async () => {
            worker.mono = 999;
            worker.wall = 10_999;
            const approval = {
                ok: copy?.live(),
                expiresAt: copy?.end.expiresAt,
                remainingMillis: copy?.end.remaining(),
            };
            r.clock.mono += ms;
            r.clock.now = 10_499 + ms;
            return approval;
        });

        expect(await r.send()).toEqual({ ok, operationId: r.message.operationId });
        expect(r.copies()).toBe(ok ? 1 : 0);
    });
    it('copies a code with letters exactly as it is', async () => {
        const r = rig(true);
        const values: string[] = [];
        Object.defineProperty(r.input, 'value', {
            set: (value: string) => values.push(value),
            get: () => values.at(-1) ?? '',
        });
        await r.send(r.sender, { ...r.message, code: '00A1B2' });
        expect(values).toEqual(['00A1B2', '']);
        expect(r.copies()).toBe(1);
    });
    it('does not copy a code outside the protocol', async () => {
        const r = rig(true);
        expect(await r.send(r.sender, { ...r.message, code: 'a'.repeat(17) })).toEqual({
            ok: false,
            operationId: r.message.operationId,
        });
        expect(r.copies()).toBe(0);
    });
    it('rejects wrong source, tab senders, and malformed requests', async () => {
        const r = rig(true);
        expect(
            await r.send({ ...r.sender, url: 'chrome-extension://extension/connector.html' }),
        ).toBe(undefined);
        expect(await r.send({ ...r.sender, id: 'other' })).toBe(undefined);
        expect(await r.send({ ...r.sender, tab: { id: 1 } } as typeof r.sender)).toBe(undefined);
        expect(await r.send(r.sender, { ...r.message, extra: true })).toBe(undefined);
        expect(r.copies()).toBe(0);
    });
});
