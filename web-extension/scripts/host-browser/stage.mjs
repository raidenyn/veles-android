// What every part of the browser check with a simulated host needs: a profile with a registered
// host, the socket on which the hosts report, and waits that have a bound and a name.
/* global chrome, document, crypto, AbortSignal */
import { EventEmitter, once } from 'node:events';
import { chmod, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { build } from 'vite';

const root = resolve(import.meta.dirname, '../..');
const HOST = 'me.nagaev.veles.bridge';
/** How long one wait may take. */
export const BOUND = 30_000;

/**
 * A release has no `trust.js`, which the check stores its phones with: it takes the one of
 * `dist/`, with the chunks it imports, into its own copy.
 */
async function addSeedModule(extension) {
    await cp(join(root, 'dist/trust.js'), join(extension, 'trust.js'));
    const chunks = join(extension, 'chunks');
    await cp(join(root, 'dist/chunks'), chunks, { recursive: true, force: false });
}

/** Builds the host once, and copies a built extension (`dist` by default), for all parts. */
export async function prepare(folder, extensionSource = 'dist') {
    await build({
        configFile: false,
        logLevel: 'error',
        root,
        build: {
            ssr: join(root, 'test/host-browser/simulated-host.ts'),
            outDir: join(folder, 'host'),
            minify: false,
            target: 'node22',
            rollupOptions: { output: { entryFileNames: 'host.mjs' } },
        },
    });
    const extension = join(folder, 'extension');
    await cp(resolve(root, extensionSource), extension, { recursive: true });
    if (extensionSource !== 'dist') await addSeedModule(extension);
    return { host: join(folder, 'host/host.mjs'), extension };
}

/** One of the two phones that the page remembers, with the keys that the host plays it with. */
async function seed(page) {
    return page.evaluate(async () => {
        const { ChromeTrustRepository } = await import(chrome.runtime.getURL('trust.js'));
        const repository = new ChromeTrustRepository(
            undefined,
            undefined,
            undefined,
            async () => true,
        );
        await repository.identity();
        const curve = { name: 'ECDSA', namedCurve: 'P-256' };
        const phones = [];
        for (const n of [1, 2]) {
            const pair = await crypto.subtle.generateKey(curve, true, ['sign', 'verify']);
            const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
            const installationId = 'b'.padEnd(31, '0') + n;
            await repository.addPending({
                installationId,
                publicKey: [...raw].map((b) => b.toString(16).padStart(2, '0')).join(''),
                label: `Phone ${n}`,
                deviceType: 0,
                enrollmentTranscript: 'ab'.repeat(32),
            });
            await repository.confirm(installationId, 'complete', new Uint8Array([1]));
            await repository.confirm(installationId, 'phone_active', new Uint8Array([1]));
            const hint = `winrt:${n}`;
            const stored = await chrome.storage.local.get('veles.trust.v1');
            const peers = stored['veles.trust.v1'].peers;
            peers.find((peer) => peer.installationId === installationId).platformHint = hint;
            await chrome.storage.local.set(stored);
            phones.push({
                installationId,
                hint,
                waiting: [],
                privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey),
                publicKey: await crypto.subtle.exportKey('jwk', pair.publicKey),
            });
        }
        return phones;
    });
}

export const signedIn = (host) =>
    host?.events.filter((event) => event.type === 'signed-in').length >= 2;

/** Waits until the text of the page matches. */
export const shows = (page, pattern) =>
    page.waitForFunction(
        ([source]) => new RegExp(source).test(document.body.textContent),
        [pattern.source],
        { timeout: BOUND },
    );

/** A code as the page shows it, with or without the space in the middle. */
export const code = (value) => new RegExp(`${value.slice(0, 3)}\\s?${value.slice(3)}`);

export class Stage {
    hosts = [];
    phones = [];
    /** The codes that each phone gives at the next pull of a new host. */
    waiting = [[], []];
    #bus = new EventEmitter();
    #server;
    #context = null;

    constructor(built, folder, hostVersions) {
        /** The API versions of the hosts that are registered from now on, as `1,2`. */
        this.hostVersions = hostVersions;
        this.built = built;
        this.folder = folder;
        this.profile = join(folder, 'profile');
        this.socket = join(folder, 's');
    }

