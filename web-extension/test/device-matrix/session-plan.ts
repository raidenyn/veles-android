// Which cases of a session can follow one another on one connector page (design D4).

import type { Case, Step } from './case.ts';

/** The ordinary ending; compared field by field, `reason` aside. */
export const ENDING: readonly Omit<Step, 'reason'>[] = [
    { do: 'click', action: 'disconnect' },
    { do: 'phones', connected: 1 },
    { do: 'quiet', seconds: 5, none: ['connect'] },
    { do: 'click', action: 'disconnect' },
    { do: 'phones', connected: 0 },
    { do: 'quiet', seconds: 5, none: ['connect'] },
];

const startsAsUsual = ([first, second, third]: Step[]): boolean =>
    first?.do === 'open' &&
    second?.do === 'text' &&
    second.text === 'Connector ready.' &&
    third?.do === 'phones' &&
    third.connected === 2;

const fieldsOf = (step: Omit<Step, 'reason'>): string =>
    JSON.stringify(
        Object.entries(step)
            .filter(([name]) => name !== 'reason')
            .sort(([one], [other]) => one.localeCompare(other)),
    );

const endsAsUsual = (steps: Step[]): boolean => {
    const tail = steps.slice(-ENDING.length);
    if (tail.length < ENDING.length) return false;
    return ENDING.every((step, index) => fieldsOf(step) === fieldsOf(tail[index]));
};

/** Standard start and exactly this ending, no `times`, no `lock`: it can take over a page. */
export function linked(test: Case): boolean {
    if (test.times === true || test.steps.some((step) => step.action === 'lock')) return false;
    return startsAsUsual(test.steps) && endsAsUsual(test.steps);
}

/** The steps that leave the page as it was. */
const KEEPING = new Set(
    (
        'open click text event posted mark keepDevice screenshot phone computer phones code ' +
        'codeShown codeAbsent rowText phoneState expectState sample delay quiet tabs address ' +
        'expectAddress'
    ).split(' '),
);

/** The computer actions after which the next case finds the computer as it expects it. */
const KEEPING_ACTIONS = new Set(['killHost', 'radioOff', 'radioOn', 'hosts']);

/** Clicks that change what the extension stores. */
const CHANGING_CLICKS = new Set(['set_automatic_copy', 'ask_remove']);

function keeps(step: Step): boolean {
    if (!KEEPING.has(step.do)) return false;
    if (step.do === 'click') return !CHANGING_CLICKS.has(step.action ?? '');
    return step.do !== 'computer' || KEEPING_ACTIONS.has(step.action ?? '');
}

/** Linked, and every step leaves the page as the next case expects it. */
export function handsOn(test: Case): boolean {
    return linked(test) && test.steps.every(keeps);
}

/** `fresh` is there exactly when the case is not linked. */
export function freshProblems(name: string, test: Case): string[] {
    const says = typeof test.fresh === 'string' && test.fresh !== '';
    if (linked(test)) return says ? [`${name}: it is linked, so it must not say "fresh"`] : [];
    return says ? [] : [`${name}: it is not linked, so it must say why in "fresh"`];
}

export type Start = 'fresh' | 'linked';

/** For each case whether it may take over from the one before, if that passes. */
export function plan(tests: Case[]): Start[] {
    return tests.map((test, index) =>
        index > 0 && handsOn(tests[index - 1]) && linked(test) ? 'linked' : 'fresh',
    );
}
