// What a run changed outside and must put back. The open opposites are written down before the
// change, so that the next run can do what a killed one left.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Step } from './case.ts';
import type { Undo } from './phone.ts';
import { stateFolder } from './rehearsal.ts';

export interface Journal {
    read(): Promise<Step[]>;
    write(open: Step[]): Promise<void>;
}

export function fileJournal(env: NodeJS.ProcessEnv, home: string, holdName: string): Journal {
    const folder = join(stateFolder(env, home), 'open');
    const file = join(folder, `${holdName}.json`);
    return {
        read: () =>
            readFile(file, 'utf8').then(
                (text) => JSON.parse(text) as Step[],
                (error: NodeJS.ErrnoException) => {
                    if (error.code === 'ENOENT') return [];
                    throw error;
                },
            ),
        write: async (open) => {
            await mkdir(folder, { recursive: true });
            await writeFile(`${file}.tmp`, JSON.stringify(open));
            await rename(`${file}.tmp`, file);
        },
    };
}

export type Place = 'phones and computer' | 'browser';

/** A step that needs the attached browser. */
export function placeOf(step: Step): Place {
    return step.do === 'browser' || step.do === 'pair' ? 'browser' : 'phones and computer';
}

interface Journals {
    a: Journal;
    b: Journal;
    computer: Journal;
}

const same = (one: Step, other: Step): boolean =>
    one.do === other.do &&
    one.action === other.action &&
    one.phone === other.phone &&
    one.value === other.value;

const nameOf = (step: Step): string => {
    const name = step.action ?? step.do;
    return step.phone ? `${name} on phone ${step.phone}` : name;
};

export class Opposites implements Undo {
    private readonly journals: Journals;
    private readonly act: (step: Step) => Promise<void>;
    /** The steps of this run, in the order they were added. */
    private added: Step[] = [];
    private restoring: Promise<string[]> | null = null;
    private writing: Promise<unknown> = Promise.resolve();

    constructor(journals: Journals, act: (step: Step) => Promise<void>) {
        this.journals = journals;
        this.act = act;
    }

    private journalOf(step: Step): Journal {
        const phone = placeOf(step) === 'phones and computer' && step.do === 'phone';
        return phone ? this.journals[step.phone ?? 'a'] : this.journals.computer;
    }

    /** One change of a journal at a time: a signal can ask while a step is being written. */
    private change(step: Step, edit: (open: Step[]) => Step[]): Promise<void> {
        const journal = this.journalOf(step);
        const next = this.writing.then(async () => journal.write(edit(await journal.read())));
        this.writing = next.catch(() => undefined);
        return next;
    }

    async add(step: Step): Promise<void> {
        if (!this.added.some((other) => same(other, step))) this.added.push(step);
        await this.change(step, (open) =>
            open.some((other) => same(other, step)) ? open : [...open, step],
        );
    }

    async done(step: Step): Promise<void> {
        this.added = this.added.filter((other) => !same(other, step));
        await this.change(step, (open) => open.filter((other) => !same(other, step)));
    }

    /** Does the steps, one after another; returns the names of those done and those left. */
    private async undo(steps: Step[]): Promise<{ done: string[]; left: string[] }> {
        const done: string[] = [];
        const left: string[] = [];
        for (const step of steps) {
            try {
                await this.act(step);
                await this.done(step);
                done.push(nameOf(step));
            } catch {
                left.push(nameOf(step));
            }
        }
        return { done, left };
    }

    /** Does what the last run left open there. */
    async recover(place: Place): Promise<{ done: string[]; left: string[] }> {
        const { a, b, computer } = this.journals;
        const open: Step[] = [];
        for (const journal of [a, b, computer]) {
            const steps = await journal.read();
            open.push(...steps.filter((step) => placeOf(step) === place).reverse());
        }
        return this.undo(open);
    }

    /** The changes of this run that are not put back, without those that `keep` takes. */
    open(keep: (step: Step) => boolean = () => false): Step[] {
        return this.added.filter((step) => !keep(step));
    }

    /** Reverse order; returns what could not be put back. A kept step stays open. */
    restore(keep?: (step: Step) => boolean): Promise<string[]> {
        this.restoring ??= this.undo(this.open(keep).reverse()).then(({ left }) => {
            this.restoring = null;
            return left;
        });
        return this.restoring;
    }
}

export function onSignals(
    process: Pick<NodeJS.Process, 'once' | 'off'>,
    end: () => Promise<void>,
): () => void {
    let ending = false;
    const handler = () => {
        if (ending) return;
        ending = true;
        void end();
    };
    process.once('SIGINT', handler);
    process.once('SIGTERM', handler);
    return () => {
        process.off('SIGINT', handler);
        process.off('SIGTERM', handler);
    };
}

/** Waits for the codes that are still being posted; names each phone where that failed. */
export async function settle(
    phones: Record<'a' | 'b', { settled(): Promise<void> }>,
): Promise<string[]> {
    const problems: string[] = [];
    for (const role of ['a', 'b'] as const) {
        await phones[role].settled().catch((error: Error) => {
            problems.push(`the codes of phone ${role}: ${error.message}`);
        });
    }
    return problems;
}
