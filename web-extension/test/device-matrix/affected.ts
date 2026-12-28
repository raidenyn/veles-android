// From changed files to the device cases that they affect, and how long those take. No file
// access, so that a made-up table shows each rule.

import { fixedSeconds, LONG_RUN_SECONDS, type Case, type Platform } from './case.ts';
import { automatedCases, type Coverage } from './coverage.ts';
import { ENDING, handsOn, linked, plan } from './session-plan.ts';

export interface Area {
    paths: string[];
    topics: string[];
    platform?: Platform;
    note?: string;
}

export interface AreaTable {
    topics: Record<string, string[]>;
    /** The first row that matches a path wins. */
    areas: Area[];
    /** The cases that no path leads to, with the reason. */
    notChosen: Record<string, string>;
}

/** `*` matches inside one segment of a path, `**` any number of segments. */
export function matches(pattern: string, path: string): boolean {
    const parts = pattern.split(/(\*\*\/|\*\*|\*)/);
    const source = parts.map((part) => {
        if (part === '**/') return '(?:.*/)?';
        if (part === '**') return '.*';
        return part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    });
    return new RegExp(`^${source.join('')}$`).test(path);
}

export function areaOf(table: AreaTable, path: string): Area | null {
    const covers = (area: Area) => area.paths.some((pattern) => matches(pattern, path));
    return table.areas.find(covers) ?? null;
}

export interface Affected {
    files: { file: string; topics: string[] }[];
    /** One entry per computer; empty when the contract is not touched. */
    runs: { platform: Platform; cases: string[] }[];
    covered: string[];
    failing: { name: string; issues: number[] }[];
    notes: string[];
}

export interface AffectedInput {
    changed: string[];
    table: AreaTable;
    coverage: Coverage;
    cases: Record<string, Case>;
    computer: Platform | null;
}

interface Found {
    file: string;
    area: Area;
}

const unique = <T>(values: T[]): T[] => [...new Set(values)];

/** The computers to run on, and which rows run on each. */
function computers(found: Found[], computer: Platform | null): [Platform, Area[]][] {
    const areas = found.map((one) => one.area);
    const shared = areas.filter((area) => area.platform === undefined);
    const own = (['windows', 'macos'] as const).filter((platform) =>
        areas.some((area) => area.platform === platform),
    );
    const chosen = computer ?? own[0] ?? 'windows';
    if (own.length === 0) return [[chosen, shared]];
    const sharedOn = own.length === 1 ? own[0] : chosen;
    return own.map((platform) => [
        platform,
        [
            ...areas.filter((area) => area.platform === platform),
            ...(platform === sharedOn ? shared : []),
        ],
    ]);
}

/** The issues of the faults that hold for a case on this computer. */
const faults = (coverage: Coverage, name: string, platform: Platform): number[] =>
    unique(
        (coverage[name] ?? []).flatMap((row) =>
            row.fault !== undefined && (row.faultOn ?? platform) === platform ? [row.fault] : [],
        ),
    );

/** Smoke first, then the cases that hand a page on, then the others: the longest chain. */
function ordered(names: string[], cases: Record<string, Case>): string[] {
    const rank = (name: string): number => {
        if (name === 'smoke') return 0;
        if (handsOn(cases[name])) return 1;
        return linked(cases[name]) ? 2 : 3;
    };
    return [...names].sort((one, other) => rank(one) - rank(other));
}

interface Sorted {
    run: string[];
    covered: string[];
    failing: Affected['failing'];
    notes: string[];
}

/** Which of the cases of one computer run there. */
function sortOut(input: AffectedInput, platform: Platform, areas: Area[]): Sorted {
    const { table, coverage, cases } = input;
    const automated = new Set(automatedCases(coverage));
    const topics = unique(areas.flatMap((area) => area.topics));
    const names = unique(['smoke', ...topics.flatMap((topic) => table.topics[topic] ?? [])]);
    const sorted: Sorted = { run: [], covered: [], failing: [], notes: [] };
    for (const name of names) {
        const issues = faults(coverage, name, platform);
        if (automated.has(name)) sorted.covered.push(name);
        else if (issues.length > 0) sorted.failing.push({ name, issues });
        else if (!(cases[name].platforms ?? [platform]).includes(platform)) {
            sorted.notes.push(`${name} needs a ${cases[name].platforms?.join(' or ')} computer`);
        } else sorted.run.push(name);
    }
    sorted.run = ordered(sorted.run, cases);
    return sorted;
}

