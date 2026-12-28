import type { BrowserContext, Page } from 'playwright-core';
import { describe, expect, it, vi } from 'vitest';

import { TapReports } from './tap-reports.ts';
import type { LogEntry } from './tap.ts';

const entry = (at: number): LogEntry => ({ at, port: 1, dir: 'in', by: 'chrome', data: null });
const page = {} as Page;

function browser() {
    let binding: (source: { page: Page }, entry: LogEntry) => void = () => undefined;
    const context = {
        exposeBinding: vi.fn(async (_name: string, call: typeof binding) => void (binding = call)),
        addInitScript: vi.fn(async () => undefined),
    };
    return {
        context: context as unknown as BrowserContext,
        calls: context.exposeBinding,
        report: (at: number) => binding({ page }, entry(at)),
    };
}

describe('TapReports', () => {
    it('sets the binding once per context and passes reports to the present run', async () => {
        const taps = new TapReports();
        const { context, calls, report } = browser();
        const [first, second] = [[] as number[], [] as number[]];
        taps.receive((_, got) => first.push(got.at));
        await taps.install(context);
        report(1);
        taps.receive((_, got) => second.push(got.at));
        await taps.install(context);
        report(2);
        expect(calls).toHaveBeenCalledTimes(1);
        expect([first, second]).toEqual([[1], [2]]);
    });

    it('keeps what arrives between two runs for the next one, in order', async () => {
        const taps = new TapReports();
        const { context, report } = browser();
        await taps.install(context);
        taps.receive(null);
        report(1);
        report(2);
        const got: number[] = [];
        taps.receive((_, one) => got.push(one.at));
        report(3);
        expect(got).toEqual([1, 2, 3]);
    });

    it('sets it again for another context', async () => {
        const taps = new TapReports();
        const one = browser();
        const other = browser();
        await taps.install(one.context);
        await taps.install(other.context);
        expect(other.calls).toHaveBeenCalledTimes(1);
    });
});
