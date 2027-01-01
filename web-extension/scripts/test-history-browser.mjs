// Codes, badge and layout of the connector page in a real Chromium, with no Native Bridge
// registered. It waits on Chrome's own timers, which is why it is not a unit test.
/* global chrome, document, window, navigator, crypto, getComputedStyle, localStorage */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '..');
const temporary = await mkdtemp(join(tmpdir(), 'veles-history-'));
const extension = join(temporary, 'extension');
const profile = join(temporary, 'profile');
const PHONE_A = 'b0000000000000000000000000000001';
const PHONE_B = 'b0000000000000000000000000000002';
const HISTORY_KEY = 'veles.history.v1';
const LINUX_GUIDANCE = 'The Veles Native Bridge is available for Windows and macOS only.';
let context;
const server = createServer((_req, res) =>
    res.end('<html><title>Unrelated page</title><body>Fixture</body></html>'),
);

async function until(what, check, limitMs = 15_000) {
    const end = Date.now() + limitMs;
    for (;;) {
        if (await check()) return;
        if (Date.now() > end) throw new Error(`timed out: ${what}`);
        await delay(100);
    }
}

async function prepareExtension() {
    await cp(join(root, 'dist'), extension, { recursive: true });
    const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
    // The product has no content script. Only this test copy adds one of its own, for the local
    // HTTP fixture, to show what a script in a page may read.
    manifest.content_scripts = [
        { matches: ['http://127.0.0.1/*'], js: ['isolation.js'], run_at: 'document_idle' },
    ];
    await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
    await writeFile(
        join(extension, 'isolation.js'),
        `
        (async () => {
            let outcome = 'allowed';
            try { await chrome.storage.session.get(null); } catch { outcome = 'refused'; }
            document.documentElement.dataset.session = outcome;
        })();
    `,
    );
}

/** Seeds the active phones through the extension's own repository. */
async function seedPhones(page) {
    await page.evaluate(
        async (phones) => {
            const { ChromeTrustRepository } = await import(chrome.runtime.getURL('trust.js'));
            const repo = new ChromeTrustRepository(
                undefined,
                undefined,
                undefined,
                async () => true,
            );
            await repo.identity();
            for (const [installationId, label] of phones) {
                const keys = await crypto.subtle.generateKey(
                    { name: 'ECDSA', namedCurve: 'P-256' },
                    true,
                    ['sign', 'verify'],
                );
                const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
                const publicKey = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('');
                await repo.addPending({
                    installationId,
                    publicKey,
                    label,
                    deviceType: 0,
                    enrollmentTranscript: 'ab'.repeat(32),
                });
                await repo.confirm(installationId, 'complete', new Uint8Array([1]));
                await repo.confirm(installationId, 'phone_active', new Uint8Array([1]));
            }
        },
        [
            [PHONE_A, 'Phone A'],
            [PHONE_B, 'Phone B'],
        ],
    );
}

function storedCode(index, code, seconds, phone = PHONE_A) {
    return {
        wallExpiry: Date.now() + seconds * 1_000,
        event: {
            phoneInstallationId: phone,
            eventId: index.toString(16).padStart(32, '0'),
            remainingLifetime: seconds,
            code,
            merchant: `Merchant ${index}`,
            amountScale: 2,
            currency: 'THB',
            receiptEpochSeconds: String(Math.floor(Date.now() / 1_000)),
            amountMagnitude: '12345',
        },
    };
}

/** Writes the stored codes the way a connector page does, while none is open. */
async function seedCodes(page, entries) {
    await page.evaluate(
        async ({ key, snapshot }) => chrome.storage.session.set({ [key]: snapshot }),
        { key: HISTORY_KEY, snapshot: { version: 1, highestWall: Date.now(), entries } },
    );
}

