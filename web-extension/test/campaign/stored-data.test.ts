import { describe, expect, it } from 'vitest';

import { hintsFromPeers } from '../../src/connector/hints';
import { SETTINGS_KEY, readAutomaticCopy } from '../../src/delivery/copy-setting';
import {
    HISTORY_KEY,
    parseHistory,
    readLive,
    serializeHistory,
    type SessionArea,
} from '../../src/delivery/history-store';
import type { IdentityStore } from '../../src/trust/identity';
import { TrustError, TrustStoreError } from '../../src/trust/model';
import { ChromeTrustRepository } from '../../src/trust/repository';
import { createTestTrust } from '../connector/session-harness';
import { TestPhone } from '../session/client-harness';
import { CAMPAIGN_TIMEOUT_MS, campaign } from './seeded';

const SEED = 0x53544f52;
const RUNS = 20_000;
const TRUST_RUNS = 2_000;

const HISTORY = {
    highestWall: 10_000,
    entries: [
        {
            wallExpiry: 20_000,
            event: {
                phoneInstallationId: 'aa'.repeat(16),
                eventId: 'bb'.repeat(16),
                receiptEpochSeconds: 1n,
                remainingLifetime: 60,
                code: '123456',
                merchant: 'Shop',
                amountMagnitude: 1_000n,
                amountScale: 2,
                currency: 'THB',
            },
        },
    ],
};

function sessionArea(stored: unknown): SessionArea {
    return {
        get: async () => ({ [HISTORY_KEY]: stored }),
        set: async () => undefined,
        remove: async () => undefined,
    };
}

/** A repository over one stored value; it writes nothing back. */
function repositoryOver(keys: IdentityStore, stored: unknown): ChromeTrustRepository {
    return new ChromeTrustRepository(
        keys,
        {
            restrict: async () => undefined,
            read: async () => stored,
            write: async () => undefined,
            clear: async () => undefined,
        },
        (operation) => operation(),
        async () => false,
        () => 10_000,
        () => 10_000,
        { id: crypto.randomUUID(), isAlive: async () => true },
    );
}

describe('stored data takes hostile values', () => {
    it(
        'history gives a snapshot or nothing',
        async () => {
            const valid = serializeHistory(HISTORY);
            expect(parseHistory(valid)).not.toBeNull();
            await campaign('history', SEED, RUNS, async (input) => {
                const stored = input.value(valid);
                const parsed = parseHistory(stored);
                const live = await readLive(sessionArea(stored), 10_000);
                expect(live.count).toBeLessThanOrEqual(parsed?.entries.length ?? 0);
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'the copy setting is on only for its exact form',
        async () => {
            const valid = { version: 1, automaticCopy: true };
            await campaign('copy-setting', SEED, RUNS, async (input) => {
                const stored = input.value(valid);
                const area = { get: async () => ({ [SETTINGS_KEY]: stored }) };
                await expect(readAutomaticCopy(area)).resolves.toBe(false);
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'address hints keep only well-formed entries',
        async () => {
            const valid = { peerId: 'aa'.repeat(16), label: 'Phone', hint: 'device-1' };
            await campaign('hints', SEED, RUNS, (input) => {
                const peer = input.value(valid);
                if (typeof peer !== 'object' || peer === null) return;
                for (const kept of hintsFromPeers([peer as typeof valid])) {
                    expect(kept.hint.length).toBeGreaterThan(0);
                    expect(kept.label.length).toBeGreaterThan(0);
                }
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );

    it(
        'stored trust gives its peers or a trust error',
        async () => {
            const trust = await createTestTrust();
            await trust.addPeer(await TestPhone.create(), { hint: 'device-1' });
            const valid = {
                version: 1,
                identity: {
                    installationId: trust.identity.installationId,
                    publicKey: trust.identity.publicKey,
                },
                peers: await trust.peers(),
            };
            await expect(repositoryOver(trust.keys, valid).peers()).resolves.toHaveLength(1);
            await campaign('trust', SEED, TRUST_RUNS, async (input) => {
                const repository = repositoryOver(trust.keys, input.value(valid));
                try {
                    expect(Array.isArray(await repository.peers())).toBe(true);
                } catch (error) {
                    if (!(error instanceof TrustStoreError || error instanceof TrustError)) {
                        throw error;
                    }
                }
            });
        },
        CAMPAIGN_TIMEOUT_MS,
    );
});
