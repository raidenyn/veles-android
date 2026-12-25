import { describe, expect, it, vi } from 'vitest';

import {
    isActiveFamily,
    PhoneDirectory,
    shortFingerprint,
} from '../../src/connector/phone-directory';
import type { PeerSummary } from '../../src/connector/revocation';
import { fingerprintDisplay } from '../../src/pairing/enrollment';

const phone = (installationId: string, createdAtMillis: number): PeerSummary => ({
    installationId,
    label: installationId,
    fingerprint: '00'.repeat(32),
    deviceType: 0,
    state: 'active',
    createdAtMillis,
    lastSeenMillis: null,
    session: 'none',
});

function held() {
    const reads: ((phones: PeerSummary[] | Error) => void)[] = [];
    const read = vi.fn(
        () =>
            new Promise<PeerSummary[]>((resolve, reject) => {
                reads.push((value) => (value instanceof Error ? reject(value) : resolve(value)));
            }),
    );
    return { reads, read };
}

async function turns(): Promise<void> {
    for (let n = 0; n < 10; n += 1) await Promise.resolve();
}

describe('PhoneDirectory', () => {
    it('sorts by creation time, then id, and reports a change', async () => {
        const changed = vi.fn();
        const directory = new PhoneDirectory(
            async () => [phone('b', 2), phone('c', 1), phone('a', 2)],
            changed,
        );

        await directory.refresh();

        expect(directory.phones.map((each) => each.installationId)).toEqual(['c', 'a', 'b']);
        expect(directory.find('a')?.createdAtMillis).toBe(2);
        expect(directory.find('x')).toBeUndefined();
        expect(changed).toHaveBeenCalledTimes(1);
    });

    it('joins calls made during a read into one following read', async () => {
        const { reads, read } = held();
        const directory = new PhoneDirectory(read, () => undefined);
        const first = directory.refresh();
        await turns();
        const second = directory.refresh();
        const third = directory.refresh();

        reads[0]([phone('a', 1)]);
        expect(await first).toHaveLength(1);
        await turns();
        reads[1]([phone('a', 1), phone('b', 2)]);

        expect(await second).toHaveLength(2);
        expect(await third).toHaveLength(2);
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('keeps the old list when a read fails', async () => {
        const { reads, read } = held();
        const directory = new PhoneDirectory(read, () => undefined);
        const first = directory.refresh();
        await turns();
        reads[0]([phone('a', 1)]);
        await first;
        const second = directory.refresh();
        await turns();
        reads[1](new Error('unreadable'));

        await expect(second).rejects.toThrow('unreadable');
        expect(directory.phones).toHaveLength(1);
        const third = directory.refresh();
        await turns();
        reads[2]([]);
        await third;
        expect(directory.phones).toEqual([]);
    });

    it('reads only when asked', async () => {
        vi.useFakeTimers();
        try {
            const read = vi.fn(async () => []);
            new PhoneDirectory(read, () => undefined);
            await vi.advanceTimersByTimeAsync(600_000);

            expect(read).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('phone presentation', () => {
    it('counts both active states', () => {
        expect(['active', 'active_activation_pending', 'pending'].map(isActiveFamily)).toEqual([
            true,
            true,
            false,
        ]);
    });

    it('shortens a fingerprint as pairing shows it', () => {
        const bytes = Uint8Array.from({ length: 32 }, (_, n) => (n * 37 + 61) % 256);
        const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

        expect(shortFingerprint(hex)).toBe(fingerprintDisplay(bytes));
    });
});
