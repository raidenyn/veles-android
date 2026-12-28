// The steps that pair a phone, change the stored record of phones or use a made-up peer.

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { Step } from '../case.ts';
import { TRUST_KEY, type Command, type DeviceSteps, type Stored } from '../device-steps.ts';
import { withHint } from '../judge.ts';
import { pairedPeer } from '../observed.ts';
import type { Run } from '../steps.ts';

const SAVED_KEY = 'veles.trust.saved';
const ROLES_KEY = 'veles.matrix.roles';

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
const browserStep = (action: string, value?: string): Step =>
    value === undefined ? { do: 'browser', action } : { do: 'browser', action, value };

/** Changes the record after keeping a copy of it in the test profile. */
function damaging(device: DeviceSteps) {
    return async (change: (stored: Stored) => unknown): Promise<void> => {
        const stored = await device.stored();
        await device.devices.undo.add(browserStep('restoreStore'));
        if ((await device.read(SAVED_KEY)) === undefined) {
            await device.write({ [SAVED_KEY]: stored });
        }
        await device.write({ [TRUST_KEY]: change(stored) });
    };
}

/** The steps on the stored record of phones. */
function stored(run: Run, device: DeviceSteps): Record<string, Command> {
    const addresses = new Map<string, string>();
    const damage = damaging(device);

    const shareHint = () =>
        damage((record) => {
            const [first, second] = record.peers;
            if (!second?.platformHint) throw new Error('the second phone has no saved address');
            return { ...record, peers: [{ ...first, platformHint: second.platformHint }, second] };
        });

    const restoreStore = async (): Promise<void> => {
        const saved = await device.read(SAVED_KEY);
        if (saved === undefined) return;
        await device.write({ [TRUST_KEY]: saved });
        await device.inExtension((page) =>
            page.evaluate((key) => chrome.storage.local.remove(key), SAVED_KEY),
        );
    };

    const dropPeer = async (step: Step): Promise<void> => {
        const record = await device.stored();
        const peers = record.peers.filter((peer) => peer.installationId !== (step.value ?? ''));
        if (peers.length !== record.peers.length) {
            await device.write({ [TRUST_KEY]: { ...record, peers } });
        }
    };

    const address = async (step: Step): Promise<void> => {
        const peer = await device.peerOf(step.row ?? 0);
        addresses.set(step.name ?? 'last', hash(peer.platformHint ?? ''));
    };

    const expectAddress = async (step: Step): Promise<void> => {
        const name = step.name ?? 'last';
        const peer = await device.peerOf(step.row ?? 0);
        const same = hash(peer.platformHint ?? '') === addresses.get(name);
        run.note({ address: name, state: same ? 'same' : 'other' });
        if (same !== (step.holds ?? true)) {
            throw new Error(`the address "${name}" is ${same ? 'the same' : 'another'}`);
        }
    };

    return {
        damageStore: () => damage(() => ({ damaged: 'by the case' })),
        shareHint,
        restoreStore,
        dropPeer,
        address,
        expectAddress,
    };
}

function pairing(run: Run, device: DeviceSteps): Command {
    return async (step) => {
        const role = step.phone ?? 'a';
        const before = await device.stored().catch(() => null);
        if (before) await device.phoneOf(step).forget(before.identity.installationId);
        const code = await device.phoneOf(step).pairingCode();
        const page = run.page;
        const close = page.locator('[data-action="close_pairing"]:visible');
        if ((await close.count()) > 0) await close.first().click();
        await page.locator('[data-action="open_pairing"]:visible').click();
        await page.locator('[data-action="connect"]:visible').first().click({ timeout: 60_000 });
        run.secrets.add(code);
        await page.locator('input:visible').first().fill(code);
        await page.getByRole('button', { name: 'Pair', exact: true }).first().click();
        let added: string | undefined;
        await device.until(step, 'the paired phone', async () => {
            const record = await device.stored().catch(() => ({ peers: [] }));
            added = pairedPeer(before?.peers ?? [], record.peers);
            return added !== undefined;
        });
        await device.write({
            [ROLES_KEY]: { ...(await device.roles()), [added as string]: role },
        });
        await device.devices.undo.done({ do: 'pair', phone: role });
    };
}

