import { afterAll, afterEach, expect, vi } from 'vitest';

import { settledViolations } from './connector/mock-port';

// MV3 APIs are browser-globals. Stub the minimum surface background.ts uses
// so the module can be imported under vitest's Node environment.
vi.stubGlobal('chrome', {
    runtime: {
        onInstalled: { addListener: vi.fn() },
        getManifest: vi.fn(),
    },
});

// Every fake native port is audited against the frozen contract. The second check finds what the
// last test of a file posted after its own check.
const audit = async (): Promise<void> => {
    expect(await settledViolations()).toEqual([]);
};
afterEach(audit);
afterAll(audit);
