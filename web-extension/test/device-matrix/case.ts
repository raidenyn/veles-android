// The types of a case and the check that runs before any device is touched. No Playwright, no clock.

import type { Selection } from './judge.ts';
import { MAX_TIMEOUT } from './waits.ts';

export type Platform = 'windows' | 'macos';
export type PhoneRole = 'a' | 'b';
export type StateField = 'process' | 'bank' | 'local' | 'codes' | 'session';

export interface Step {
    do: string;
    action?: string;
    row?: number | PhoneRole;
    text?: string;
    name?: string;
    type?: string;
    port?: number;
    shape?: Platform | 'other';
    device?: string;
    events?: Selection;
    target?: 'old' | 'current';
    oldPort?: number;
    timeout?: number;
    phone?: PhoneRole;
    value?: string;
    connected?: number;
    count?: number;
    seconds?: number;
    wait?: boolean;
    fail?: boolean;
    holds?: boolean;
    pull?: boolean;
    same?: StateField[];
    other?: StateField[];
    reason?: string;
    none?: string[];
    since?: string;
    needsTime?: boolean;
}

export interface Case {
    steps: Step[];
    /** Texts that must not be stored, beside the ones the driver sees itself. */
    secrets?: string[];
    /** The case opens no port on purpose. */
    noPort?: boolean;
    platforms?: Platform[];
    /** Why the case cannot take over the page of the case before it. */
    fresh?: string;
    /** Record the times of the ending: clocks, traces and the host observer. */
    times?: boolean;
    from?: string | string[];
    checks?: string[];
}

export const PHONE_ACTIONS: Record<string, { reads: boolean }> = Object.fromEntries(
    [
        'shareOn',
        'shareOff',
        'stopApp',
        'startApp',
        'killProcess',
        'burst',
        'lock',
        'unlock',
        'revokePermission',
        'grantPermission',
        'lifetime',
    ].map((action) => [action, { reads: false }]),
);

const BOTH: readonly Platform[] = ['windows', 'macos'];
const onBoth = (actions: string[]) =>
    actions.map((action) => [action, { reads: action === 'hosts', platforms: BOTH }] as const);

export const COMPUTER_ACTIONS: Record<string, { reads: boolean; platforms: readonly Platform[] }> =
    {
        ...Object.fromEntries(
            onBoth([
                'observe',
                'killHost',
                'closeBrowser',
                'startBrowser',
                'removeHost',
                'replaceHost',
                'restoreHost',
                'radioOff',
                'radioOn',
                'clickToolbar',
                'clearClipboard',
                'restoreClipboard',
                'hosts',
                'replacedHosts',
            ]),
        ),
        holdService: { reads: false, platforms: ['windows'] },
        releaseService: { reads: false, platforms: ['windows'] },
    };

export const LONG_RUN_SECONDS = 60;

type Kind =
    | 'string'
    | 'number'
    | 'boolean'
    | 'role'
    | 'row'
    | 'strings'
    | 'fields'
    | 'messages'
    | 'shape'
    | 'events'
    | 'target'
    | 'steps'
    | 'platforms'
    | 'texts';

const FIELDS: Record<string, Kind> = {
    action: 'string',
    row: 'row',
    text: 'string',
    name: 'string',
    type: 'string',
    port: 'number',
    shape: 'shape',
    device: 'string',
    events: 'events',
    target: 'target',
    oldPort: 'number',
    timeout: 'number',
    phone: 'role',
    value: 'string',
    connected: 'number',
    count: 'number',
    seconds: 'number',
    wait: 'boolean',
    fail: 'boolean',
    holds: 'boolean',
    pull: 'boolean',
    same: 'fields',
    other: 'fields',
    reason: 'string',
    none: 'messages',
    since: 'string',
    needsTime: 'boolean',
};

