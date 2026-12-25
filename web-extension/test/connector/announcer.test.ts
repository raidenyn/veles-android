import { describe, expect, it } from 'vitest';

import { Announcer } from '../../src/connector/announcer';
import type { CodeCard } from '../../src/connector/code-cards';
import type { ConnectorViewModel } from '../../src/connector/view-model';

function card(key: string, phone = 'Pixel 8', age = 'just now'): CodeCard {
    return { key, phone, fingerprint: null, code: '909090', age } as CodeCard;
}

function model(
    codeCards: CodeCard[],
    options: {
        loaded?: boolean;
        search?: string | null;
        byUser?: boolean;
        copy?: { state: string; stateText: string };
    } = {},
): ConnectorViewModel {
    const phone = options.search ?? null;
    return {
        codeCards,
        codesLoaded: options.loaded ?? true,
        search: { open: phone !== null, byUser: options.byUser ?? false, phone },
        automaticCopy: options.copy ?? { state: 'off', stateText: 'Automatic copy is off.' },
    } as unknown as ConnectorViewModel;
}

/** An announcer that has seen the codes of the first loaded model. */
function started(cards: CodeCard[] = []): Announcer {
    const announcer = new Announcer();
    expect(announcer.next(model([], { loaded: false }))).toBeNull();
    expect(announcer.next(model(cards))).toBeNull();
    return announcer;
}

describe('announcer', () => {
    it('counts the new codes of each phone', () => {
        const announcer = started([card('a:0')]);
        expect(announcer.next(model([card('a:1'), card('a:0')]))).toBe('1 new code from Pixel 8');
        expect(announcer.next(model([card('a:2'), card('a:3'), card('a:1'), card('a:0')]))).toBe(
            '2 new codes from Pixel 8',
        );
        expect(announcer.next(model([card('a:4'), card('b:1', 'Galaxy'), card('a:1')]))).toBe(
            '1 new code from Pixel 8. 1 new code from Galaxy',
        );
    });

    it('says nothing for a code that it has seen', () => {
        const announcer = started([card('a:1')]);
        expect(announcer.next(model([card('a:1', 'Pixel 8', '1 min ago')]))).toBeNull();
        expect(announcer.next(model([]))).toBeNull();
        expect(announcer.next(model([card('a:1')]))).toBeNull();
    });

    it('says once that a search opened by itself', () => {
        const announcer = started();
        expect(announcer.next(model([], { search: 'Pixel 8' }))).toBe('Searching for Pixel 8');
        expect(announcer.next(model([], { search: 'Pixel 8' }))).toBeNull();
        expect(announcer.next(model([]))).toBeNull();
        expect(announcer.next(model([], { search: 'Pixel 8' }))).toBe(
            'Searching for Pixel 8\u00a0',
        );
    });

    it('says nothing about a search that the user opened', () => {
        expect(started().next(model([], { search: 'Pixel 8', byUser: true }))).toBeNull();
    });

    it('says a changed state of automatic copy, not the first one', () => {
        const loading = { state: 'loading', stateText: 'Reading the setting…' };
        const off = { state: 'off', stateText: 'Automatic copy is off.' };
        const on = { state: 'on', stateText: 'Automatic copy is on.' };
        const announcer = new Announcer();
        expect(announcer.next(model([], { copy: loading }))).toBeNull();
        expect(announcer.next(model([], { copy: off }))).toBeNull();
        expect(announcer.next(model([], { copy: on }))).toBe('Automatic copy is on.');
        expect(announcer.next(model([], { copy: on }))).toBeNull();
        expect(announcer.next(model([], { copy: off }))).toBe('Automatic copy is off.');
    });

    it('never says a code, and tells two equal texts apart', () => {
        const announcer = started();
        const first = announcer.next(model([card('a:1')]));
        const second = announcer.next(model([card('a:2'), card('a:1')]));
        const third = announcer.next(model([card('a:3'), card('a:2')]));
        expect([first, second, third]).toEqual([
            '1 new code from Pixel 8',
            '1 new code from Pixel 8\u00a0',
            '1 new code from Pixel 8',
        ]);
        expect(`${first}${second}${third}`).not.toContain('909090');
    });
});
