// The part "Toolbar, worker, copy, store".
/* global chrome, document, navigator */
import assert from 'node:assert/strict';

import { BOUND, code, shows } from './stage.mjs';

/** Whether an answer of the DevTools protocol is the one to `id` of this session. */
const isAnswer = (event, sessionId) =>
    event.sessionId === sessionId && JSON.parse(event.message).id === 1;

/**
 * Runs an expression in the live worker over DevTools. Playwright's own handle of a worker that
 * Chrome stopped and started again fails for good.
 */
async function inWorker(devtools, extensionId, expression) {
    const { targetInfos } = await devtools.send('Target.getTargets', {
        filter: [{ type: 'service_worker', exclude: false }],
    });
    const target = targetInfos.find((info) => info.url.includes(extensionId));
    assert.ok(target, 'the worker runs');
    const { sessionId } = await devtools.send('Target.attachToTarget', {
        targetId: target.targetId,
        flatten: false,
    });
    const answer = new Promise((done) => {
        const listen = (event) => {
            if (!isAnswer(event, sessionId)) return;
            devtools.off('Target.receivedMessageFromTarget', listen);
            done(JSON.parse(event.message));
        };
        devtools.on('Target.receivedMessageFromTarget', listen);
    });
    await devtools.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true },
        }),
    });
    const got = await answer;
    await devtools.send('Target.detachFromTarget', { sessionId });
    return got.result?.result?.value;
}

/** Puts another tab in front, presses the toolbar button and waits for the connector's tab. */
async function press(toolbar) {
    const { devtools, stage, blank, page, context } = toolbar;
    await blank.bringToFront();
    const pressed = 'chrome.action.onClicked.dispatch({}); "pressed"';
    assert.equal(await inWorker(devtools, stage.id, pressed), 'pressed');
    await page.waitForFunction(async () => (await chrome.tabs.getCurrent()).active, null, {
        timeout: BOUND,
    });
    const connectors = context.pages().filter((open) => open.url().includes('connector.html'));
    assert.equal(connectors.length, 1, 'the toolbar button leaves one connector page');
}

async function stopWorkers(context, page) {
    const session = await context.newCDPSession(page);
    let stopped = () => undefined;
    const seen = new Promise((done) => (stopped = done));
    session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
        if (versions.some((version) => version.runningStatus === 'stopped')) stopped();
    });
    await session.send('ServiceWorker.enable');
    await session.send('ServiceWorker.stopAllWorkers');
    await seen;
    await session.detach();
}

async function checkToolbar(toolbar, host) {
    const { stage, page, context } = toolbar;
    await press(toolbar);
    await press(toolbar);
    console.log('ok: the toolbar button shows the one connector page, also the second time');

    await stopWorkers(context, page);
    const second = await stage.connector();
    await shows(second, /was focused/);
    await second.close();
    await press(toolbar);
    stage.push(host, 2, 1, '665544');
    await shows(page, code('665544'));
    console.log('ok: after a stopped worker there is still one page, and it takes a code');
}

const text = (page, selector) => page.locator(selector).textContent();
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

const waitFor = (page, selector, pattern) =>
    page.waitForFunction(
        ([query, source]) => new RegExp(source).test(document.querySelector(query).textContent),
        [selector, pattern.source],
        { timeout: BOUND },
    );

async function checkCopy(toolbar, host) {
    const { stage, page, context } = toolbar;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.bringToFront();
    await page.click('#copy-button');
    await waitFor(page, '#copy-state', /Automatic copy is on\./);
    stage.push(host, 1, 2, '012345');
    await waitFor(page, '#copy-result', /\S/);
    assert.equal(await clipboard(page), '012345', await text(page, '#copy-result'));
    console.log('ok: automatic copy puts a pushed code on the clipboard');

    await page.evaluate(async () => {
        await navigator.clipboard.writeText('unchanged');
        navigator.clipboard.writeText = () => Promise.reject(new Error('refused'));
    });
    await page.locator('#code-list button').first().click();
    await waitFor(page, '#code-list', /Could not copy\./);
    assert.equal(await clipboard(page), 'unchanged');
    console.log('ok: a refused copy says so and leaves the clipboard alone');
}

/** Which area of the real extension holds a received code, as the store texts say. */
async function checkStorageArea({ page }) {
    const [session, local] = await page.evaluate(async () => [
        JSON.stringify((await chrome.storage.session.get('veles.history.v1'))['veles.history.v1']),
        JSON.stringify(await chrome.storage.local.get(null)),
    ]);
    assert.match(session, /"665544"/);
    assert.doesNotMatch(local, /665544|veles\.history/);
    console.log('ok: a received code is kept in session storage and not in local storage');
}

/** That no phone is connected then is checked with an injected clock, by a unit test. */
async function checkDamagedStore(stage) {
    const context = await stage.launch();
    const options = await context.newPage();
    await options.goto(`chrome-extension://${stage.id}/options.html`);
    await options.evaluate(() => chrome.storage.local.set({ 'veles.trust.v1': { damaged: true } }));
    const page = await stage.connector();
    await waitFor(page, '#reset-text', /cannot be read/);
    console.log('ok: a damaged store is named');
}

export async function toolbar(stage) {
    const context = await stage.launchWithPhones();
    await stage.register('one');
    const page = await stage.connector();
    const host = await stage.signedHost('both phones sign in', 0);
    const blank = await context.newPage();
    const devtools = await context.browser().newBrowserCDPSession();
    const parts = { devtools, stage, blank, page, context };
    await checkToolbar(parts, host);
    await checkStorageArea(parts);
    await checkCopy(parts, host);
    await context.close();
    await checkDamagedStore(stage);
}