async function main() {
    await prepareExtension();
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const unrelatedUrl = `http://127.0.0.1:${server.address().port}/`;
    context = await chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        executablePath: process.env.VELES_TEST_CHROMIUM,
        headless: true,
        args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const origin = `chrome-extension://${new URL(worker.url()).host}`;
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const badge = () => worker.evaluate(() => chrome.action.getBadgeText({}));
    const title = () => worker.evaluate(() => chrome.action.getTitle({}));
    const stored = () =>
        worker.evaluate(
            async (key) => JSON.stringify((await chrome.storage.session.get(key))[key] ?? null),
            HISTORY_KEY,
        );

    // An extension page that is not the connector does the seeding.
    const seeder = await context.newPage();
    await seeder.goto(`${origin}/options.html`);
    await seedPhones(seeder);
    await seedCodes(seeder, [storedCode(1, '012345', 600), storedCode(2, '778899', 500, PHONE_B)]);

    const openConnector = async () => {
        const page = await context.newPage();
        await page.goto(`${origin}/connector.html`);
        return page;
    };
    const cards = (page) => page.locator('#code-list li');
    const card = (page, code) => cards(page).filter({ hasText: code });

    let page = await openConnector();
    await until('both cards', async () => (await cards(page).count()) === 2);
    await until('the guidance', async () =>
        (await page.locator('#guidance-text').textContent()).includes(LINUX_GUIDANCE),
    );
    assert.equal(await page.locator('#bridge-link').isVisible(), false);
    await until('a badge of 2', async () => (await badge()) === '2');
    assert.doesNotMatch(await title(), /012345|778899/);
    console.log('ok: cards, guidance and badge');

    await card(page, '012345').getByRole('button').click();
    await until('Copied', async () =>
        (await card(page, '012345').textContent()).includes('Copied'),
    );
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '012345');
    console.log('ok: copy keeps the leading zero');

    await page.reload();
    await until('both cards after a reload', async () => (await cards(page).count()) === 2);
    await until('a badge of 2 after a reload', async () => (await badge()) === '2');
    console.log('ok: reload');

    const unrelated = await context.newPage();
    await unrelated.goto(unrelatedUrl);
    await unrelated.waitForFunction(() => document.documentElement.dataset.session);
    assert.equal(
        await unrelated.evaluate(() => document.documentElement.dataset.session),
        'refused',
    );
    await unrelated.close();
    assert.equal(await badge(), '2');
    console.log('ok: content script is refused, an unrelated tab leaves the badge');

    const elsewhere = await worker.evaluate(async () =>
        JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.sync.get(null)]),
    );
    assert.doesNotMatch(elsewhere, /012345|778899|Merchant/);
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    console.log('ok: no code outside session storage');

    await page.close();
    await until('an empty badge', async () => (await badge()) === '');
    await seedCodes(seeder, [storedCode(3, '445566', 5), storedCode(4, '112233', 600)]);
    page = await openConnector();
    await until('a badge with the short code', async () => (await badge()) === '2');
    await page.close();
    await until('an empty badge at once', async () => (await badge()) === '', 3_000);
    // 35 s for the alarm and 5 s for this test.
    await until(
        'the alarm removes the code',
        async () => !(await stored()).includes('445566'),
        40_000,
    );
    assert.match(await stored(), /112233/);
    console.log('ok: the alarm removes an expired code with no page open');

    await seedCodes(seeder, [
        storedCode(5, '012345', 600),
        storedCode(6, '223344', 590),
        storedCode(7, '334455', 580, PHONE_B),
        storedCode(8, '556677', 570, PHONE_B),
        storedCode(9, '667788', 560),
    ]);
    page = await openConnector();
    await page.setViewportSize({ width: 320, height: 720 });
    await until('five cards', async () => (await cards(page).count()) === 5);
    await checkAutomaticCopy(worker, page);
    await removeDevelopmentPanels(page);
    await checkLayout(page);
    await checkForcedColors(page);
    await checkKeyboard(page);
}

/** The page's own lifecycle token, as the worker stored it. */
async function pageToken(worker, page) {
    const tabId = await page.evaluate(async () => (await chrome.tabs.getCurrent()).id);
    return worker.evaluate(async (id) => {
        const key = `veles.lifecycle.${id}`;
        return (await chrome.storage.session.get(key))[key].token;
    }, tabId);
}

const sendAutoCopy = (page, token, code) =>
    page.evaluate(
        (value) =>
            chrome.runtime.sendMessage({
                type: 'veles.clipboard.auto-copy',
                ...value,
                copyId: crypto.randomUUID(),
                // Ahead of its end, so that a refusal comes from the setting or the token.
                expiresAt: Date.now() + 60_000,
                remainingMillis: 60_000,
            }),
        { token, code },
    );

const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

