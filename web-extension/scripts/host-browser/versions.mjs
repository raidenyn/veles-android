// The part "Versions": the released extension against a bridge that only speaks a newer API, and
// against one that speaks it and the present one. The extension folder is the release build.
/* global chrome, document */
import assert from 'node:assert/strict';

import { BOUND, code, shows } from './stage.mjs';

const UPDATE = /Update the .* or this extension/;

/** The bridge speaks no version of this extension: it is named, and no phone connects. */
async function newerBridge(stage) {
    stage.hostVersions = '2';
    await stage.register('newer');
    const page = await stage.connector();
    await shows(page, UPDATE);
    await stage.until('the host ends', () => stage.hosts.every((host) => host.ended));
    const posted = stage.hosts.flatMap((host) => host.events).filter((e) => e.type === 'posted');
    assert.deepEqual(
        posted.map((event) => event.message),
        ['hello'],
    );
    assert.equal(
        await page.locator('#phone-list button[data-action="disconnect"]:visible').count(),
        0,
    );
    assert.equal(await page.locator('#synthetic-copy-button').count(), 0);
    console.log('ok: a bridge without a common version is named, and no phone connects');
    return page;
}

/** Which area of the released extension holds a received code, as the store texts say. */
async function keptInSessionOnly(page, value) {
    // The page shows a code before it has stored it.
    await page.waitForFunction(
        async (received) => {
            const stored = await chrome.storage.session.get('veles.history.v1');
            const entries = stored['veles.history.v1']?.entries ?? [];
            return entries.some((entry) => entry.event?.code === received);
        },
        value,
        { timeout: BOUND },
    );
    const local = await page.evaluate(async () =>
        JSON.stringify(await chrome.storage.local.get(null)),
    );
    assert.doesNotMatch(local, new RegExp(`${value}|veles\\.history`));
    console.log('ok: a received code is kept in session storage and not in local storage');
}

/** A bridge that also speaks a newer version works with the common one. */
async function commonVersion(stage, page) {
    stage.hostVersions = '1,2';
    stage.waiting = [[{ n: 1, code: '135790' }], []];
    await stage.register('both');
    const before = stage.hosts.length;
    await page.click('#reconnect-button');
    await stage.signedHost('both phones sign in with the common version', before);
    await shows(page, code('135790'));
    assert.equal(await page.evaluate(() => document.querySelector('#synthetic-copy-button')), null);
    console.log('ok: a bridge with a newer version too uses the common one');
    await keptInSessionOnly(page, '135790');
}

export async function versions(stage) {
    await stage.launchWithPhones();
    await commonVersion(stage, await newerBridge(stage));
}
