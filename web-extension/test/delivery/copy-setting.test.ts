import { describe, expect, it } from 'vitest';

import {
    SETTINGS_KEY,
    readAutomaticCopy,
    writeAutomaticCopy,
    type SettingsArea,
} from '../../src/delivery/copy-setting';

function area(stored: Record<string, unknown> = {}): SettingsArea & {
    data: Record<string, unknown>;
} {
    const data = { ...stored };
    return {
        data,
        get: async (key) => (key in data ? { [key]: data[key] } : {}),
        set: async (items) => {
            Object.assign(data, items);
        },
    };
}

describe('automatic copy setting', () => {
    it('reads back what was written, in one exact form', async () => {
        const storage = area();
        await writeAutomaticCopy(storage, true);

        expect(storage.data).toEqual({ [SETTINGS_KEY]: { version: 1, automaticCopy: true } });
        expect(SETTINGS_KEY).toBe('veles.settings.v1');
        expect(await readAutomaticCopy(storage)).toBe(true);
        await writeAutomaticCopy(storage, false);
        expect(await readAutomaticCopy(storage)).toBe(false);
    });

    it.each([
        ['nothing', undefined],
        ['null', null],
        ['an array', []],
        ['another version', { version: 2, automaticCopy: true }],
        ['a text', { version: 1, automaticCopy: 'true' }],
        ['an extra field', { version: 1, automaticCopy: true, more: 1 }],
    ])('counts %s as off', async (_name, value) => {
        const storage = area(value === undefined ? {} : { [SETTINGS_KEY]: value });
        expect(await readAutomaticCopy(storage)).toBe(false);
    });

    it('counts an unreadable store as off', async () => {
        const storage = area();
        storage.get = async () => {
            throw new Error('denied');
        };
        expect(await readAutomaticCopy(storage)).toBe(false);
    });

    it('passes a refused write on', async () => {
        const storage = area();
        storage.set = async () => {
            throw new Error('denied');
        };
        await expect(writeAutomaticCopy(storage, true)).rejects.toThrow('denied');
    });
});