export function affected(input: AffectedInput): Affected {
    const found = input.changed.flatMap((file) => {
        const area = areaOf(input.table, file);
        return area ? [{ file, area }] : [];
    });
    const notes = found.flatMap(({ area }) => area.note ?? []);
    const touching = found.filter(({ area }) => area.topics.length > 0);
    const rows = touching.length === 0 ? [] : computers(touching, input.computer);
    const sorted = rows.map(([platform, areas]) => ({
        platform,
        ...sortOut(input, platform, areas),
    }));
    const failing = sorted.flatMap((one) => one.failing);
    return {
        files: touching.map(({ file, area }) => ({ file, topics: area.topics })),
        runs: sorted.map(({ platform, run }) => ({ platform, cases: run })),
        covered: unique(sorted.flatMap((one) => one.covered)).sort(),
        failing: failing.filter((one, i) => failing.findIndex((o) => o.name === one.name) === i),
        notes: unique([...notes, ...sorted.flatMap((one) => one.notes)]),
    };
}

export interface Seconds {
    /** Of a session, before its first case. */
    start: number;
    /** Of each further fresh start. */
    fresh: number;
    /** The measured seconds of a case without its fixed waits. */
    work: Record<string, Partial<Record<Platform, number>>>;
}

export interface Expected {
    cases: { name: string; seconds: number; estimate: boolean }[];
    total: number;
    /** What the rehearsals of the long cases add. */
    rehearsals: number;
}

const UNKNOWN_SECONDS = 60;

function workOf(seconds: Seconds, name: string, platform: Platform) {
    const known = seconds.work[name] ?? {};
    const other = platform === 'windows' ? known.macos : known.windows;
    return { work: known[platform] ?? other ?? UNKNOWN_SECONDS, estimate: !(platform in known) };
}

const waits = (test: Case): number =>
    test.steps.filter((step) => step.do === 'delay' || step.do === 'quiet').length;

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

export function expected(
    cases: string[],
    platform: Platform,
    { tests, seconds }: { tests: Record<string, Case>; seconds: Seconds },
): Expected {
    const list = cases.map((name) => {
        const { work, estimate } = workOf(seconds, name, platform);
        return { name, seconds: work + fixedSeconds(tests[name]), estimate };
    });
    const starts = plan(cases.map((name) => tests[name]));
    const fresh = starts.filter((start) => start === 'fresh').length;
    // A case that hands its page on leaves its ending to the last one of its chain.
    const shared = starts.filter((start) => start === 'linked').length;
    const ending = fixedSeconds({ steps: [...ENDING] });
    const long = cases.filter((name) => fixedSeconds(tests[name]) >= LONG_RUN_SECONDS);
    // A rehearsal skips the fixed waits, a second each.
    const rehearsed = long.map((name) => workOf(seconds, name, platform).work + waits(tests[name]));
    return {
        cases: list,
        total:
            seconds.start +
            sum(list.map((one) => one.seconds)) +
            seconds.fresh * Math.max(fresh - 1, 0) -
            shared * ending,
        rehearsals:
            long.length === 0
                ? 0
                : seconds.start + sum(rehearsed) + seconds.fresh * (long.length - 1),
    };
}

/** What is wrong with the table: names that do not exist, and cases that no path leads to. */
export function tableProblems(table: AreaTable, cases: string[], notAutomated: string[]): string[] {
    const listed = Object.entries(table.topics);
    const used = new Set(table.areas.flatMap((area) => area.topics));
    const reached = new Set(
        listed.filter(([topic]) => used.has(topic)).flatMap(([, names]) => names),
    );
    return [
        ...listed.flatMap(([topic, names]) =>
            names.filter((n) => !cases.includes(n)).map((n) => `topic ${topic}: no case ${n}`),
        ),
        ...listed.filter(([topic]) => !used.has(topic)).map(([t]) => `topic ${t} is not used`),
        ...table.areas.flatMap(areaProblems(table)),
        ...Object.keys(table.notChosen)
            .filter((name) => !cases.includes(name))
            .map((name) => `not chosen: no case ${name}`),
        ...notAutomated
            .filter((name) => !reached.has(name) && !(name in table.notChosen))
            .map((name) => `no path leads to ${name}`),
    ];
}

const areaProblems =
    (table: AreaTable) =>
    (area: Area): string[] => {
        const missing = area.topics
            .filter((topic) => !(topic in table.topics))
            .map((topic) => `${area.paths[0]}: no topic ${topic}`);
        const silent = area.topics.length === 0 && area.note === undefined;
        return silent ? [...missing, `${area.paths[0]}: no topics and no note`] : missing;
    };

/** The patterns that match no file of the repository. */
export function stale(table: AreaTable, tracked: string[]): string[] {
    return table.areas
        .flatMap((area) => area.paths)
        .filter((pattern) => !tracked.some((path) => matches(pattern, path)));
}
