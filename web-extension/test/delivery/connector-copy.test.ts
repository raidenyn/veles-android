import { describe, expect, it, vi } from 'vitest';

import type { AutomaticCopyPorts } from '../../src/connector/automatic-copy';
import { HANDLE_CONNECTION, HANDLE_CONNECTION_2 } from '../connector/fixtures';
import { answerPull, flush, type AppFixtureOptions } from '../connector/session-harness';
import {
    LIFETIME_SECONDS,
    eventBytes,
    events,
    idle,
    open,
    phoneFailureCodes,
    postedSince,
    push,
    started,
    takeAck,
} from './connector-fixture';

function setting(on: boolean) {
    const copied: string[] = [];
    const ports = {
        stored: on,
        refuse: false,
        answer: (): Promise<boolean> => Promise.resolve(true),
        load: async () => ports.stored,
        save: async (value: boolean) => {
            if (ports.refuse) throw new Error('denied');
            ports.stored = value;
        },
        limits: [] as { copyId: string; expiresAt: number }[],
        cancelled: [] as string[],
        copy: (code: string, limit: { copyId: string; expiresAt: number }) => {
            copied.push(code);
            ports.limits.push(limit);
            return ports.answer();
        },
        cancel: (copyId: string) => {
            ports.cancelled.push(copyId);
        },
    };
    return { ports: ports satisfies AutomaticCopyPorts, copied };
}

async function rig(on: boolean, options: AppFixtureOptions = {}) {
    const stored = setting(on);
    const phone = await idle({ ...options, automaticCopy: stored.ports });
    return { ...phone, ...stored };
}

const body = (peerId: string, n: number, code: string) =>
    Uint8Array.from(eventBytes(peerId, n, 'Shop', code));

