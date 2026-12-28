// Which setup a rehearsal ran with, where a passed one is kept, and whether a long run may start.

import { createHash } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { LONG_RUN_SECONDS } from './case.ts';

export interface IdentityParts {
    caseText: string;
    platform: string;
    tap: boolean;
    tool: Record<string, string>;
    config: string;
    phones: Record<string, string>;
    browser: string;
    extension: Record<string, string>;
    host: string;
}

const sorted = (_key: string, value: unknown): unknown =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => x.localeCompare(y)))
        : value;

export function identity(parts: IdentityParts): string {
    return createHash('sha256').update(JSON.stringify(parts, sorted)).digest('hex');
}

export interface Store {
    has(id: string): Promise<boolean>;
    add(id: string, record: object): Promise<void>;
}

export const stateFolder = (env: NodeJS.ProcessEnv, home: string): string =>
    join(env.XDG_STATE_HOME ?? join(home, '.local', 'state'), 'veles-device-matrix');

export function fileStore(env: NodeJS.ProcessEnv, home: string): Store {
    const folder = join(stateFolder(env, home), 'rehearsals');
    const file = (id: string) => join(folder, `${id}.json`);
    return {
        has: (id) =>
            access(file(id)).then(
                () => true,
                () => false,
            ),
        add: async (id, record) => {
            await mkdir(folder, { recursive: true });
            await writeFile(file(id), JSON.stringify(record, null, 2));
        },
    };
}

/** The refusal of a run, or null. */
export function mayRun(options: {
    seconds: number;
    fakeHost: boolean;
    /** Real phones and a real Chrome take part, whatever host answers them. */
    realDevices: boolean;
    known: boolean;
    command: string;
}): string | null {
    const { seconds, fakeHost, realDevices, known, command } = options;
    if ((fakeHost && !realDevices) || known || seconds < LONG_RUN_SECONDS) return null;
    return `this run has long fixed waits and no passed rehearsal of this setup; run: ${command} --rehearse`;
}
