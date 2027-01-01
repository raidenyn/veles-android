// The statements of the Chrome Web Store texts about permissions, data and remote code, each with what
// proves it. A sentence or table row that is not listed here, or a listed one that the page no longer
// holds, fails store-texts.test.ts: change the page and its proof together.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { releaseProblems, walk } from './release-bundle';

export const PAGE = readFileSync(
    resolve(import.meta.dirname, '../../docs/dev/chrome-web-store.mdx'),
    'utf8',
);

/** What the packaged extension declares and holds. */
export interface Release {
    folder: string;
    manifest: Record<string, unknown>;
    code: string;
}

export function readRelease(folder: string): Release {
    const text = (file: string): string => readFileSync(join(folder, file), 'utf8');
    return {
        folder,
        manifest: JSON.parse(text('manifest.json')) as Record<string, unknown>,
        code: walk(folder)
            .filter((file) => /\.(js|html)$/.test(file))
            .map(text)
            .join('\n'),
    };
}

export interface Proof {
    /** What differs between the statement and the packaged extension. */
    release?: (release: Release) => string[];
    /** Tests that show the behaviour, as `[file, title]`. */
    tests?: [string, string][];
}

const missing = (release: Release, uses: [string, RegExp][]): string[] =>
    uses.filter(([, use]) => !use.test(release.code)).map(([name]) => `not used: ${name}`);

const present = (release: Release, uses: [string, RegExp][]): string[] =>
    uses.filter(([, use]) => use.test(release.code)).map(([name]) => `used: ${name}`);

const declared = (release: Release, keys: string[]): string[] =>
    keys.filter((key) => key in release.manifest).map((key) => `declared: ${key}`);

/** A store that the data table does not name. */
const OTHER_STORES: [string, RegExp][] = [
    ['synchronised storage', /\bstorage\.(sync|managed)\b/],
    ['web storage', /\b(localStorage|sessionStorage)\b/],
    ['cookies', /\bcookie\b/],
    ['the cache', /\bcaches\.(open|match)\b/],
];

/** Each `veles.` name of the package: storage keys and message names, reviewed against the data table. */
const NAMES = new Set(
    [
        'clipboard.auto-copy clipboard.cancel clipboard.commit clipboard.write',
        'connector.claim connector.claim-result connector.focus connector.focus-result',
        'connector.owner connector.owner-here connector.owner-probe connector.owner-query',
        'connector.ping connector.pong connector.release connector.tabId',
        'history.badge-owner history.changed history.expiry history.v1',
        'lifecycle. lifecycle.activate lifecycle.check lifecycle.end',
        'pending-owner. settings.v1 trust.v1',
    ]
        .join(' ')
        .split(' ')
        .map((name) => `veles.${name}`),
);

