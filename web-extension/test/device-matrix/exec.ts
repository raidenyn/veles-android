// Runs a program. An error names the program and its exit code, never the arguments.

import { execFile } from 'node:child_process';

export type Exec = (
    argv: string[],
    options?: { input?: string; timeout?: number },
) => Promise<string>;

export const exec: Exec = ([program, ...args], options = {}) =>
    new Promise((resolve, reject) => {
        const child = execFile(
            program,
            args,
            { timeout: options.timeout ?? 60_000, maxBuffer: 16 * 1024 * 1024 },
            (error, stdout) => {
                if (!error) return resolve(stdout);
                reject(new Error(`${program} exited with ${error.code ?? error.signal}`));
            },
        );
        // A program may end before it reads its input; its exit code reports the outcome.
        child.stdin?.on('error', () => undefined);
        child.stdin?.end(options.input ?? '');
    });