    static async create(built, parent, { hostVersions = '1' } = {}) {
        // A Unix socket path has a short bound, so the folder's name is short.
        const stage = new Stage(built, await mkdtemp(join(parent, 'p-')), hostVersions);
        await stage.#listen();
        return stage;
    }

    #listen() {
        this.#server = createServer((connection) => this.#accept(connection));
        return new Promise((done) => this.#server.listen(this.socket, done));
    }

    #accept(connection) {
        const host = { connection, events: [], ended: false };
        this.hosts.push(host);
        let rest = '';
        connection.on('error', () => undefined);
        connection.on('close', () => {
            host.ended = true;
            this.#bus.emit('change');
        });
        connection.on('data', (chunk) => {
            const lines = (rest + chunk).split('\n');
            rest = lines.pop();
            for (const line of lines) this.#report(host, JSON.parse(line));
        });
    }

    #report(host, event) {
        host.events.push(event);
        if (event.type === 'started') {
            host.pid = event.pid;
            const phones = this.phones.map((phone, index) => ({
                ...phone,
                waiting: this.waiting[index],
            }));
            this.send(host, { type: 'setup', phones });
        }
        this.#bus.emit('change');
    }

    send(host, message) {
        host.connection.write(`${JSON.stringify(message)}\n`);
    }

    /** Has the running host send a code of one phone. */
    push(host, phone, n, value) {
        this.send(host, { type: 'push', phone: `winrt:${phone}`, n, code: value });
    }

    async until(name, condition) {
        const signal = AbortSignal.timeout(BOUND);
        while (!condition()) {
            await once(this.#bus, 'change', { signal }).catch(() => {
                const last = this.hosts.map((host) => host.events.slice(-4));
                throw new Error(`timeout: ${name}; reports of the hosts: ${JSON.stringify(last)}`);
            });
        }
    }

    /** The first host from this number on that signed both phones in. */
    async signedHost(name, number) {
        await this.until(name, () => this.hosts.slice(number).some(signedIn));
        return this.hosts.slice(number).find(signedIn);
    }

    async register(name) {
        const launcher = join(this.folder, `${name}.sh`);
        await writeFile(
            launcher,
            `#!/bin/sh\nexec "${process.execPath}" "${this.built.host}" "${this.socket}" "${name}" "api=${this.hostVersions}"\n`,
        );
        await chmod(launcher, 0o755);
        await mkdir(join(this.profile, 'NativeMessagingHosts'), { recursive: true });
        await writeFile(
            this.#manifest(),
            JSON.stringify({
                name: HOST,
                description: 'The simulated host of the browser check',
                path: launcher,
                type: 'stdio',
                allowed_origins: [`chrome-extension://${this.id}/`],
            }),
        );
    }

    unregister() {
        return rm(this.#manifest());
    }

    #manifest() {
        return join(this.profile, 'NativeMessagingHosts', `${HOST}.json`);
    }

    async launch() {
        const { extension } = this.built;
        this.#context = await chromium.launchPersistentContext(this.profile, {
            channel: 'chromium',
            executablePath: process.env.VELES_TEST_CHROMIUM,
            headless: true,
            args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
        });
        const [worker] = this.#context.serviceWorkers();
        const found = worker ?? (await this.#context.waitForEvent('serviceworker'));
        this.id = new URL(found.url()).host;
        return this.#context;
    }

    /** Launches a new profile in which the page remembers two phones. */
    async launchWithPhones() {
        const context = await this.launch();
        const page = await context.newPage();
        await page.goto(`chrome-extension://${this.id}/options.html`);
        this.phones = await seed(page);
        await page.close();
        return context;
    }

    async connector(context = this.#context) {
        const page = await context.newPage();
        await page.goto(`chrome-extension://${this.id}/connector.html`);
        return page;
    }

    async close() {
        await this.#context?.close();
        for (const host of this.hosts) host.connection.destroy();
        this.#server?.close();
        await rm(this.folder, { recursive: true, force: true });
    }
}
