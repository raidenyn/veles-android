// What a run writes. A rehearsal writes its two files and nothing that could pass for evidence.

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import type { Case } from './case.ts';
import { judge, redact, verdict } from './judge.ts';
import type { Run } from './steps.ts';

const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

/** Every file of the tool, by the SHA-256 of its content; tests and cases are not the tool. */
export async function sources(folder: string): Promise<Record<string, string>> {
    const entries = await readdir(folder, { recursive: true, withFileTypes: true });
    const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
        .filter((name) => !name.endsWith('.test.ts') && !name.startsWith('cases/'))
        .sort();
    const hashes: Record<string, string> = {};
    for (const name of files) hashes[name] = sha256(await readFile(join(folder, name)));
    return hashes;
}

const lines = (run: Run): string =>
    redact(run.entries, [...run.secrets])
        .map((entry) => JSON.stringify(entry))
        .join('\n');

/** The seconds of the quiet windows as the log has them. */
function windows(run: Run): unknown[] {
    return run.entries
        .map((entry) => entry.data)
        .filter((data) => typeof data === 'object' && data !== null && 'quiet' in data);
}

export interface Outcome {
    output: string;
    tap: boolean;
    test: Case;
    seconds: number;
    notRestored: string[];
    /** What else makes the run not clean. */
    problems: string[];
    /** The case handed its page on: its record is not clean before the ending of the chain. */
    handed?: boolean;
}

/** Writes the record of a case that handed its page on again, when its ending has run. */
export async function settleJudgement(
    output: string,
    own: boolean,
    ending: { in: string; clean: boolean },
): Promise<void> {
    const path = join(output, 'judgement.json');
    const text = await readFile(path, 'utf8').catch(() => null);
    if (text === null) return;
    const record = JSON.parse(text) as object;
    const settled = { ...record, clean: own && ending.clean, ending };
    await writeFile(path, `${JSON.stringify(settled, null, 4)}\n`);
}

export async function storeRun(run: Run, outcome: Outcome): Promise<boolean> {
    const { output, tap, test, seconds, notRestored, problems } = outcome;
    await writeFile(join(output, 'log.jsonl'), `${lines(run)}\n`);
    const whole = run.completed && notRestored.length === 0 && problems.length === 0;
    if (!tap) return whole;
    const judgement = judge(run.entries);
    const facts = {
        completed: run.completed,
        ports: run.portCount,
        expectsNoPort: test.noPort === true,
    };
    const clean = verdict(judgement, facts) && whole;
    const raw = run.entries.map((entry) => JSON.stringify(entry)).join('\n');
    const result = {
        clean: clean && !outcome.handed,
        ...(outcome.handed ? { ending: { in: null } } : {}),
        ...facts,
        judgement,
        rawLog: sha256(raw),
        sources: await sources(import.meta.dirname),
        seconds,
        quiet: windows(run),
        notRestored,
        problems,
    };
    await writeFile(join(output, 'judgement.json'), `${JSON.stringify(result, null, 4)}\n`);
    return clean;
}

export async function storeRehearsal(
    run: Run,
    output: string,
    passed: boolean,
    notRestored: string[],
): Promise<object> {
    const record = {
        evidence: false,
        passed,
        steps: run.durations,
        notJudged: run.unjudged,
        notRestored,
    };
    await writeFile(join(output, 'rehearsal.json'), `${JSON.stringify(record, null, 4)}\n`);
    await writeFile(join(output, 'rehearsal-log.jsonl'), `${lines(run)}\n`);
    return record;
}

/** What may be printed: ids and codes of this run are replaced. */
export function withoutSecrets(text: string, secrets: Iterable<string>): string {
    // Long ids are hidden even when no list names them; the longest secret goes first.
    let shown = text.replace(/\b[0-9a-f]{32,}\b/gi, '[redacted]');
    for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
        if (secret !== '') shown = shown.replaceAll(secret, '[redacted]');
    }
    return shown;
}
