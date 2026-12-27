import { describe, expect, it } from 'vitest';

import { closeConnectorTabs } from './browser.ts';

const tab = (url: string, closed: string[]) => ({
    url: () => url,
    close: async () => {
        closed.push(url);
    },
});

describe('closeConnectorTabs', () => {
    it('closes the connector tabs that an earlier run left, and no other tab', async () => {
        const closed: string[] = [];
        const urls = ['chrome-extension://x/connector.html', 'about:blank'];
        await closeConnectorTabs(urls.map((url) => tab(url, closed)));
        expect(closed).toEqual([urls[0]]);
    });
});
