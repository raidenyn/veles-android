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
    const s = await c.newCDPSession(p);
    const bs = await c
        .browser()
        ?.newBrowserCDPSession()
        .catch((e) => e);
    try {
        const { targetInfos } = await s.send('Target.getTargets', {
            filter: [{ type: 'tab', exclude: false }],
        });
        const blank = await c.newPage();
        const session = bs.send ? bs : s;
        const tab = targetInfos.find((t) => t.url.includes(id)) ?? targetInfos[0];
        for (let i = 0; i < 3; i++)
            await session.send('Extensions.triggerAction', { id, targetId: tab.targetId });
        console.log('ok triggerAction');
        await blank.close();
    } catch (e) {
        console.log('triggerAction:', e.message.split('\n')[0]);
    }
    try {
        console.log(
            'dispatch',
            await w.evaluate(async () => {
                for (let i = 0; i < 3; i++) chrome.action.onClicked.dispatch({});
                return typeof chrome.action.onClicked.dispatch;
            }),
        );
    } catch (e) {
        console.log('dispatch:', e.message);
    }
    console.log('tabs', c.pages().filter((x) => x.url().includes('connector.html')).length);
    process.kill(hosts[0].pid, 'SIGKILL');
    await until('new host signs both in', () => signed(hosts[1]));
    setup = {
        name: 'one',
        phones: phones.map((x, i) => ({ ...x, waiting: i ? [] : [{ n: 2, code: '771204' }] })),
    };
    const before = hosts.length;
    await p.close();
    await until('host ends with page', () => hosts[1].ended);
    p = await c.newPage();
    await p.goto(`chrome-extension://${id}/connector.html`);
    await until('new page signs in', () => signed(hosts[before]));
    await p.waitForFunction(() => /771\s?204/.test(document.body.textContent));
    console.log('ok code posted while closed');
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