const CASE_FIELDS: Record<string, Kind> = {
    steps: 'steps',
    secrets: 'strings',
    noPort: 'boolean',
    platforms: 'platforms',
    times: 'boolean',
    from: 'texts',
    checks: 'strings',
    fresh: 'string',
};

const isRole = (value: unknown): boolean => value === 'a' || value === 'b';

const isListOf = (value: unknown, known: string[]): boolean =>
    Array.isArray(value) && value.length > 0 && value.every((item) => known.includes(item));

const isObject = (value: unknown): boolean =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isTexts = (value: unknown): boolean =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');

const KINDS: Record<Kind, (value: unknown) => boolean> = {
    string: (value) => typeof value === 'string',
    number: (value) => typeof value === 'number' && Number.isFinite(value),
    boolean: (value) => typeof value === 'boolean',
    role: isRole,
    row: (value) => isRole(value) || (Number.isInteger(value) && (value as number) >= 0),
    strings: isTexts,
    fields: (value) => isListOf(value, ['process', 'bank', 'local', 'codes', 'session']),
    messages: (value) =>
        isListOf(value, ['hello', 'start_scan', 'stop_scan', 'connect', 'send', 'disconnect']) ||
        isListOf(value, ['shutdown']),
    shape: (value) => value === 'windows' || value === 'macos' || value === 'other',
    events: (value) => value === 'all' || Array.isArray(value),
    target: (value) => value === 'old' || value === 'current',
    steps: (value) => Array.isArray(value) && value.length > 0 && value.every(isObject),
    platforms: (value) => isListOf(value, ['windows', 'macos']),
    texts: (value) => typeof value === 'string' || isTexts(value),
};

interface Shape {
    required: string[];
    optional: string[];
}

const words = (text: string): string[] => (text === '' ? [] : text.split(' '));
const shape = (required: string, optional = ''): Shape => ({
    required: words(required),
    optional: words(optional),
});

/** Every step name with its fields. `run.ts` takes its commands from the same names. */
export const STEPS: Record<string, Shape> = {
    open: shape(''),
    newTab: shape(''),
    closeTab: shape(''),
    click: shape('action', 'row'),
    text: shape('text', 'timeout needsTime'),
    event: shape('type', 'port timeout'),
    posted: shape('type', 'port timeout'),
    control: shape('name', 'oldPort events target'),
    stopWorkers: shape(''),
    screenshot: shape('name'),
    pause: shape('', 'text'),
    mark: shape('text'),
    keepDevice: shape('', 'name row'),
    debugConnect: shape('', 'device'),
    removeDebugPeer: shape('', 'row'),
    setHint: shape('', 'row shape'),
    phone: shape('phone action', 'value'),
    computer: shape('action', 'value timeout needsTime'),
    phones: shape('', 'connected row timeout needsTime'),
    code: shape('phone', 'name wait timeout'),
    codeShown: shape('', 'name timeout needsTime'),
    codeAbsent: shape('', 'name timeout needsTime'),
    copyCode: shape('', 'name fail'),
    clipboard: shape('', 'name holds'),
    rowText: shape('row text', 'timeout needsTime'),
    pair: shape('phone'),
    phoneState: shape('phone name'),
    expectState: shape('phone name', 'same other'),
    sample: shape('phone text', 'name pull needsTime'),
    delay: shape('seconds reason', 'since'),
    quiet: shape('seconds reason', 'none since'),
    damageStore: shape('', 'count'),
    shareHint: shape('', 'count'),
    toolbar: shape('', 'count'),
    tabs: shape('', 'count'),
    address: shape('name', 'row'),
    expectAddress: shape('name', 'row holds'),
};

const READS = new Set(['text', 'rowText', 'phones', 'codeShown', 'codeAbsent', 'sample']);