describe('automatic copy in the connector', () => {
    it('copies nothing without a stored setting', async () => {
        const { fixture, side, copied } = await rig(false);

        await push(fixture, side, body(fixture.peerId, 1, '111111'));
        await takeAck(fixture, side, 2n);

        expect(copied).toEqual([]);
        expect(fixture.app.automaticCopy.state).toBe('off');
    });

    it('copies the code of the opening pull and of a refresh, and shows it once', async () => {
        const stored = setting(true);
        const fixture = await started({ automaticCopy: stored.ports });
        const side = await open(fixture);
        const answer = events(fixture.peerId, 1);
        await answerPull(fixture, side, { body: answer });
        await takeAck(fixture, side, 2n);

        const refresh = fixture.app.handleAction({
            type: 'refresh_codes',
            connectionHandle: HANDLE_CONNECTION,
        });
        await flush();
        await answerPull(fixture, side, { body: answer, sequence: 2n, clientSequence: 3n });
        await takeAck(fixture, side, 4n);
        await refresh;

        expect(stored.copied).toEqual(['424242', '424242']);
        expect(fixture.view.last.codeCards).toHaveLength(1);
    });

    it('copies a pushed code once and acknowledges it', async () => {
        const { fixture, side, copied } = await rig(true);
        const before = fixture.currentPort().posted.length;

        await push(fixture, side, body(fixture.peerId, 1, '00A1B2'));
        await takeAck(fixture, side, 2n);

        expect(copied).toEqual(['00A1B2']);
        expect(postedSince(fixture, before)).toEqual(['send']);
        expect(fixture.app.automaticCopy.result).toMatchObject({
            peerId: fixture.peerId,
            outcome: 'copied',
        });
    });

    it('acknowledges although the copy never ends', async () => {
        const { fixture, side, ports } = await rig(true);
        ports.answer = () => new Promise<boolean>(() => undefined);

        await push(fixture, side, body(fixture.peerId, 1, '111111'));
        await takeAck(fixture, side, 2n);
    });

    it('copies the codes of two phones in order, and a failure ends nothing', async () => {
        const { fixture, side: a, ports, copied } = await rig(true, { extraPhones: 1 });
        const other = fixture.extra[0].peerId;
        const b = await open(fixture, { second: true });
        await answerPull(fixture, b, { connectionHandle: HANDLE_CONNECTION_2 });

        await push(fixture, a, body(fixture.peerId, 1, '111111'));
        await takeAck(fixture, a, 2n);
        ports.answer = () => Promise.resolve(false);
        const before = fixture.currentPort().posted.length;
        await push(fixture, b, body(other, 2, '222222'), HANDLE_CONNECTION_2);
        await takeAck(fixture, b, 2n);

        expect(copied).toEqual(['111111', '222222']);
        expect(fixture.app.automaticCopy.result).toMatchObject({
            peerId: other,
            outcome: 'failed',
        });
        expect(fixture.view.last.codeCards).toHaveLength(2);
        expect(fixture.view.last.connections).toHaveLength(2);
        expect(postedSince(fixture, before)).toEqual(['send']);
        expect(phoneFailureCodes(fixture)).toEqual([]);
        expect(fixture.view.last.error).toBeNull();
    });

    it('copies the next code after a failure', async () => {
        const { fixture, side, ports, copied } = await rig(true);
        ports.answer = () => Promise.resolve(false);
        await push(fixture, side, body(fixture.peerId, 1, '111111'));
        await takeAck(fixture, side, 2n);
        ports.answer = () => Promise.resolve(true);

        await push(fixture, side, body(fixture.peerId, 2, '222222'), HANDLE_CONNECTION, 3n);
        await takeAck(fixture, side, 3n);

        expect(copied).toEqual(['111111', '222222']);
        expect(fixture.app.automaticCopy.result).toMatchObject({ outcome: 'copied' });
    });

    it.each([true, false])('after a manual copy that works (%s)', async (works) => {
        const copyText = vi.fn(async () => {
            if (!works) throw new Error('denied');
        });
        const { fixture, side, ports } = await rig(true, { copyText });
        ports.answer = () => Promise.resolve(false);
        await push(fixture, side, body(fixture.peerId, 1, '111111'));
        await takeAck(fixture, side, 2n);

        const key = fixture.view.last.codeCards[0].key;
        await fixture.app.handleAction({ type: 'copy_code', key });

        expect(fixture.app.automaticCopy.result?.outcome ?? null).toBe(works ? null : 'failed');
    });

    it('turns on and off by the action, and off copies nothing', async () => {
        const { fixture, side, ports, copied } = await rig(false);

        await fixture.app.handleAction({ type: 'set_automatic_copy', on: true });
        expect(ports.stored).toBe(true);
        expect(fixture.app.automaticCopy.state).toBe('on');
        await fixture.app.handleAction({ type: 'set_automatic_copy', on: false });
        expect(ports.stored).toBe(false);
        await push(fixture, side, body(fixture.peerId, 1, '111111'));
        await takeAck(fixture, side, 2n);

        expect(copied).toEqual([]);
    });

    it.each([
        [true, 'Automatic copy stays off: the setting could not be saved. Try again.'],
        [
            false,
            'Automatic copy is off on this page, but the setting could not be saved. It may be on again after a reload.',
        ],
    ])('says when the choice %s could not be saved', async (on, text) => {
        const { fixture, ports } = await rig(!on);
        ports.refuse = true;

        await fixture.app.handleAction({ type: 'set_automatic_copy', on });
        await flush();

        expect(fixture.view.last.notice).toBe(text);
        expect(fixture.app.automaticCopy.state).toBe('off');
    });

    it('drops the failed-save notice when the user chooses again', async () => {
        const { fixture, ports } = await rig(false);
        ports.refuse = true;
        await fixture.app.handleAction({ type: 'set_automatic_copy', on: true });
        await flush();
        ports.refuse = false;

        await fixture.app.handleAction({ type: 'set_automatic_copy', on: true });

        expect(fixture.app.automaticCopy.state).toBe('on');
        expect(fixture.view.last.notice).toBeNull();
    });

    it('cancels the waiting copy of a phone whose codes are dropped', async () => {
        const { fixture, side, ports } = await rig(true);
        ports.answer = () => new Promise<boolean>(() => undefined);
        await push(fixture, side, body(fixture.peerId, 1, '111111'));
        await takeAck(fixture, side, 2n);

        await fixture.app.revokePeer(fixture.peerId);
        await flush();

        expect(ports.cancelled).toEqual([ports.limits[0].copyId]);
    });

    async function waitingCopy() {
        const context = await rig(true);
        context.ports.answer = () => new Promise<boolean>(() => undefined);
        await push(context.fixture, context.side, body(context.fixture.peerId, 1, '111111'));
        await takeAck(context.fixture, context.side, 2n);
        const [{ copyId }] = context.ports.limits;
        return { ...context, copyId };
    }

    it('cancels the waiting copy of a code that expired', async () => {
        const { fixture, ports, copyId } = await waitingCopy();

        fixture.clock.advance(LIFETIME_SECONDS * 1_000);
        fixture.app.purgeHistory();
        await flush();

        expect(ports.cancelled).toEqual([copyId]);
    });

    it('cancels the waiting copy at a reset', async () => {
        const { fixture, ports, copyId } = await waitingCopy();

        await fixture.app.resetTrust();
        await flush();

        expect(ports.cancelled).toEqual([copyId]);
    });

    it('cancels the waiting copy that newer events push out', async () => {
        const { fixture, side, ports, copyId } = await waitingCopy();

        for (let n = 2; n <= 6; n++) {
            await push(
                fixture,
                side,
                body(fixture.peerId, n, `${n}${n}${n}${n}${n}${n}`),
                HANDLE_CONNECTION,
                BigInt(n + 1),
            );
            await takeAck(fixture, side, BigInt(n + 1));
        }

        expect(ports.cancelled).toEqual([copyId]);
    });

    it('keeps the code out of every part of the page but its card', async () => {
        const { fixture, side } = await rig(true);

        await push(fixture, side, body(fixture.peerId, 1, '73A915'));
        await takeAck(fixture, side, 2n);

        const rest = { ...fixture.view.last, codeCards: [] };
        expect(JSON.stringify(rest)).not.toContain('73A915');
    });
});
