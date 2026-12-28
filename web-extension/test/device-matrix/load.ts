// The one place that loads a module of the tool while a case runs, and the record of what a case
// used. A rehearsal depends on the used files, so every use goes through here.

/** The step modules, by path from the tool's folder. */
export type ModulePath = `steps/${string}.ts` | `phone-actions/${string}.ts`;

/** What one case used. The computer notes its scripts in the same record. */
export class Usage {
    private readonly used = new Set<string>();

    note(file: string): void {
        this.used.add(file);
    }

    /** Forgets everything: called for each case, after the recovery of a killed run. */
    begin(): void {
        this.used.clear();
    }

    files(): string[] {
        return [...this.used].sort();
    }
}

export class Loader {
    private readonly usage: Usage;

    constructor(usage: Usage) {
        this.usage = usage;
    }

    /** Notes every call, also when the module is loaded already. */
    async module<T>(path: ModulePath): Promise<T> {
        this.usage.note(path);
        return (await import(`./${path}`)) as T;
    }
}

const from = (path: ModulePath, ...names: string[]): [string, ModulePath][] =>
    names.map((name) => [name, path]);

/** Which module has a phone action. */
export const PHONE_MODULES: Record<string, ModulePath> = Object.fromEntries([
    ...from('phone-actions/sharing.ts', 'shareOn', 'shareOff'),
    ...from('phone-actions/app.ts', 'stopApp', 'startApp', 'killProcess'),
    ...from('phone-actions/lock.ts', 'lock', 'unlock'),
    ...from('phone-actions/permission.ts', 'revokePermission', 'grantPermission'),
    ...from('phone-actions/burst.ts', 'burst'),
    ...from('phone-actions/lifetime.ts', 'lifetime'),
]);

/** Which module has a step, an opposite in the browser, or `keepCopy` before a click. */
export const STEP_MODULES: Record<string, ModulePath> = Object.fromEntries([
    ...from(
        'steps/codes.ts',
        'code',
        'codeShown',
        'codeAbsent',
        'copyCode',
        'clipboard',
        'keepCopy',
        'copyOff',
    ),
    ...from(
        'steps/peers.ts',
        'pair',
        'keepDevice',
        'debugConnect',
        'removeDebugPeer',
        'setHint',
        'shareHint',
        'address',
        'expectAddress',
        'damageStore',
        'restoreStore',
        'dropPeer',
    ),
    ...from('steps/state.ts', 'phoneState', 'expectState', 'sample'),
    ...from('steps/browser.ts', 'toolbar', 'tabs', 'stopWorkers', 'screenshot', 'control'),
]);
