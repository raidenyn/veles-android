import { afterEach, describe, expect, it, vi } from 'vitest';

import { installSyntheticCopy } from '../../src/debug/synthetic-copy';
import { fakeDocument, type FakeDocument } from '../connector/fake-dom';

afterEach(() => vi.unstubAllGlobals());

function setup(answer: unknown = { ok: true }) {
    const document: FakeDocument = fakeDocument();
    const sent: unknown[] = [];
    vi.stubGlobal('chrome', {
        runtime: {
            sendMessage: async (message: unknown) => {
                sent.push(message);
                return answer;
            },
        },
    });
    let record = (): void => undefined;
    let stopped = false;
    const stop = installSyntheticCopy({
        document: document as unknown as Document,
        token: 'token',
        onRecord: (listener) => {
            record = listener;
            return () => {
                stopped = true;
            };
        },
        ended: () => false,
    });
    const find = (id: string) => {
        const found = document
            .getElementById('diagnostics')
            .all()
            .find((element) => element.id === id);
        if (found === undefined) throw new Error(`no ${id}`);
        return found;
    };
    return { sent, find, stop, record: () => record(), stopped: () => stopped };
}

describe('clipboard test of the diagnostics', () => {
    it('creates its controls in the diagnostics section and copies the fixed code', async () => {
        const r = setup();

        r.find('synthetic-copy-button').click();

        await vi.waitFor(() =>
            expect(r.find('synthetic-copy-status').textContent).toBe('Synthetic code copied.'),
        );
        expect(r.sent).toEqual([{ type: 'veles.clipboard.copy', token: 'token', code: '012345' }]);
    });

    it('says when the copy did not work', async () => {
        const r = setup({ ok: false });

        r.find('synthetic-copy-button').click();

        await vi.waitFor(() =>
            expect(r.find('synthetic-copy-status').textContent).toContain('Copy failed'),
        );
    });

    it('copies once on the first record after arming, and stops listening', () => {
        const r = setup();

        r.record();
        expect(r.sent).toEqual([]);
        r.find('synthetic-copy-arm').click();
        r.record();
        r.record();
        expect(r.sent).toHaveLength(1);
        r.stop();
        expect(r.stopped()).toBe(true);
    });
});