const unreviewed = (release: Release): string[] =>
    [...new Set(release.code.match(/(?<=["'`])veles\.[\w.-]*/g))]
        .filter((name) => !NAMES.has(name))
        .map((name) => `not reviewed: ${name}`);

const network = (release: Release): string[] => releaseProblems(release.folder);

export const STATEMENTS: Record<string, Proof> = {
    // Permissions: the reason of each row is a use in the package.
    '| `storage` | Keeps the paired phones and your settings, and the received codes until they expire. |':
        {
            release: (r) =>
                missing(r, [
                    ['local storage', /storage\.local\.set\(/],
                    ['session storage', /storage\.session\b/],
                ]),
        },
    '| `nativeMessaging` | Talks to the installed program that does the Bluetooth connection to your phone. |':
        { release: (r) => missing(r, [['connectNative', /\bconnectNative\(/]]) },
    '| `offscreen` | Opens a hidden page that writes a code to the clipboard while the connector page is in the background. |':
        { release: (r) => missing(r, [['an offscreen document', /offscreen\.createDocument\(/]]) },
    '| `clipboardWrite` | Writes a code to the clipboard. |': {
        release: (r) => missing(r, [['a clipboard write', /clipboard\.writeText\(/]]),
    },
    '| `alarms` | Removes codes when their time is over, also while no page of the extension is open. |':
        { release: (r) => missing(r, [['an alarm', /alarms\.create\(/]]) },
    'The extension asks for no access to websites and has no content script.': {
        release: (r) =>
            declared(r, [
                'host_permissions',
                'optional_host_permissions',
                'optional_permissions',
                'content_scripts',
                'externally_connectable',
            ]),
    },
    // Data: the stored fields are compared in store-texts.test.ts.
    '| Code, merchant, amount, currency, the phone that sent it, the id of the event, when the phone received it and how long the code lives | Browser session storage of the extension | Until the code expires (at most ten minutes), you remove the phone or reset the pairing, the extension cannot read its paired phones, a ready connection to the installed program fails while the connector page is open, or the browser closes. Closing or reloading the connector page keeps codes that have not expired |':
        {
            release: (r) => present(r, OTHER_STORES),
            tests: [
                [
                    'delivery/history-store.test.ts',
                    'drops entries at their expiry and reports the earliest',
                ],
                ['connector/codes.test.ts', 'drops only that phone codes after %s'],
                ['connector/codes.test.ts', 'empties both after a reset'],
                ['connector/codes.test.ts', 'empties both when the trust store cannot be read'],
                ['connector/codes.test.ts', 'clears them after %s of a ready port'],
                ['connector/codes.test.ts', 'keeps them when the port never became ready'],
                ['connector/codes.test.ts', 'keeps them in the area when the page ends'],
                [
                    '../scripts/host-browser/versions.mjs',
                    'ok: a received code is kept in session storage and not in local storage',
                ],
            ],
        },
    '| Identities, names, device type, pairing state and time, Bluetooth address hint and last-seen time of the paired phones, the id and public key of this computer, and the automatic copy setting | Local extension storage, not synchronised | Until you remove the phone or the extension |':
        {
            release: (r) => present(r, OTHER_STORES),
            tests: [
                ['connector/remove-phone.test.ts', 'drops a phone while the bridge is missing'],
            ],
        },
    '| The key of this computer, which cannot be exported | IndexedDB of the extension | Until the extension is removed or you reset the pairing |':
        {
            release: (r) => missing(r, [['IndexedDB', /\bindexedDB\b/]]),
            tests: [
                [
                    'trust.test.ts',
                    'requires explicit reset after key loss and never trusts old peers with a new identity',
                ],
            ],
        },
    'Nothing goes over the internet: the extension makes no network request and has no analytics.':
        {
            release: network,
        },
    "The codes come from your phone over Bluetooth, and this computer's installation id goes to the phone the same way.":
        {
            release: (r) => [
                ...network(r),
                ...missing(r, [['connectNative', /\bconnectNative\(/]]),
            ],
        },
    // The clipboard of the operating system: the extension can only write to it.
    'A code that you copy, or that is copied automatically, follows the clipboard rules of your operating system.':
        {},
    'It can stay in a clipboard history and can be synchronised to your other devices.': {},
    'Veles cannot remove it from there.': {
        release: (r) =>
            present(r, [['a clipboard read', /clipboard\.read(Text)?\(|execCommand\(["']paste/]]),
    },
    // Remote code.
    'The extension runs no remote code.': { release: network },
    'All scripts and the WebAssembly module are in the package, and the content security policy allows nothing else.':
        {
            release: (r) => {
                const policy = JSON.stringify(r.manifest.content_security_policy);
                const own = JSON.stringify({
                    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
                });
                return [
                    ...network(r),
                    ...(policy === own ? [] : ['the content security policy differs']),
                ];
            },
        },
};

/** The lines of one section, without its heading. */
function section(text: string, heading: string): string[] {
    const after = text.split(`\n## ${heading}\n`)[1] ?? '';
    return after.split('\n## ')[0].split('\n');
}

/** The sentences of the paragraphs and the rows of the tables of the sections about data. */
export function statementsOf(text: string): string[] {
    const permissionLines = section(text, 'Permissions').filter((line) => line.trim() !== '');
    const lines = [
        ...permissionLines,
        '',
        ...section(text, 'Data'),
        '',
        ...section(text, 'Remote code'),
    ];
    const rows = lines.filter(
        (line) => line.startsWith('| ') && !/^\| (Permission|Data) \|/.test(line),
    );
    const sentences = lines
        .map((line) => (line.startsWith('|') ? '' : line))
        .join('\n')
        .split(/\n{2,}/)
        .flatMap((paragraph) =>
            paragraph
                .replaceAll('\n', ' ')
                .trim()
                .split(/(?<=\.) /),
        )
        .filter((sentence) => sentence !== '');
    return [...rows, ...sentences];
}

/** What the page says without proof, and proofs of what it no longer says. */
export function coverageProblems(text: string): string[] {
    const said = statementsOf(text);
    return [
        ...said.filter((statement) => !(statement in STATEMENTS)).map((s) => `no proof: ${s}`),
        ...Object.keys(STATEMENTS)
            .filter((statement) => !said.includes(statement))
            .map((s) => `not on the page: ${s}`),
    ];
}

export function releaseStatementProblems(release: Release): string[] {
    return [
        ...unreviewed(release),
        ...Object.entries(STATEMENTS).flatMap(([statement, proof]) =>
            (proof.release?.(release) ?? []).map((problem) => `${problem} (${statement})`),
        ),
    ];
}
