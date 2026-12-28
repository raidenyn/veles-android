import { describe, expect, it } from 'vitest';

import { Codes, shows } from './codes.ts';

function sequence(): () => number {
    let n = 0;
    return () => ((n += 7919) % 100_000) / 100_000;
}

describe('Codes', () => {
    it('makes different codes and gives both secrets away before it returns', () => {
        const secrets: string[] = [];
        const codes = new Codes(sequence(), (text) => secrets.push(text));
        const first = codes.make('first');
        expect(secrets).toEqual([first.digits, first.merchant]);
        const second = codes.make('second');
        expect(second.digits).not.toBe(first.digits);
        expect(second.merchant).not.toBe(first.merchant);
        expect(first.digits).toMatch(/^\d{6}$/);
        expect(codes.get('first')).toBe(first);
    });

    it('names a code that was never made', () => {
        const codes = new Codes(sequence(), (text) => void text);
        expect(() => codes.get('nothing')).toThrow('no code "nothing"');
    });
});

describe('shows', () => {
    const code = { digits: '123456', merchant: 'DEVCABCDEF' };

    it('finds a code with or without the space in its middle', () => {
        expect(shows('Recent codes\n123456\n', code)).toBe(true);
        expect(shows('Recent codes\n123 456\n', code)).toBe(true);
    });

    it('takes neither another code nor a longer number', () => {
        expect(shows('123457', code)).toBe(false);
        expect(shows('91234567', code)).toBe(false);
        expect(shows('1234560', code)).toBe(false);
    });
});
