import { describe, expect, it } from 'vitest';

import { codeCards, formatAmount } from '../../src/connector/code-cards';
import type { PhoneName } from '../../src/connector/phones';
import type { LiveEvent } from '../../src/delivery/history';

const NAMES: ReadonlyMap<string, PhoneName> = new Map([
    ['peer-1', { label: 'Pixel 8', fingerprint: null }],
]);

function live(n: number, remaining = 600, overrides: Partial<LiveEvent['event']> = {}): LiveEvent {
    return {
        remainingMillis: remaining * 1_000,
        event: {
            phoneInstallationId: 'peer-1',
            eventId: n.toString(16).padStart(32, '0'),
            receiptEpochSeconds: 0n,
            remainingLifetime: 600,
            code: '00A1B2',
            merchant: 'Shop',
            amountMagnitude: 12345n,
            amountScale: 2,
            currency: 'THB',
            ...overrides,
        },
    };
}

const card = (event: LiveEvent) => codeCards([event], NAMES, null)[0];

describe('code cards', () => {
    it('describes one code', () => {
        expect(card(live(1))).toEqual({
            key: `peer-1:${'1'.padStart(32, '0')}`,
            phone: 'Pixel 8',
            fingerprint: null,
            code: '00A1B2',
            merchant: 'Shop',
            amount: '123.45 THB',
            age: 'just now',
            left: '10 min left',
            copyLabel: 'Copy code from Pixel 8',
            copyResult: null,
        });
    });

    it.each([
        [600, 'just now'],
        [541, 'just now'],
        [540, '1 min ago'],
        [420, '3 min ago'],
        [1, '9 min ago'],
    ])('says the age with %i s left', (remaining, age) => {
        expect(card(live(1, remaining)).age).toBe(age);
    });

    it.each([
        [600, '10 min left'],
        [61, '1 min left'],
        [60, '1 min left'],
        [59, 'less than a minute left'],
    ])('says the time left with %i s', (remaining, left) => {
        expect(card(live(1, remaining)).left).toBe(left);
    });

    it('leaves out an empty merchant and an empty currency', () => {
        const shown = card(live(1, 600, { merchant: '', currency: '' }));
        expect(shown.merchant).toBeNull();
        expect(shown.amount).toBe('123.45');
    });

    it('keeps the order of the history and tells two codes of a phone apart by age', () => {
        const cards = codeCards([live(2, 600), live(1, 420)], NAMES, null);
        expect(cards.map((each) => each.copyLabel)).toEqual([
            'Copy code from Pixel 8, just now',
            'Copy code from Pixel 8, 3 min ago',
        ]);
    });

    it('shows the fingerprint while two phones have one name', () => {
        const names = new Map([['peer-1', { label: 'Pixel 8', fingerprint: '3D9F 07B2 C41A' }]]);
        expect(codeCards([live(1)], names, null)[0]).toMatchObject({
            fingerprint: '3D9F 07B2 C41A',
            copyLabel: 'Copy code from Pixel 8, 3D9F 07B2 C41A',
        });
    });

    it('says how the copy of its own card went', () => {
        const key = card(live(1)).key;
        const result = (copy: 'copied' | 'failed') =>
            codeCards([live(1), live(2)], NAMES, { key, result: copy }).map((c) => c.copyResult);
        expect(result('copied')).toEqual(['Copied', null]);
        expect(result('failed')).toEqual([
            'Could not copy. Select the code and copy it yourself.',
            null,
        ]);
    });

    it('writes amounts without floating point', () => {
        expect(formatAmount(5n, 2)).toBe('0.05');
        expect(formatAmount(12n, 0)).toBe('12');
    });
});
