// The one binding through which the tap of every connector page reports. It can be set once per
// browser context, so it outlives a run and passes each report to the present one.

import type { BrowserContext, Page } from 'playwright-core';

import { installTap, type LogEntry } from './tap.ts';

type Receiver = (page: Page, entry: LogEntry) => void;

export class TapReports {
    private receiver: Receiver | null = null;
    private waiting: [Page, LogEntry][] = [];
    private readonly installed = new WeakSet<BrowserContext>();

    /** With null the reports are kept in order; the next receiver gets them first. */
    receive(receiver: Receiver | null): void {
        this.receiver = receiver;
        if (receiver === null) return;
        for (const [page, entry] of this.waiting.splice(0)) receiver(page, entry);
    }

    private report(page: Page, entry: LogEntry): void {
        if (this.receiver) this.receiver(page, entry);
        else this.waiting.push([page, entry]);
    }

    async install(context: BrowserContext): Promise<void> {
        if (this.installed.has(context)) return;
        this.installed.add(context);
        await context.exposeBinding('__velesTapReport', ({ page }, entry: LogEntry) =>
            this.report(page, entry),
        );
        await context.addInitScript(`
            if (location.protocol === 'chrome-extension:' && location.pathname === '/connector.html') {
                window.__velesTap = (${installTap.toString()})(
                    chrome.runtime, (entry) => void window.__velesTapReport(entry), Date.now);
            }`);
    }
}
