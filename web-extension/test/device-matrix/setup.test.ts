import { describe, expect, it } from 'vitest';

import { acceptedRequirement, debugPort, setupPlan, withExtensionId } from './setup-plan.ts';

const at = (plan: string[], step: string): number => {
    const found = plan.indexOf(step);
    expect(found, step).toBeGreaterThanOrEqual(0);
    return found;
};

const ordered = (plan: string[], ...steps: string[]): void => {
    const places = steps.map((step) => at(plan, step));
    expect(places).toEqual([...places].sort((a, b) => a - b));
};

describe('setupPlan', () => {
    it.each(['windows', 'macos'] as const)('%s: holds and recovers first', (platform) => {
        expect(setupPlan('up', platform).slice(0, 2)).toEqual(['hold', 'recover']);
        expect(setupPlan('down', platform).slice(0, 2)).toEqual(['hold', 'recover']);
    });

    it.each(['windows', 'macos'] as const)('%s: up refuses, loads, then builds', (platform) => {
        const plan = setupPlan('up', platform);
        ordered(plan, 'refuseExisting', 'copyFiles', 'loadExtension', 'buildHost', 'register');
        ordered(plan, 'loadExtension', 'writeExtensionId');
        expect(plan.at(-1)).toBe('pair');
    });

    it('keeps the registration of Windows before it writes its own, and puts it back', () => {
        ordered(setupPlan('up', 'windows'), 'keepRegistration', 'register');
        ordered(
            setupPlan('down', 'windows'),
            'endProcesses',
            'restoreRegistration',
            'removeFolder',
        );
    });

    it('removes the folder, then empties the list of the computer', () => {
        ordered(setupPlan('down', 'macos'), 'endProcesses', 'removeFolder', 'emptyList');
        expect(setupPlan('down', 'windows').slice(-2)).toEqual(['removeFolder', 'emptyList']);
    });

    it('checks the signature on macOS before anything can start the host', () => {
        const plan = setupPlan('up', 'macos');
        ordered(plan, 'bundleHost', 'checkSignature', 'register', 'pair');
        expect(setupPlan('up', 'windows')).not.toContain('checkSignature');
        expect(plan.filter((step) => /sign/i.test(step))).toEqual(['checkSignature']);
    });
});

describe('the values of a setup', () => {
    it('reads the accepted requirement from the rule as one line', () => {
        const rule = 'text\n\n```text\nidentifier "x" and\n  anchor apple generic\n```\n';
        expect(acceptedRequirement(rule)).toBe('identifier "x" and anchor apple generic');
        expect(() => acceptedRequirement('no block')).toThrow();
    });

    it('takes the debugging port from the tunnel', () => {
        expect(debugPort(['ssh', '-N', '-L', '9333:127.0.0.1:9555', 'h'])).toBe('9555');
        expect(() => debugPort(['ssh', '-N', 'h'])).toThrow();
    });

    it('writes the id into the chosen computer only', () => {
        const text = JSON.stringify({ computers: { windows: {}, macos: { cdp: 'x' } } });
        expect(JSON.parse(withExtensionId(text, 'macos', 'abc'))).toEqual({
            computers: { windows: {}, macos: { cdp: 'x', extensionId: 'abc' } },
        });
    });
});
