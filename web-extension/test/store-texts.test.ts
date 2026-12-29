import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildExtensionManifest } from '../src/manifest';

const page = readFileSync(
    resolve(import.meta.dirname, '../../docs/dev/chrome-web-store.mdx'),
    'utf8',
);
const HEADER = '| Permission | Why the extension needs it |';

/** The names of the rows of the permission table. */
function permissionsOf(text: string): string[] {
    const lines = text.split('\n');
    const start = lines.indexOf(HEADER);
    const names: string[] = [];
    for (const line of lines.slice(start + 2)) {
        if (start < 0 || !line.startsWith('|')) break;
        names.push(/^\| `([^`]+)` \|/.exec(line)?.[1] ?? line);
    }
    return names;
}

/** What differs between the table and the manifest, by permission name. */
function permissionProblems(text: string, permissions: string[]): string[] {
    const listed = permissionsOf(text);
    return [
        ...permissions.filter((name) => !listed.includes(name)).map((name) => `no row: ${name}`),
        ...listed.filter((name) => !permissions.includes(name)).map((name) => `extra row: ${name}`),
    ];
}

describe('Chrome Web Store texts', () => {
    const permissions = buildExtensionManifest().permissions ?? [];

    it('has one row for each permission of the manifest and no other', () => {
        expect(permissionsOf(page).sort()).toEqual([...permissions].sort());
    });

    it('reports a removed and an added row by name', () => {
        const removed = page.replace(/^\| `alarms` \|.*\n/m, '');
        expect(permissionProblems(removed, permissions)).toEqual(['no row: alarms']);
        const added = page.replace(HEADER + '\n|---|---|\n', '$&| `tabs` | none |\n');
        expect(permissionProblems(added, permissions)).toEqual(['extra row: tabs']);
    });

    it('has the sections that the store asks for', () => {
        for (const heading of ['Purpose', 'Permissions', 'Data', 'Remote code']) {
            expect(page).toContain(`\n## ${heading}\n`);
        }
    });
});