/** The setting and the real worker path: off refuses, on copies from a background tab. */
async function checkAutomaticCopy(worker, page) {
    const state = () => page.locator('#copy-state').textContent();
    const token = await pageToken(worker, page);
    await until('off at first', async () => (await state()) === 'Automatic copy is off.');
    await page.evaluate(() => navigator.clipboard.writeText('unchanged'));
    assert.deepEqual(await sendAutoCopy(page, token, '00A1B2'), { ok: false });
    assert.equal(await clipboard(page), 'unchanged');
    console.log('ok: off by default, and the worker refuses');

    await page.click('#copy-button');
    await until('on', async () => (await state()) === 'Automatic copy is on.');
    await page.reload();
    await until('on after a reload', async () => (await state()) === 'Automatic copy is on.');
    const second = await page.context().newPage();
    await second.goto(page.url());
    await until('a second tab hides the section', () => second.locator('#copy-section').isHidden());
    await second.close();
    const front = await page.context().newPage();
    await front.goto('about:blank');
    await front.bringToFront();
    const fresh = await pageToken(worker, page);
    assert.deepEqual(await sendAutoCopy(page, fresh, '00A1B2'), { ok: true });
    await page.bringToFront();
    assert.equal(await clipboard(page), '00A1B2');
    const helpers = await page.evaluate(
        async () =>
            (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length,
    );
    assert.equal(helpers, 0);
    const local = await worker.evaluate(async () =>
        JSON.stringify(await chrome.storage.local.get(null)),
    );
    assert.match(local, /"veles.settings.v1":\{"automaticCopy":true,"version":1\}/);
    assert.doesNotMatch(local, /00A1B2/);
    console.log('ok: on, the worker copies from a background tab and keeps no code');

    await page.click('#copy-button');
    await until('off again', async () => (await state()) === 'Automatic copy is off.');
    await page.evaluate(() => navigator.clipboard.writeText('unchanged'));
    assert.deepEqual(await sendAutoCopy(page, fresh, '00A1B2'), { ok: false });
    assert.equal(await clipboard(page), 'unchanged');
    await front.close();
    console.log('ok: turned off again');
}

/** The development build appends its panels after `main`; no production file has them. */
async function removeDevelopmentPanels(page) {
    await page.evaluate(() => {
        for (const panel of document.querySelectorAll('body > :not(main, script)')) panel.remove();
    });
}

async function checkLayout(page) {
    const layout = await page.evaluate(() => {
        const controls = [...document.querySelectorAll('button, input, summary, a')].filter(
            (element) => element.checkVisibility(),
        );
        return {
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            small: controls
                .map((element) => ({ element, box: element.getBoundingClientRect() }))
                .filter(({ box }) => box.width < 44 || box.height < 44)
                .map(
                    ({ element, box }) =>
                        `${element.id || element.textContent} ${box.width}x${box.height}`,
                ),
            count: controls.length,
        };
    });
    assert.ok(layout.overflow <= 0, `the page scrolls sideways by ${layout.overflow} px`);
    assert.ok(layout.count >= 8, `only ${layout.count} controls are visible`);
    assert.deepEqual(layout.small, []);
    console.log('ok: 320 px wide, every control at least 44 by 44');
}

async function checkForcedColors(page) {
    await page.emulateMedia({ forcedColors: 'active' });
    const unbordered = await page.evaluate(() =>
        [...document.querySelectorAll('button, #code-list li, #phone-list li')]
            .filter((element) => element.checkVisibility())
            .filter((element) => {
                const style = getComputedStyle(element);
                return style.borderTopStyle === 'none' || parseFloat(style.borderTopWidth) === 0;
            })
            .map((element) => element.id || element.textContent),
    );
    assert.deepEqual(unbordered, []);
    await page.keyboard.press('Tab');
    const outline = await page.evaluate(
        () => getComputedStyle(document.activeElement).outlineStyle,
    );
    assert.notEqual(outline, 'none');
    await page.emulateMedia({ forcedColors: 'none' });
    console.log('ok: forced colours keep borders and a focus outline');
}

async function checkKeyboard(page) {
    await page.reload();
    await until(
        'five cards again',
        async () => (await page.locator('#code-list li').count()) === 5,
    );
    await removeDevelopmentPanels(page);
    // Number the enabled controls in page order, then walk them with Tab only.
    const expected = await page.evaluate(() =>
        [...document.querySelectorAll('button, input, summary, a[href]')]
            .filter((element) => element.checkVisibility() && !element.disabled)
            .map((element, at) => {
                element.dataset.order = String(at);
                return String(at);
            }),
    );
    const reached = [];
    while (reached.length < expected.length) {
        await page.keyboard.press('Tab');
        reached.push(await page.evaluate(() => document.activeElement.dataset.order));
    }
    assert.deepEqual(reached, expected);
    console.log(`ok: Tab reaches ${expected.length} controls in page order`);

    const remove = page
        .locator('#phone-list li')
        .first()
        .getByRole('button', { name: /^Remove/ });
    await remove.focus();
    await page.keyboard.press('Enter');
    await until('the remove dialog', () => page.locator('#remove-dialog').isVisible());
    await page.keyboard.press('Escape');
    await until(
        'the dialog closes',
        async () => !(await page.locator('#remove-dialog').isVisible()),
    );
    assert.equal(await remove.evaluate((element) => element === document.activeElement), true);
    assert.equal(await page.locator('#phone-list li').count(), 2);
    assert.equal(await page.evaluate(() => window.location.pathname), '/connector.html');
    console.log('ok: the keyboard opens the remove dialog and Escape leaves it');
}

try {
    await main();
    console.log('Browser proof of codes, badge and layout passed.');
} finally {
    await context?.close();
    server.close();
    await rm(temporary, { recursive: true, force: true });
}
