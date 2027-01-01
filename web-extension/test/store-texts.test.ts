import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { serializeHistory } from '../src/delivery/history-store';
import { decodeOtpEvent } from '../src/delivery/records';
import { MAX_LIFETIME_SECONDS } from '../src/delivery/event-bounds';
import { writeAutomaticCopy } from '../src/delivery/copy-setting';
import { buildExtensionManifest } from '../src/manifest';
import { IndexedDbIdentityStore } from '../src/trust/identity';
import { hex, type TrustSnapshot } from '../src/trust/model';
import { ChromeTrustRepository } from '../src/trust/repository';
import { eventBytes } from './delivery/event-bytes';
import { coverageProblems, PAGE as page, STATEMENTS } from './store-texts';

const HEADER = '| Permission | Why the extension needs it |';

/** The names of the rows of the permission table. */
function permissionsOf(text: string): string[] {
    const lines = text.split('\n');
    const start = lines.indexOf(HEADER);
    const names: string[] = [];
    for (const line of lines.slice(start + 2)) {
        if (start < 0 || !line.startsWith('|')) break;
        names.push(/^\| `([^`]+)` \|/.exec(line)?.[1] ?? line);
    }
    return names;
}

/** What differs between the table and the manifest, by permission name. */
function permissionProblems(text: string, permissions: string[]): string[] {
    const listed = permissionsOf(text);
    return [
        ...permissions.filter((name) => !listed.includes(name)).map((name) => `no row: ${name}`),
        ...listed.filter((name) => !permissions.includes(name)).map((name) => `extra row: ${name}`),
    ];
}

describe('Chrome Web Store texts', () => {
    const permissions = buildExtensionManifest().permissions ?? [];

    it('has one row for each permission of the manifest and no other', () => {
        expect(permissionsOf(page).sort()).toEqual([...permissions].sort());
    });

    it('reports a removed and an added row by name', () => {
        const removed = page.replace(/^\| `alarms` \|.*\n/m, '');
        expect(permissionProblems(removed, permissions)).toEqual(['no row: alarms']);
        const added = page.replace(HEADER + '\n|---|---|\n', '$&| `tabs` | none |\n');
        expect(permissionProblems(added, permissions)).toEqual(['extra row: tabs']);
    });

    it('has the sections that the store asks for', () => {
        for (const heading of ['Purpose', 'Permissions', 'Data', 'Remote code']) {
            expect(page).toContain(`\n## ${heading}\n`);
        }
    });
});

describe('statements about permissions, data and remote code', () => {
    it('has a proof for each and no proof of a statement that is gone', () => {
        expect(coverageProblems(page)).toEqual([]);
    });

    it('reports a new sentence, a changed row and a removed one', () => {
        const said = 'The extension runs no remote code.';
        expect(coverageProblems(page.replace(said, `${said} It sells nothing.`))).toEqual([
            'no proof: It sells nothing.',
        ]);
        expect(coverageProblems(page.replace('not synchronised |', 'synchronised |'))).toHaveLength(
            2,
        );
        expect(coverageProblems(page.replace(`${said} `, ''))).toEqual([
            `not on the page: ${said}`,
        ]);
    });

    it.each(Object.values(STATEMENTS).flatMap((proof) => proof.tests ?? []))(
        'the cited test is there: %s, %s',
        (file, title) => {
            expect(readFileSync(resolve(import.meta.dirname, file), 'utf8')).toContain(
                `'${title}'`,
            );
        },
    );
});

// Each field that the extension stores, under the words of the data table that name it.
const CODE_ROW: Record<string, string[]> = {
    Code: ['code'],
    merchant: ['merchant'],
    amount: ['amountMagnitude', 'amountScale'],
    currency: ['currency'],
    'the phone that sent it': ['phoneInstallationId'],
    'the id of the event': ['eventId'],
    'when the phone received it': ['receiptEpochSeconds'],
    'how long the code lives': ['remainingLifetime'],
};
const PHONE_ROW: Record<string, string[]> = {
    Identities: ['installationId', 'publicKey', 'fingerprint', 'enrollmentTranscript'],
    names: ['label'],
    'device type': ['deviceType'],
    'pairing state and time': ['state', 'createdAtMillis', 'pendingContext', 'pendingSince'],
    'Bluetooth address hint': ['platformHint'],
    'last-seen time': ['lastSeenMillis'],
};

