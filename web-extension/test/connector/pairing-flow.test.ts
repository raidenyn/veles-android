import { describe, expect, it } from 'vitest';

import { PairingFlow } from '../../src/connector/pairing-flow';

function atCode(): PairingFlow {
    const flow = new PairingFlow();
    flow.start();
    flow.choose('b1', 'Pixel');
    return flow;
}

function running(): PairingFlow {
    const flow = atCode();
    flow.accept('000042');
    return flow;
}

describe('pairing flow', () => {
    it('goes from closed to choose, code, running and paired', () => {
        const flow = new PairingFlow();
        expect(flow.view).toEqual({ step: 'closed' });
        expect(flow.open).toBe(false);

        flow.start();
        expect(flow.view).toEqual({ step: 'choose' });
        expect(flow.open).toBe(true);
        expect(flow.deviceHandle).toBeNull();

        flow.choose('b1', 'Pixel');
        expect(flow.view).toEqual({ step: 'code', device: 'Pixel', invalid: false });
        expect(flow.deviceHandle).toBe('b1');

        expect(flow.accept('000042')).toBe(true);
        expect(flow.view).toEqual({ step: 'running', device: 'Pixel' });
        expect(flow.deviceHandle).toBe('b1');

        flow.paired('Pixel 8', 'ABCD 1234');
        expect(flow.view).toEqual({ step: 'paired', label: 'Pixel 8', fingerprint: 'ABCD 1234' });
        expect(flow.open).toBe(true);
    });

    it.each(['12345', '1234567', '12345a', '１２３４５６', '', ' 123456', '123456\n'])(
        'refuses %j as a code',
        (text) => {
            const flow = atCode();
            expect(flow.accept(text)).toBe(false);
            expect(flow.view).toEqual({ step: 'code', device: 'Pixel', invalid: true });
        },
    );

    it('keeps no typed code', () => {
        expect(JSON.stringify(running())).not.toContain('000042');
    });

    it('takes a code only in the code step', () => {
        const flow = new PairingFlow();
        expect(flow.accept('000042')).toBe(false);
        expect(flow.view).toEqual({ step: 'closed' });
        flow.start();
        expect(flow.accept('000042')).toBe(false);
        expect(flow.view).toEqual({ step: 'choose' });
        expect(running().accept('000042')).toBe(false);
    });

    it('takes a device only before the exchange, and another one replaces the first', () => {
        const closed = new PairingFlow();
        closed.choose('b1', 'Pixel');
        expect(closed.view).toEqual({ step: 'closed' });

        const flow = atCode();
        flow.accept('1');
        flow.choose('b2', 'Other');
        expect(flow.view).toEqual({ step: 'code', device: 'Other', invalid: false });
        expect(flow.deviceHandle).toBe('b2');

        const busy = running();
        busy.choose('b2', 'Other');
        expect(busy.view).toEqual({ step: 'running', device: 'Pixel' });
        expect(busy.deviceHandle).toBe('b1');
    });

    it('reports a result only while the exchange runs', () => {
        for (const flow of [new PairingFlow(), atCode()]) {
            const before = flow.view;
            flow.paired('Pixel', 'ABCD');
            flow.fail();
            expect(flow.view).toEqual(before);
        }
        const failed = running();
        failed.fail();
        expect(failed.view).toEqual({ step: 'failed' });
        expect(failed.open).toBe(true);
        failed.paired('Pixel', 'ABCD');
        expect(failed.view).toEqual({ step: 'failed' });
    });

    it('starts again from a result and not over a running exchange', () => {
        const failed = running();
        failed.fail();
        failed.start();
        expect(failed.view).toEqual({ step: 'choose' });
        expect(failed.deviceHandle).toBeNull();

        const busy = running();
        busy.start();
        expect(busy.view).toEqual({ step: 'running', device: 'Pixel' });
    });

    it('closes from every step', () => {
        for (const flow of [atCode(), running()]) {
            flow.close();
            expect(flow.view).toEqual({ step: 'closed' });
            expect(flow.deviceHandle).toBeNull();
        }
    });
});
