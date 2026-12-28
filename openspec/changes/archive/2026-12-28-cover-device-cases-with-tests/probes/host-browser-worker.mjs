import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { once, EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, chmod, rm } from 'node:fs/promises';
import { join } from 'node:path';
const web = process.cwd(),
    req = createRequire(join(web, 'package.json'));
const { chromium } = req('playwright-core');
const { build } = await import(join(web, 'node_modules/vite/dist/node/index.js'));
const here = import.meta.dirname,
    dist = join(web, 'dist');
const tmp = await mkdtemp('/tmp/vsim-');
await build({
    configFile: false,
    logLevel: 'error',
    root: web,
    build: {
        ssr: join(here, 'simulated-host.ts'),
        outDir: join(tmp, 'host'),
        minify: false,
        target: 'node22',
        rollupOptions: { output: { entryFileNames: 'host.mjs' } },
    },
});
const prof = join(tmp, 'p'),
    sock = join(tmp, 's');
const hosts = [];
const bus = new EventEmitter();
let setup;
const server = createServer((c) => {
    const h = { c, events: [], ended: false };
    hosts.push(h);
    let t = '';
    c.on('error', () => 0);
    c.on('close', () => {
        h.ended = true;
        bus.emit('change');
    });
    c.on('data', (d) => {
        t += d;
        for (let i; (i = t.indexOf('\n')) >= 0; t = t.slice(i + 1)) {
            const e = JSON.parse(t.slice(0, i));
            h.events.push(e);
            if (e.type === 'started') {
                h.pid = e.pid;
                c.write(JSON.stringify({ type: 'setup', setup }) + '\n');
            }
            bus.emit('change');
        }
    });
}).listen(sock);
const until = async (name, f) => {
    const end = AbortSignal.timeout(12000);
    while (!(await f()))
        await once(bus, 'change', { signal: end }).catch(() => {
            throw new Error(
                'timeout ' + name + JSON.stringify(hosts.map((h) => h.events.slice(-4))),
            );
        });
    console.log('ok', name, Math.round(performance.now()));
};
const launch = () =>
    chromium.launchPersistentContext(prof, {
        executablePath: process.env.B,
        headless: true,
        args: [
            `--disable-extensions-except=${dist}`,
            `--load-extension=${dist}`,
            '--no-sandbox',
            '--enable-unsafe-extension-debugging',
        ],
    });
