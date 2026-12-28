import { describe, expect, it } from 'vitest';

import { newRun, type Session } from './case-run.ts';
import { TapReports } from './tap-reports.ts';

describe('newRun', () => {
    it('writes into the folder of its case', async () => {
        const session = {
            options: { output: 'out', tap: false, fakeHost: false, casePaths: ['a', 'b'] },
            loaded: null,
            taps: new TapReports(),
            browser: { context: {}, extensionId: 'id' },
        } as unknown as Session;
        const run = await newRun(session, { output: 'out/a' });
        expect(run.output).toBe('out/a');
    });
});