function rowOf(start: string): string {
    return page.split('\n').find((line) => line.startsWith(`| ${start}`)) ?? '';
}

function unnamed(row: string, fields: Record<string, string[]>): string[] {
    return Object.keys(fields).filter((words) => !row.includes(words));
}

const stored = (fields: Record<string, string[]>): string[] => Object.values(fields).flat().sort();

/** A phone paired, activated and seen once, as the trust store then holds it. */
async function storedTrust(): Promise<TrustSnapshot> {
    let written: unknown;
    const repository = new ChromeTrustRepository(
        new IndexedDbIdentityStore(new IDBFactory()),
        {
            restrict: async () => undefined,
            read: async () => structuredClone(written),
            write: async (snapshot) => void (written = structuredClone(snapshot)),
            clear: async () => void (written = undefined),
        },
        (operation) => operation(),
        async () => true,
        () => 1,
        () => 2,
        { id: '0'.repeat(36), isAlive: async () => true },
    );
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
        'sign',
        'verify',
    ]);
    const installationId = '11'.repeat(16);
    await repository.addPending({
        installationId,
        publicKey: hex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
        label: 'Phone',
        deviceType: 0,
        enrollmentTranscript: 'ab'.repeat(32),
    });
    const proof = new Uint8Array([1]);
    await repository.confirm(installationId, 'complete', proof);
    await repository.confirm(installationId, 'phone_active', proof);
    await repository.authenticated(installationId, 'hint', proof);
    return written as TrustSnapshot;
}

describe('the data table and what the extension stores', () => {
    it('names each field of a stored code, and at most ten minutes', () => {
        const phoneId = '22'.repeat(16);
        const event = decodeOtpEvent(
            new Uint8Array(
                eventBytes({
                    phoneId,
                    n: 1,
                    code: '123456',
                    merchant: 'Shop',
                    lifetimeSeconds: 60,
                }),
            ),
            phoneId,
        );
        const saved = serializeHistory({ highestWall: 1, entries: [{ event, wallExpiry: 2 }] });
        const [entry] = (saved as { entries: { event: object }[] }).entries;

        // Bookkeeping around the event, with nothing of a code in it.
        expect(Object.keys(saved as object).sort()).toEqual(['entries', 'highestWall', 'version']);
        expect(Object.keys(entry).sort()).toEqual(['event', 'wallExpiry']);

        expect(Object.keys(entry.event).sort()).toEqual(stored(CODE_ROW));
        expect(unnamed(rowOf('Code, '), CODE_ROW)).toEqual([]);
        expect(MAX_LIFETIME_SECONDS).toBe(10 * 60);
    });

    it('names each field of a paired phone and of this computer', async () => {
        const snapshot = await storedTrust();
        const row = rowOf('Identities, ');

        expect(Object.keys(snapshot.peers[0]).sort()).toEqual(stored(PHONE_ROW));
        expect(unnamed(row, PHONE_ROW)).toEqual([]);
        expect(Object.keys(snapshot.identity).sort()).toEqual(['installationId', 'publicKey']);
        expect(row).toContain('the id and public key of this computer');
    });

    it('names the automatic copy setting, the one stored setting', async () => {
        const items: Record<string, unknown>[] = [];
        await writeAutomaticCopy({ set: async (item) => void items.push(item) }, true);

        expect(items).toEqual([{ 'veles.settings.v1': { version: 1, automaticCopy: true } }]);
        expect(rowOf('Identities, ')).toContain('the automatic copy setting');
    });

    it('keeps a key that cannot be exported', async () => {
        const identity = await new IndexedDbIdentityStore(new IDBFactory()).create();

        expect(identity.privateKey.extractable).toBe(false);
    });

    it('reports a field that the row does not name', () => {
        expect(unnamed('| Code |', { Code: ['code'], merchant: ['merchant'] })).toEqual([
            'merchant',
        ]);
    });
});