let c = await launch();
console.log(c.browser()?.version());
try {
    let w = c.serviceWorkers()[0] ?? (await c.waitForEvent('serviceworker'));
    const id = new URL(w.url()).host;
    let p = await c.newPage();
    await p.goto(`chrome-extension://${id}/options.html`);
    const phones = await p.evaluate(async () => {
        const { ChromeTrustRepository } = await import(chrome.runtime.getURL('trust.js'));
        const repo = new ChromeTrustRepository(undefined, undefined, undefined, async () => true);
        await repo.identity();
        const out = [];
        for (const n of [1, 2]) {
            const k = await crypto.subtle.generateKey(
                { name: 'ECDSA', namedCurve: 'P-256' },
                true,
                ['sign', 'verify'],
            );
            const raw = new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey));
            const installationId = 'b'.padEnd(31, '0') + n;
            await repo.addPending({
                installationId,
                publicKey: [...raw].map((b) => b.toString(16).padStart(2, '0')).join(''),
                label: 'Phone ' + n,
                deviceType: 0,
                enrollmentTranscript: 'ab'.repeat(32),
            });
            await repo.confirm(installationId, 'complete', new Uint8Array([1]));
            await repo.confirm(installationId, 'phone_active', new Uint8Array([1]));
            const all = await chrome.storage.local.get('veles.trust.v1');
            all['veles.trust.v1'].peers.find(
                (x) => x.installationId === installationId,
            ).platformHint = 'winrt:' + n;
            await chrome.storage.local.set(all);
            out.push({
                installationId,
                hint: 'winrt:' + n,
                waiting: [],
                privateKey: await crypto.subtle.exportKey('jwk', k.privateKey),
                publicKey: await crypto.subtle.exportKey('jwk', k.publicKey),
            });
        }
        return out;
    });
    setup = { name: 'one', phones };
    await mkdir(join(prof, 'NativeMessagingHosts'), { recursive: true });
    const l = join(tmp, 'l.sh');
    await writeFile(
        l,
        `#!/bin/sh\nexec "${process.execPath}" "${join(tmp, 'host/host.mjs')}" "${sock}"\n`,
    );
    await chmod(l, 0o755);
    await writeFile(
        join(prof, 'NativeMessagingHosts/me.nagaev.veles.bridge.json'),
        JSON.stringify({
            name: 'me.nagaev.veles.bridge',
            description: 'x',
            path: l,
            type: 'stdio',
            allowed_origins: [`chrome-extension://${id}/`],
        }),
    );
    await p.goto(`chrome-extension://${id}/connector.html`);
    const signed = (h) => h?.events.filter((e) => e.type === 'signed-in').length === 2;
    await until('both phones sign in', () => signed(hosts[0]));
    hosts[0].c.write(
        JSON.stringify({ type: 'push', phone: 'winrt:1', n: 1, code: '482913' }) + '\n',
    );
    await p.waitForFunction(() => /482\s?913/.test(document.body.textContent));
    console.log('ok pushed code shown');

    const active = (n) =>
        p
            .waitForFunction(async () => (await chrome.tabs.getCurrent()).active, null, {
                timeout: 8000,
            })
            .then(() => console.log('ok active', n));
    const tabs = () => c.pages().filter((x) => x.url().includes('connector.html')).length;

    const bs2 = await c.browser().newBrowserCDPSession();
    /** Runs an expression in the live worker over DevTools: Playwright loses a worker that Chrome restarted. */
    const inWorker = async (expression) => {
        const { targetInfos } = await bs2.send('Target.getTargets', {
            filter: [{ type: 'service_worker', exclude: false }],
        });
        const target = targetInfos.find((t) => t.url.includes(id));
        if (!target) return undefined;
        const { sessionId } = await bs2.send('Target.attachToTarget', {
            targetId: target.targetId,
            flatten: false,
        });
        const answer = new Promise((r) => {
            const on = (e) => {
                if (e.sessionId === sessionId && JSON.parse(e.message).id === 1) {
                    bs2.off('Target.receivedMessageFromTarget', on);
                    r(JSON.parse(e.message));
                }
            };
            bs2.on('Target.receivedMessageFromTarget', on);
        });
        await bs2.send('Target.sendMessageToTarget', {
            sessionId,
            message: JSON.stringify({
                id: 1,
                method: 'Runtime.evaluate',
                params: { expression, returnByValue: true },
            }),
        });
        const got = await answer;
        await bs2.send('Target.detachFromTarget', { sessionId });
        return got.result?.result?.value ?? JSON.stringify(got).slice(0, 200);
    };
    const blank = await c.newPage();
    const press = async (n) => {
        await blank.bringToFront();
        console.log('press', await inWorker('chrome.action.onClicked.dispatch({}); "pressed"'));
        await active(n);
    };
    await press('first');
    await press('second');
    console.log('tabs', tabs());
    const cs = await c.newCDPSession(p);
    let stop;
    const stopped = new Promise((r) => (stop = r));
    cs.on(
        'ServiceWorker.workerVersionUpdated',
        ({ versions }) => versions.some((v) => v.runningStatus === 'stopped') && stop(),
    );
    await cs.send('ServiceWorker.enable');
    await cs.send('ServiceWorker.stopAllWorkers');
    await stopped;
    console.log('ok stopped', c.serviceWorkers().length);
    const dup = await c.newPage();
    await dup.goto(`chrome-extension://${id}/connector.html`);
    await dup.waitForFunction(() => /was focused/.test(document.body.textContent));
    await dup.close();
    console.log('ok duplicate focused, workers', c.serviceWorkers().length);
    await press('after stop');
    console.log('tabs', tabs());
    hosts[0].c.write(
        JSON.stringify({ type: 'push', phone: 'winrt:2', n: 1, code: '665544' }) + '\n',
    );
    await p.waitForFunction(() => /665\s?544/.test(document.body.textContent));
    console.log('ok code after worker restart');
    await c.close();
    await until('browser close ends host', () => hosts.at(-1).ended);
    c = await launch();
    p = await c.newPage();
    await p.goto(`chrome-extension://${id}/connector.html`);
    await until('after restart', () => signed(hosts.at(-1)));
} catch (e) {
    console.log('FAIL', e.message);
} finally {
    await c.close();
    server.close();
    await rm(tmp, { recursive: true, force: true });
}
