import { describe, expect, it } from 'vitest';

import { changedFiles, report } from './affected-cli.ts';
import type { Affected, Expected } from './affected.ts';

const SERVER = 'android/app/src/main/java/me/nagaev/veles/sharing/SharingGattServer.kt';

describe('changedFiles', () => {
    const git =
        (outputs: Record<string, string>, calls: string[][] = []) =>
        (...args: string[]) => {
            calls.push(args);
            const out = outputs[args[0]];
            if (out === undefined) throw new Error('git failed');
            return out;
        };

    it('takes the changes since the merge base and the untracked files', () => {
        const calls: string[][] = [];
        const found = changedFiles(
            git(
                {
                    'merge-base': 'abc\n',
                    // A move is both its places.
                    diff: 'old/a file.kt\0new/a file.kt\0b.ts\0',
                    'ls-files': 'b.ts\0c.ts\0',
                },
                calls,
            ),
            'master',
        );
        expect(found).toEqual(['b.ts', 'c.ts', 'new/a file.kt', 'old/a file.kt']);
        expect(calls).toEqual([
            ['merge-base', 'master', 'HEAD'],
            ['diff', '--name-only', '--no-renames', '-z', 'abc'],
            ['ls-files', '--others', '--exclude-standard', '-z'],
        ]);
    });

    it('names a base that is no commit', () => {
        expect(() => changedFiles(git({}), 'nope')).toThrow('no such commit: nope');
    });

    it('does not give git an option for a base', () => {
        const calls: string[][] = [];
        expect(() => changedFiles(git({}, calls), '--all')).toThrow('no such commit: --all');
        expect(calls).toEqual([]);
    });
});

describe('report', () => {
    const result: Affected = {
        files: [{ file: SERVER, topics: ['phone-link'] }],
        runs: [{ platform: 'windows', cases: ['smoke', 'stop-app', 'delivery'] }],
        covered: ['force-stop', 'one-phone-fails'],
        failing: [],
        notes: [],
    };
    const times: Expected = {
        cases: [
            { name: 'smoke', seconds: 45, estimate: false },
            { name: 'stop-app', seconds: 139, estimate: false },
            { name: 'delivery', seconds: 11, estimate: false },
        ],
        total: 195,
        rehearsals: 55,
    };
    const COMMAND =
        'npm run device-matrix -- test/device-matrix/cases/smoke.json ' +
        'test/device-matrix/cases/stop-app.json test/device-matrix/cases/delivery.json ' +
        '<output folder> --computer windows';

    it('prints the files, the cases, their times and the command', () => {
        expect(report(result, [times], [])).toBe(
            [
                'Changed files of the contract:',
                `  ${SERVER}: phone-link`,
                'Covered by automated tests, not chosen: force-stop, one-phone-fails',
                'Run on windows, about 195 s, and about 55 s more for rehearsals:',
                '  smoke 45 s',
                '  stop-app 139 s',
                '  delivery 11 s',
                COMMAND,
            ].join('\n'),
        );
    });

    it('says when nothing is affected', () => {
        const nothing: Affected = { files: [], runs: [], covered: [], failing: [], notes: [] };
        expect(report(nothing, [], ['gone/*'])).toBe(
            [
                'The change does not touch the contract with real devices: no device case is affected.',
                'warning: no file matches gone/* in areas.json',
            ].join('\n'),
        );
    });

    it('names what fails today, the notes, a long run and an estimate', () => {
        const long: Expected = {
            cases: [{ name: 'smoke', seconds: 301, estimate: true }],
            total: 301,
            rehearsals: 0,
        };
        const text = report(
            {
                ...result,
                runs: [{ platform: 'macos', cases: ['smoke'] }],
                covered: [],
                failing: [{ name: 'other-fails', issues: [267] }],
                notes: ['check by hand'],
            },
            [long],
            [],
        );
        expect(text.split('\n').slice(2)).toEqual([
            'Fails today, not in the run: other-fails (issue 267)',
            'note: check by hand',
            'Run on macos, about 301 s:',
            '  smoke 301 s (estimate)',
            'This is more than 5 minutes: say so in the pull request.',
            'npm run device-matrix -- test/device-matrix/cases/smoke.json <output folder> --computer macos',
        ]);
    });
});