function fieldProblems(step: Step, form: Shape): string[] {
    const data = step as unknown as Record<string, unknown>;
    const allowed = new Set(['do', ...form.required, ...form.optional]);
    const missing = form.required.filter((field) => data[field] === undefined);
    const wrong = Object.keys(data).flatMap((field) => {
        if (field === 'do' || data[field] === undefined) return [];
        if (!allowed.has(field)) return [`unknown field "${field}"`];
        const kind = FIELDS[field];
        return KINDS[kind](data[field]) ? [] : [`"${field}" must be a valid ${kind}`];
    });
    return [...missing.map((field) => `missing field "${field}"`), ...wrong];
}

function phoneProblems(action: string, value: unknown): string[] {
    if (!Object.hasOwn(PHONE_ACTIONS, action)) return [`unknown action "${action}"`];
    const seconds = Number(value);
    const whole = Number.isInteger(seconds) && seconds >= 5 && seconds <= 600;
    return action !== 'lifetime' || whole ? [] : ['"value" must be whole seconds, 5 to 600'];
}

function actionProblems(step: Step, platform: Platform | null): string[] {
    if (step.do !== 'phone' && step.do !== 'computer') return [];
    const action = String(step.action);
    if (step.do === 'phone') return phoneProblems(action, step.value);
    if (!Object.hasOwn(COMPUTER_ACTIONS, action)) return [`unknown action "${action}"`];
    const fits = platform === null || COMPUTER_ACTIONS[action].platforms.includes(platform);
    const problems = fits ? [] : [`"${action}" does not exist on ${platform}`];
    // Without a number the script clicks nothing, and every step after it would still pass.
    if (action === 'clickToolbar' && !/^[1-9]$/.test(String(step.value))) {
        problems.push('"value" must be the number of clicks, 1 to 9');
    }
    return problems;
}

/** A step that would pass without looking at anything. */
function emptyProblems(step: Step): string[] {
    if (step.text === '') return ['"text" must not be empty'];
    if (step.action === 'replacedHosts' && !/^[1-9]$/.test(String(step.value))) {
        return ['"value" must be the number of hosts, 1 to 9'];
    }
    if (step.do === 'toolbar' && !((step.count ?? 1) > 0)) return ['"count" must be above 0'];
    const checks = (step.same?.length ?? 0) + (step.other?.length ?? 0);
    return step.do === 'expectState' && checks === 0 ? ['needs "same" or "other"'] : [];
}

function limitProblems(step: Step): string[] {
    const problems = emptyProblems(step);
    if ((step.timeout ?? 0) > MAX_TIMEOUT) problems.push(`timeout above ${MAX_TIMEOUT} ms`);
    if (step.do !== 'delay' && step.do !== 'quiet') return problems;
    if (step.reason?.trim() === '') problems.push('a fixed wait needs a reason');
    if (!((step.seconds ?? 0) > 0)) problems.push('seconds must be above 0');
    return problems;
}

/** A window from `ready` must follow the awaited `ready`, with only `phones` between them. */
function followsReady(steps: Step[], index: number): boolean {
    let at = index - 1;
    while (at >= 0 && steps[at].do === 'phones') at -= 1;
    return at >= 0 && steps[at].do === 'event' && steps[at].type === 'ready';
}

function sinceProblems(steps: Step[], index: number): string[] {
    const step = steps[index];
    if (step.since === undefined) return [];
    if (step.since === 'ready') {
        const fits = step.do === 'quiet' && followsReady(steps, index);
        return fits ? [] : ['since "ready" needs a quiet window right after the awaited ready'];
    }
    const marks = steps.filter((other) => other.do === 'mark' && other.text === step.since);
    if (marks.length > 1) return [`mark "${step.since}" is used twice`];
    const earlier = steps.slice(0, index).includes(marks[0]);
    return earlier ? [] : [`no earlier mark "${step.since}"`];
}

/** The steps that keep something under a name, and those that need it. */
const MAKERS: Record<string, string> = { code: 'code', phoneState: 'state', address: 'address' };
const USERS: Record<string, string> = {
    codeShown: 'code',
    codeAbsent: 'code',
    copyCode: 'code',
    clipboard: 'code',
    expectState: 'state',
    expectAddress: 'address',
};

