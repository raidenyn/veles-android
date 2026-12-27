import { describe, expect, it } from 'vitest';

import { start } from './computer.ts';

async function lines(argv: string[], input: string): Promise<string[]> {
    const running = start(argv, input);
    const found: string[] = [];
    for await (const line of running.lines) found.push(line);
    return found;
}

describe('start', () => {
    it('gives the lines of a program that reads its input', async () => {
        expect(await lines(['cat'], 'one\ntwo\n')).toEqual(['one', 'two']);
    });

    it('ends quietly when a program does not read its input', async () => {
        expect(await lines(['sh', '-c', 'exit 3'], 'x'.repeat(8 * 1024 * 1024))).toEqual([]);
    });
});
