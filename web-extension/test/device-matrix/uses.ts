// The files of the tool and the settings that one case uses: what its rehearsal depends on. The
// loader of `load.ts` notes what ran, so a file that this module does not name is found.

import { createHash } from 'node:crypto';
import { posix } from 'node:path';

import type { Case, Platform, Step } from './case.ts';
import { ALWAYS, scriptsOf } from './computer.ts';
import type { Config } from './config.ts';
import { PHONE_MODULES, STEP_MODULES } from './load.ts';

export interface Uses {
    modules: string[];
    scripts: string[];
}

/** The actions that put a phone action back. */
const OPPOSITES: Record<string, string[]> = {
    stopApp: ['startApp'],
    killProcess: ['startApp'],
    shareOff: ['shareOn'],
    lock: ['unlock'],
    revokePermission: ['grantPermission', 'startApp'],
    lifetime: ['lifetime'],
};

/** A click that changes something loads the module that can put it back. */
const CLICKS: Record<string, string> = {
    set_automatic_copy: STEP_MODULES.keepCopy,
    ask_remove: STEP_MODULES.pair,
};

const named = (table: Record<string, string>, name: string): string[] =>
    Object.hasOwn(table, name) ? [table[name]] : [];

function modulesOf(step: Step): string[] {
    if (step.do === 'click') return named(CLICKS, step.action ?? '');
    if (step.do !== 'phone') return named(STEP_MODULES, step.do);
    const action = step.action ?? '';
    const actions = [action, ...(Object.hasOwn(OPPOSITES, action) ? OPPOSITES[action] : [])];
    return actions.flatMap((name) => named(PHONE_MODULES, name));
}

function stepScripts(step: Step, platform: Platform): string[] {
    // The step asks what the clipboard holds through the script of the browser.
    if (step.do === 'clipboard') return scriptsOf('clearClipboard', platform);
    return step.do === 'computer' ? scriptsOf(step.action ?? '', platform) : [];
}

const unique = (values: string[]): string[] => [...new Set(values)].sort();

/** What the steps of a case and their opposites use on this platform. */
export function usesOf(test: Case, platform: Platform): Uses {
    const observer = test.times === true ? scriptsOf('observe', platform) : [];
    return {
        modules: unique(test.steps.flatMap(modulesOf)),
        scripts: unique([
            ...ALWAYS[platform],
            ...observer,
            ...test.steps.flatMap((step) => stepScripts(step, platform)),
        ]),
    };
}

/** The imports and re-exports of values; an import of types alone is no use of a file. */
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)[^'";]*?\sfrom\s+'(\.[^']+)'/gm;

/** The files that `entry` uses as values, directly or through others, and `entry` itself. */
export function closure(entry: string, read: (file: string) => string): string[] {
    const found = new Set<string>();
    const queue = [entry];
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
        if (found.has(file)) continue;
        found.add(file);
        const folder = posix.dirname(file);
        for (const [, path] of read(file).matchAll(IMPORT)) queue.push(posix.join(folder, path));
    }
    return [...found].sort();
}

/** `run.ts` and the host that `browser.ts` starts by its path, which no import shows. */
const CORE = ['run.ts', 'fake-host.ts'];

/** The core, the modules with their own imports and the scripts, by the SHA-256 of each. */
export function usedFiles(
    test: Case,
    platform: Platform,
    read: (file: string) => string,
): Record<string, string> {
    const { modules, scripts } = usesOf(test, platform);
    const code = [...CORE, ...modules].flatMap((entry) => closure(entry, read));
    return Object.fromEntries(
        unique([...code, ...scripts]).map((file) => [
            file,
            createHash('sha256').update(read(file)).digest('hex'),
        ]),
    );
}

/** What ran and is not in `usedFiles`. */
export function uncounted(used: Record<string, string>, ran: Iterable<string>): string[] {
    return [...ran].filter((file) => !Object.hasOwn(used, file));
}

/** The settings of this run as one text; those of the other computer are no part of it. */
export function usedConfig(config: Config, platform: Platform): string {
    const { phones, app, computers } = config;
    return JSON.stringify({ phones, app, computer: computers[platform] });
}
