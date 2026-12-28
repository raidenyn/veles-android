// The cases of one call: the arguments, and every problem of every case before a device is touched.

import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { checkCase, type Case, type Platform } from './case.ts';
import type { Options } from './steps.ts';
import type { CaseEntry } from './session.ts';

export const USAGE =
    'usage: run.ts <case.json>... <output folder> [--computer windows|macos] [--rehearse] ' +
    '[--fake-host] [--no-tap]';

export interface Arguments extends Options {
    casePaths: string[];
    computer: Platform | null;
    /** The call without `--rehearse`, and its options alone. */
    command: string;
    flags: string[];
}

export function parse(args: string[]): Arguments {
    const at = args.indexOf('--computer');
    const computer = at < 0 ? null : (args[at + 1] as Platform);
    if (computer !== null && computer !== 'windows' && computer !== 'macos') throw new Error(USAGE);
    const rest = args.filter((_, index) => at < 0 || (index !== at && index !== at + 1));
    const paths = rest.filter((arg) => !arg.startsWith('--'));
    const output = paths.pop();
    if (output === undefined || paths.length === 0) throw new Error(USAGE);
    return {
        casePaths: paths,
        output,
        computer,
        tap: !args.includes('--no-tap'),
        fakeHost: args.includes('--fake-host'),
        rehearsal: args.includes('--rehearse'),
        command: `npm run device-matrix -- ${args.filter((a) => a !== '--rehearse').join(' ')}`,
        flags: args.filter(
            (a, i) => a !== '--rehearse' && (a.startsWith('--') || (at >= 0 && i === at + 1)),
        ),
    };
}

export interface Listed extends CaseEntry {
    text: string;
}

/** Where a case writes: the folder itself for one case, a folder of its name for several. */
export const folderOf = (options: Arguments, name: string): string =>
    options.casePaths.length === 1 ? options.output : join(options.output, name);

async function readOne(path: string, options: Arguments): Promise<Listed | string[]> {
    // The reason would quote the path, which can hold a user's name.
    const text = await readFile(path, 'utf8').catch(() => null);
    if (text === null) return ['the case file cannot be read'];
    let test: Case;
    try {
        test = JSON.parse(text) as Case;
    } catch {
        // The parser's message would quote from the file.
        return ['the case file is not valid JSON'];
    }
    const problems = checkCase(test, options.computer, { tap: options.tap });
    if (problems.length > 0) return problems;
    return { name: basename(path, '.json'), path, test, text };
}

/** Every case of the call, or the problems of all of them. */
export async function readCases(
    options: Arguments,
): Promise<{ cases: Listed[]; problems: string[] }> {
    const cases: Listed[] = [];
    const problems: string[] = [];
    const names = options.casePaths.map((path) => basename(path, '.json'));
    for (const name of new Set(names.filter((one, index) => names.indexOf(one) !== index))) {
        problems.push(`two cases are named "${name}"`);
    }
    for (const [index, path] of options.casePaths.entries()) {
        const found = await readOne(path, options);
        if (!Array.isArray(found)) cases.push(found);
        else problems.push(...found.map((p) => (names.length > 1 ? `${names[index]}: ${p}` : p)));
    }
    return { cases, problems };
}