/** The raw handle of the device of a phone row, or of the newest one found. */
function deviceHandle(run: Run, connection: string | null): string {
    type Data = Record<string, string | undefined>;
    const events = run.entries.filter((e) => e.dir === 'in').map((e) => e.data as Data);
    const posts = run.entries.filter((e) => e.dir === 'out').map((e) => e.data as Data);
    let handle: string | undefined;
    if (connection === null) {
        handle = events.findLast((e) => e.type === 'device_found')?.device_handle;
    } else {
        const connected = events.findLast(
            (e) => e.type === 'connected' && e.connection_handle === connection,
        );
        handle = posts.find((p) => p.request_id === connected?.request_id)?.device_handle;
    }
    if (handle === undefined) throw new Error('no device handle to keep');
    return handle;
}

/** A made-up peer connects to a kept device; it is taken off again, whatever the case does. */
function madeUpPeer(run: Run, device: DeviceSteps): Record<string, Command> {
    const handles = new Map<string, string>();
    let madeUp = '';

    const keepDevice = async (step: Step): Promise<void> => {
        let connection: string | null = null;
        if (step.row !== undefined) {
            const row = await device.row(step.row);
            connection = await row
                .locator('[data-action="disconnect"]')
                .getAttribute('data-handle');
        }
        handles.set(step.name ?? 'device', deviceHandle(run, connection));
    };

    const debugConnect = async (step: Step): Promise<void> => {
        const handle = handles.get(step.device ?? 'device');
        if (handle === undefined) throw new Error('no kept device of that name');
        const id = randomBytes(16).toString('hex');
        await run.devices?.undo.add(browserStep('dropPeer', id));
        madeUp = id;
        await run.page.evaluate(async (peerId) => {
            const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
            const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
            const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
            const hex = Array.from(raw, (byte) => byte.toString(16).padStart(2, '0')).join('');
            if (globalThis.velesDebug === undefined) throw new Error('not a development build');
            await globalThis.velesDebug.injectPeer(peerId, hex);
        }, id);
        run.note({ action: 'debugConnect' });
        // Not awaited: the case acts while the connect is open.
        void run.page
            .evaluate(
                ([target, peer]) => globalThis.velesDebug?.connect(target, peer),
                [handle, id],
            )
            .then(
                () => run.note({ action: 'debugConnect settled' }),
                () => run.note({ action: 'debugConnect failed' }),
            );
    };

    const removeDebugPeer = async (step: Step): Promise<void> => {
        const rows = run.page.locator('#phone-list li');
        const row = step.row === undefined ? rows.last() : await device.row(step.row);
        await row.locator('[data-action="ask_remove"]').click();
        await run.page.locator('[data-action="confirm_remove"]').click();
        await device.dropped(madeUp);
    };

    return { keepDevice, debugConnect, removeDebugPeer };
}

/** The form of address of the computer's platform, or with `other` of the other one. */
function hintPlatform(run: Run, step: Step): string {
    const own = run.devices?.platform ?? 'windows';
    if (step.shape === 'other') return own === 'windows' ? 'macos' : 'windows';
    return step.shape ?? own;
}

/** Changes the stored address of one phone, while no connector page holds the store. */
function hinting(run: Run, device: DeviceSteps): Command {
    return async (step) => {
        if (run.openCount > 0) throw new Error('setHint needs all connector pages closed');
        const hint =
            hintPlatform(run, step) === 'macos'
                ? `macos:${randomUUID()}`
                : `winrt:${randomBytes(6).toString('hex')}:0`;
        run.secrets.add(hint);
        const page = await run.newExtensionPage('options.html');
        type Stored = Parameters<typeof withHint>[0];
        const record = await page.evaluate(
            async (key) => (await chrome.storage.local.get(key))[key],
            TRUST_KEY,
        );
        const index = await device.rowIndex(step.row ?? 0);
        const peer = (record as Stored | undefined)?.peers[index];
        if (peer === undefined) throw new Error('no stored phone in that row');
        const changed = withHint(record as Stored, peer.installationId, hint);
        await page.evaluate(
            ([key, value]) => chrome.storage.local.set({ [key as string]: value }),
            [TRUST_KEY, changed] as const,
        );
        await page.close();
    };
}

export function create(run: Run, device: DeviceSteps): Record<string, Command> {
    return {
        ...stored(run, device),
        ...madeUpPeer(run, device),
        pair: pairing(run, device),
        setHint: hinting(run, device),
    };
}