function nameProblems(steps: Step[], index: number): string[] {
    const step = steps[index];
    const kind = USERS[step.do];
    if (kind === undefined) return [];
    const name = step.name ?? 'last';
    const made = steps.slice(0, index).some(
        (other) =>
            MAKERS[other.do] === kind &&
            (other.name ?? 'last') === name &&
            // Two phones never have the same state, so a comparison of them says nothing.
            (kind !== 'state' || other.phone === step.phone),
    );
    return made ? [] : [`no earlier step made "${name}"`];
}

function needsTimeProblems(steps: Step[], index: number): string[] {
    const step = steps[index];
    if (!step.needsTime || !STEPS[step.do].optional.includes('needsTime')) return [];
    const reads =
        READS.has(step.do) ||
        (step.do === 'computer' && COMPUTER_ACTIONS[step.action ?? '']?.reads === true);
    const waited = steps.slice(0, index).some((s) => s.do === 'delay' || s.do === 'quiet');
    return reads && waited ? [] : ['needsTime is only for a read after a fixed wait'];
}

/** Without the tap there is no port log: a wait never ends, and a quiet window sees nothing. */
function tapProblems(step: Step): string[] {
    const reads = step.do === 'event' || step.do === 'posted' || step.none !== undefined;
    return reads ? ['needs the tap'] : [];
}

interface Setup {
    platform: Platform | null;
    tap: boolean;
}

function stepProblems(steps: Step[], index: number, { platform, tap }: Setup): string[] {
    const step = steps[index];
    if (!Object.hasOwn(STEPS, step.do)) return ['unknown step'];
    return [
        ...fieldProblems(step, STEPS[step.do]),
        ...actionProblems(step, platform),
        ...limitProblems(step),
        ...sinceProblems(steps, index),
        ...nameProblems(steps, index),
        ...needsTimeProblems(steps, index),
        ...(tap ? [] : tapProblems(step)),
    ];
}

function caseProblems(test: Case): string[] {
    if (!isObject(test)) return ['the case must be an object'];
    const data = test as unknown as Record<string, unknown>;
    const fields = Object.keys({ steps: undefined, ...data });
    return fields.flatMap((field) => {
        if (!Object.hasOwn(CASE_FIELDS, field)) return [`unknown field "${field}"`];
        const kind = CASE_FIELDS[field];
        return KINDS[kind](data[field]) ? [] : [`"${field}" must be a valid ${kind}`];
    });
}

/** All problems of a case, or none. */
export function checkCase(
    test: Case,
    platform: Platform | null,
    { tap = true }: { tap?: boolean } = {},
): string[] {
    const wrong = caseProblems(test);
    if (wrong.length > 0) return wrong;
    const problems = test.steps.flatMap((step, index) =>
        stepProblems(test.steps, index, { platform, tap }).map(
            (problem) => `step ${index + 1} (${step.do}): ${problem}`,
        ),
    );
    if (platform !== null && test.platforms && !test.platforms.includes(platform)) {
        problems.unshift(`the case does not run on ${platform}`);
    }
    return problems;
}

/** The seconds of the fixed waits; unknown, so infinite, when a person has to act. */
export function fixedSeconds(test: Case): number {
    if (test.steps.some((step) => step.do === 'pause')) return Infinity;
    const marks = new Map<string, number>();
    let seconds = 0;
    for (const step of test.steps) {
        if (step.do !== 'delay' && step.do !== 'quiet') continue;
        const own = step.seconds ?? 0;
        if (step.since === undefined || step.since === 'ready') seconds += own;
        else marks.set(step.since, Math.max(own, marks.get(step.since) ?? 0));
    }
    return [...marks.values()].reduce((sum, value) => sum + value, seconds);
}
