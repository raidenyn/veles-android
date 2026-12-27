// The browser of a run: attached over a tunnel, or started with a made-up host for a local run.

import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type BrowserContext } from 'playwright-core';

const HOST_NAME = 'me.nagaev.veles.bridge';
const HERE = import.meta.dirname;
const DIST = resolve(HERE, '../../dist');

export interface Browser {
    context: BrowserContext;
    extensionId: string;
    close(): Promise<void>;
}

/** Only one connector tab may own the bridge, so a tab left by an earlier run would block this one. */
export async function closeConnectorTabs(
    pages: { url(): string; close(): Promise<void> }[],
): Promise<void> {
    for (const page of pages) {
        if (page.url().endsWith('/connector.html')) await page.close();
    }
}

/** Attaches to a Chrome over a loopback tunnel, and loads the extension there when told to. */
export async function attach(endpoint: string, known?: string): Promise<Browser> {
    const remote = await chromium.connectOverCDP(endpoint);
    let extensionId = known ?? process.env.VELES_EXTENSION_ID;
    const path = process.env.VELES_EXTENSION_PATH;
    if (path !== undefined) {
        const session = await remote.newBrowserCDPSession();
        ({ id: extensionId } = await session.send('Extensions.loadUnpacked', { path }));
    }
    if (extensionId === undefined) {
        throw new Error('set VELES_EXTENSION_PATH or VELES_EXTENSION_ID');
    }
    const context = remote.contexts()[0];
    await closeConnectorTabs(context.pages());
    return { context, extensionId, close: () => remote.close() };
}

export async function launch(fakeHost: boolean): Promise<Browser> {
    const temporary = await mkdtemp(join(tmpdir(), 'veles-device-matrix-'));
    const profile = join(temporary, 'profile');
    const context = await chromium.launchPersistentContext(profile, {
        executablePath: process.env.VELES_TEST_CHROMIUM,
        headless: true,
        args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-sandbox'],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionId = new URL(worker.url()).host;
    if (fakeHost) await registerFakeHost(temporary, profile, extensionId);
    const close = async (): Promise<void> => {
        await context.close();
        await rm(temporary, { recursive: true, force: true });
    };
    return { context, extensionId, close };
}

async function registerFakeHost(folder: string, profile: string, id: string): Promise<void> {
    const launcher = join(folder, 'fake-host.sh');
    const host = join(HERE, 'fake-host.ts');
    await writeFile(launcher, `#!/bin/sh\nexec "${process.execPath}" "${host}"\n`);
    await chmod(launcher, 0o755);
    const hosts = join(profile, 'NativeMessagingHosts');
    await mkdir(hosts, { recursive: true });
    const manifest = {
        name: HOST_NAME,
        description: 'made-up host of the device tool',
        path: launcher,
        type: 'stdio',
        allowed_origins: [`chrome-extension://${id}/`],
    };
    await writeFile(join(hosts, `${HOST_NAME}.json`), JSON.stringify(manifest));
}
