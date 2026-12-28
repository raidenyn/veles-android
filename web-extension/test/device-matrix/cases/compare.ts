// What a converted case lost against the old one: a check, an action, the order, or waiting time.

import type { Case, Platform, Step } from '../case.ts';

export interface OldPause {
    seconds: number;
    /** What the script did at this pause; each one must be a step of the new case. */
    steps: Partial<Step>[];
    disturbs: boolean;
}

export interface Replaced {
    /** The number of the step in the old file, from 1. */
    at: number;
    state: string;
    reason: string;
    /** For a click: the button that the new case takes instead. */
    as?: string;
}

export interface Old {
    platform: Platform;
    /** The old case began after something was already disturbed. */
    disturbed: boolean;
    replaced: Replaced[];
}

const COMPARED = [
    'action',
    'row',
    'text',
    'name',
    'type',
    'port',
    'oldPort',
    'events',
    'target',
    'device',
    'value',
    'phone',
    'holds',
    'seconds',
] as const;

/** The waits that a posted code replaces, whatever the case does. */
const POSTS = new Set(['send_a', 'send_b']);

const DISTURBING_CLICKS = new Set(['disconnect', 'shutdown', 'retry']);

/** The form of a made-up address, as seen from the platform of the old file. */
function form(step: Partial<Step>, platform: Platform): string {
    return (step.shape ?? platform) === platform ? 'own' : 'other';
}

function rowOf(step: Partial<Step>): unknown {
    const zeroIsA = step.do === 'setHint' || step.do === 'keepDevice';
    return zeroIsA && step.row === 0 ? 'a' : step.row;
}

function same(need: Partial<Step>, step: Step, how: { platform: Platform; anyRow: boolean }) {
    if (need.do !== step.do) return false;
    if (need.do === 'setHint' && form(need, how.platform) !== form(step, how.platform)) {
        return false;
    }
    return COMPARED.every((key) => {
        if (need[key] === undefined || (key === 'row' && how.anyRow)) return true;
        const value = (of: Partial<Step>) => JSON.stringify(key === 'row' ? rowOf(of) : of[key]);
        return value(need) === value(step);
    });
}

interface Place {
    time: number;
    moments: Map<string, number>;
}

/** Time passes in a place by its fixed waits; a wait from elsewhere counts nothing. */
function walk(place: Place, step: Step): Place {
    if (step.do === 'mark') place.moments.set(step.text ?? '', place.time);
    if (step.do === 'event' && step.type === 'ready') place.moments.set('ready', place.time);
    if (step.do !== 'delay' && step.do !== 'quiet') return place;
    const seconds = step.seconds ?? 0;
    if (step.since === undefined) place.time += seconds;
    else {
        const moment = place.moments.get(step.since);
        if (moment !== undefined) place.time = Math.max(place.time, moment + seconds);
    }
    return place;
}

/** The comparison of one old case with a new one, step by step. */
class Comparison {
    readonly problems: string[] = [];
    private readonly steps: Step[];
    private readonly old: Old;
    private cursor = 0;
    /** The new step that opens the present place. */
    private from = 0;
    private owed = 0;
    private disturbed: boolean;

    constructor(after: Case, old: Old) {
        this.steps = after.steps;
        this.old = old;
        this.disturbed = old.disturbed;
    }

    /** Finds the next step of the new case and settles the time owed before it. */
    private anchor(need: Partial<Step>, at: number, anyRow = false): void {
        const how = { platform: this.old.platform, anyRow };
        const found = this.steps.findIndex((s, i) => i >= this.cursor && same(need, s, how));
        if (found < 0) {
            const what = `${need.do} ${need.action ?? need.name ?? need.type ?? need.text ?? ''}`;
            this.problems.push(`old step ${at}: "${what.trim()}" is not there, or out of order`);
            return;
        }
        this.settle(found, at);
        this.from = found;
        this.cursor = found + 1;
    }

    private settle(to: number, at: number): void {
        const place = this.steps
            .slice(this.from, to)
            .reduce(walk, { time: 0, moments: new Map<string, number>() });
        if (place.time < this.owed) {
            this.problems.push(
                `before old step ${at}: ${this.owed} s were waited, the new case waits ${place.time} s`,
            );
        }
        this.owed = 0;
    }

    pause(pause: OldPause, step: Step, at: number, replaced: boolean): void {
        for (const need of pause.steps) this.anchor(need, at);
        this.disturbed ||= pause.disturbs;
        if (this.disturbed && !replaced && !POSTS.has(step.text ?? '')) this.owed += pause.seconds;
    }

    step(step: Step, at: number, replaced: Replaced | undefined): void {
        const need = replaced?.as ? { ...step, action: replaced.as } : step;
        this.anchor(need, at, replaced !== undefined);
        this.disturbed ||= this.disturbs(step);
    }

    private disturbs(step: Step): boolean {
        if (step.do === 'closeTab') return true;
        if (step.do === 'control') return step.name === 'closePort';
        if (step.do === 'click') return DISTURBING_CLICKS.has(step.action ?? '');
        return step.do === 'setHint' && form(step, this.old.platform) === 'other';
    }

    end(at: number): void {
        this.settle(this.steps.length, at);
    }
}

export function lostSteps(
    before: Case,
    after: Case,
    pauses: Record<string, OldPause>,
    old: Old,
): string[] {
    const comparison = new Comparison(after, old);
    const replaced = new Map(old.replaced.map((entry) => [entry.at, entry]));
    for (const [index, step] of before.steps.entries()) {
        const entry = replaced.get(index + 1);
        if (step.do !== 'pause') {
            comparison.step(step, index + 1, entry);
            continue;
        }
        const name = step.text ?? '';
        if (!Object.hasOwn(pauses, name)) {
            comparison.problems.push(`old step ${index + 1}: unknown pause "${name}"`);
            continue;
        }
        comparison.pause(pauses[name], step, index + 1, entry !== undefined);
    }
    comparison.end(before.steps.length + 1);
    const traced = before.steps.some((s) => s.do === 'pause' && s.text === 'trace_on');
    return [
        ...comparison.problems,
        ...(traced && !after.times ? ['the old case recorded traces; "times" is not set'] : []),
        ...old.replaced
            .filter((entry) => entry.reason.trim() === '')
            .map((entry) => `replaced step ${entry.at} has no reason`),
    ];
}
