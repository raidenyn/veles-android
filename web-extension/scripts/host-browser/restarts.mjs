// The part "Page and browser": the host ends with its page and with its browser, and the next
// page shows what was posted meanwhile.
/* global document */
import assert from 'node:assert/strict';

import { code, shows, signedIn } from './stage.mjs';

/** Opens the connector and waits for a later host and for this code on the page. */
async function reopen(stage, value) {
    const before = stage.hosts.length;
    const page = await stage.connector();
    await stage.signedHost(`both phones sign in for ${value}`, before);
    await shows(page, code(value));
    return page;
}

const ended = (stage) =>
    stage.until('the host ends', () => stage.hosts.filter(signedIn).every((host) => host.ended));

export async function restarts(stage) {
    let context = await stage.launchWithPhones();
    await stage.register('one');
    let page = await stage.connector();
    await stage.signedHost('both phones sign in', 0);

    stage.waiting = [[{ n: 1, code: '482913' }], []];
    await page.close();
    await ended(stage);
    console.log('ok: the host ends with its page');

    page = await reopen(stage, '482913');
    console.log('ok: a new page connects both phones and shows a code posted meanwhile');

    stage.waiting = [[{ n: 2, code: '771204' }], []];
    await context.close();
    await ended(stage);
    console.log('ok: the host ends with the browser');

    context = await stage.launch();
    page = await reopen(stage, '771204');
    console.log('ok: a new browser connects both phones and shows a code posted meanwhile');

    stage.waiting = [
        [
            { n: 3, code: '900900', lifetime: 0 },
            { n: 4, code: '112233' },
        ],
        [],
    ];
    await context.close();
    await ended(stage);
    await stage.launch();
    page = await reopen(stage, '112233');
    const text = await page.evaluate(() => document.body.textContent);
    assert.doesNotMatch(text, code('900900'));
    console.log('ok: a code that expired while the browser was closed is not shown');
}
