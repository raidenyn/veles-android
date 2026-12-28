// The order of the steps of a setup, and the values it takes from files. No device is touched here.

import type { Platform } from './case.ts';

export type Direction = 'up' | 'down';

export type SetupStep =
    | 'hold'
    | 'recover'
    | 'refuseExisting'
    | 'copyFiles'
    | 'startBrowser'
    | 'loadExtension'
    | 'writeExtensionId'
    | 'buildHost'
    | 'bundleHost'
    | 'checkSignature'
    | 'secondCopy'
    | 'keepRegistration'
    | 'register'
    | 'pair'
    | 'endProcesses'
    | 'restoreRegistration'
    | 'removeFolder'
    | 'emptyList';

const UP: Record<Platform, SetupStep[]> = {
    windows: ['buildHost', 'secondCopy', 'keepRegistration', 'register'],
    macos: ['buildHost', 'bundleHost', 'checkSignature', 'register'],
};

// Windows registers a host for the whole user; macOS keeps the manifest inside the test profile.
const DOWN: Record<Platform, SetupStep[]> = {
    windows: ['endProcesses', 'restoreRegistration'],
    macos: ['endProcesses'],
};

export function setupPlan(direction: Direction, platform: Platform): SetupStep[] {
    const first: SetupStep[] = ['hold', 'recover'];
    if (direction === 'down') return [...first, ...DOWN[platform], 'removeFolder', 'emptyList'];
    return [
        ...first,
        'refuseExisting',
        'copyFiles',
        'startBrowser',
        'loadExtension',
        'writeExtensionId',
        ...UP[platform],
        'pair',
    ];
}

/** The designated requirement that the rule of the macOS test app accepts. */
export function acceptedRequirement(rule: string): string {
    const found = /```text\n(identifier [\s\S]*?)```/.exec(rule);
    if (!found) throw new Error('the rule holds no accepted requirement');
    return found[1].trim().replace(/\s+/g, ' ');
}

/** The port that the browser opens on its computer: the far end of the tunnel. */
export function debugPort(tunnel: string[]): string {
    for (const word of tunnel) {
        const found = /^\d+:127\.0\.0\.1:(\d+)$/.exec(word);
        if (found) return found[1];
    }
    throw new Error('the tunnel names no debugging port');
}

export function withExtensionId(text: string, platform: Platform, id: string): string {
    const data = JSON.parse(text) as { computers: Record<string, Record<string, string>> };
    data.computers[platform].extensionId = id;
    return `${JSON.stringify(data, null, 4)}\n`;
}
