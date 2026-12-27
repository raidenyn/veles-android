// The driver of the device matrix: it runs one case against the unmodified built extension and
// writes what crossed the port, redacted. Raw messages stay in its memory. Test tool, not product
// code. Usage: see README.md.

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { attach, launch } from './browser.ts';
import { judge, redact, verdict } from './judge.ts';
import { Run, type Case, type Options, type Step } from './steps.ts';

const HERE = import.meta.dirname;

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

async function store(run: Run, options: Options, test: Case): Promise<boolean> {
    const raw = run.entries.map((entry) => JSON.stringify(entry)).join('\n');
    const stored = redact(run.entries, [...run.secrets]);
    const lines = stored.map((entry) => JSON.stringify(entry));
    await writeFile(join(options.output, 'log.jsonl'), `${lines.join('\n')}\n`);
    if (!options.tap) return run.completed;
    const judgement = judge(run.entries);
    const sources: Record<string, string> = {};
    for (const file of [
        'tap.ts',
        'judge.ts',
        'page.ts',
        'picture.ts',
        'browser.ts',
        'steps.ts',
        'run.ts',
    ]) {
        sources[file] = sha256(await readFile(join(HERE, file)));
    }
    const facts = {
        completed: run.completed,
        ports: run.portCount,
        expectsNoPort: test.noPort === true,
    };
    const clean = verdict(judgement, facts);
    const result = { clean, ...facts, judgement, rawLog: sha256(raw), sources };
    await writeFile(join(options.output, 'judgement.json'), `${JSON.stringify(result, null, 4)}\n`);
    return clean;
}

async function drive(run: Run, steps: Step[]): Promise<void> {
    let reading = true;
    // Five times a second, while the steps run.
    const reader = (async () => {
        while (reading) {
            await run.readPage();
            await delay(200);
        }
    })();
    try {
        await run.steps(steps);
    } finally {
        await run.readPage();
        reading = false;
        await reader;
    }
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const [casePath, output] = args.filter((arg) => !arg.startsWith('--'));
    if (casePath === undefined || output === undefined) {
        throw new Error('usage: run.ts <case.json> <output folder> [--fake-host] [--no-tap]');
    }
    const options: Options = {
        output,
        tap: !args.includes('--no-tap'),
        fakeHost: args.includes('--fake-host'),
    };
    const test = JSON.parse(await readFile(casePath, 'utf8')) as Case;
    await mkdir(output, { recursive: true });
    const endpoint = process.env.VELES_BROWSER_CDP;
    const browser =
        endpoint === undefined ? await launch(options.fakeHost) : await attach(endpoint);
    const run = new Run(browser, options);
    for (const secret of test.secrets ?? []) run.secrets.add(secret);
    let clean = false;
    try {
        await run.prepare();
        await drive(run, test.steps);
    } finally {
        await run.cleanUp();
        await browser.close();
        clean = await store(run, options, test);
    }
    console.log(clean ? 'clean' : 'NOT clean: see judgement.json');
    if (!clean) process.exitCode = 1;
}

await main();
