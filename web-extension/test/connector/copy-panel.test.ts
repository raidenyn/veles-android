import { describe, expect, it } from 'vitest';

import { copyPanel } from '../../src/connector/copy-panel';
import type { PhoneName } from '../../src/connector/phones';

const NAMES = new Map<string, PhoneName>([
    ['a', { label: 'Pixel 8', fingerprint: null }],
    ['b', { label: 'Galaxy', fingerprint: '3D9F 07B2 C41A' }],
    ['c', { label: 'Galaxy', fingerprint: '1111 2222 3333' }],
]);

const result = (peerId: string, outcome: 'copied' | 'failed', attempt = 1) => ({
    peerId,
    outcome,
    attempt,
});

describe('the automatic copy section', () => {
    it.each([
        ['loading', 'Reading the setting…', 'Turn on automatic copy', false],
        ['off', 'Automatic copy is off.', 'Turn on automatic copy', true],
        ['on', 'Automatic copy is on.', 'Turn off automatic copy', true],
    ] as const)('shows the state %s', (state, stateText, buttonLabel, buttonEnabled) => {
        expect(copyPanel(state, null, NAMES)).toEqual({
            stateText,
            buttonLabel,
            buttonEnabled,
            turnOn: state !== 'on',
            resultText: null,
            failed: false,
            attempt: null,
        });
    });

    it('names the phone of a result, never a code', () => {
        expect(copyPanel('on', result('a', 'copied'), NAMES).resultText).toBe(
            'The last code from Pixel 8 was copied.',
        );
        expect(copyPanel('on', result('a', 'failed', 3), NAMES)).toMatchObject({
            resultText:
                'The last code from Pixel 8 could not be copied. If it is still listed, copy it by hand.',
            failed: true,
            attempt: 3,
        });
    });

    it('tells two phones of one name apart and names an unknown one', () => {
        expect(copyPanel('on', result('b', 'copied'), NAMES).resultText).toBe(
            'The last code from Galaxy, 3D9F 07B2 C41A was copied.',
        );
        expect(copyPanel('on', result('gone', 'copied'), NAMES).resultText).toBe(
            'The last code from Paired phone was copied.',
        );
    });
});
