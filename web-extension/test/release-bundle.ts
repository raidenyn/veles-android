// What the release folder may hold. The release check runs on the folder that is zipped.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { buildExtensionManifest } from '../src/manifest';

export const RELEASE = join(__dirname, '..', '..', 'build', 'web-extension-release');

export function walk(dir: string, base = ''): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        const rel = base ? `${base}/${entry}` : entry;
        return statSync(path).isDirectory() ? walk(path, rel) : [rel];
    });
}

/** Debug code and development tools. UTF-16LE is searched too, so no probe can hide behind it. */
const FORBIDDEN = [
    'velesDebug',
    'Veles synthetic',
    'veles-debug-readout',
    // The development-only multi-event pull (OTP-12 D9). The literal marker is embedded in
    // the dev probe chunk; the release build must never carry it.
    'veles-debug-pullAll',
    // The record trace of the development probe: hashes of protected records.
    'veles-debug-trace',
    // OTP-10 pairing panel surface (D5). The panel chunk is a dynamic import behind
    // the build-time `__VELES_CHANNEL__` guard, so the production build folds it
    // away entirely; these strings prove a regression would be caught.
    'veles-pairing-debug',
    'Veles pairing debug',
    'Pairing code',
    'Start pairing',
    'Cancel pairing',
    'Clear incomplete record',
    'Phone to pair',
    // OTP-11 D9 peer-management surface. Same rule: the panel chunk is tree-shaken out
    // of the production build, and these strings prove a regression is caught.
    'Known peers',
    'Peer fingerprint:',
    'full session open',
    'recovery session open: disconnect and reconnect for mutual removal',
    'no live session',
    'disconnect and reconnect for a full session',
    'Revoke peer',
    'Mutual remove',
    'Peer revoked',
    'Revoke failed: trust store unavailable',
    'Peer removed on both devices',
    'No open full session: only local removal is possible. Nothing was deleted.',
    'No response: the other device may keep its record',
    'Mutual remove failed',
    'Reset identity',
    'Reset is destructive: it deletes every trusted peer and this extension identity.',
    'Reset not confirmed: nothing was deleted',
    'Identity reset; pair again to create new trust',
    'Reset failed: trust store unavailable',
    'Peers unavailable: trust store unreadable',
    'Trust:',
    // The clipboard test of the development build and its worker message.
    'synthetic-copy',
    'veles.clipboard.copy',
];

const PERMISSIONS = ['storage', 'nativeMessaging', 'offscreen', 'clipboardWrite', 'alarms'];

const FORBIDDEN_KEYS = [
    'optional_permissions',
    'host_permissions',
    'optional_host_permissions',
    'content_scripts',
    'externally_connectable',
];

/** Every way of a script or page to reach a network, by the name the report uses. */
const NETWORK: [string, RegExp][] = [
    ...[
        'fetch',
        'XMLHttpRequest',
        'WebSocket',
        'EventSource',
        'WebTransport',
        'RTCPeerConnection',
        'sendBeacon',
        'importScripts',
    ].map((name): [string, RegExp] => [name, new RegExp(`\\b${name}\\b`)]),
    ['import(', /\bimport\s*\(\s*['"`](?:[a-z][a-z0-9+.-]*:)?\/\//i],
    ['static import', /\b(?:from|import)\s*['"](?:[a-z][a-z0-9+.-]*:)?\/\//i],
    ['<link href=', /<link\b[^>]*\bhref\s*=\s*['"]?(?:[a-z][a-z0-9+.-]*:)?\/\//i],
    [
        'Worker(',
        /\b(?:Shared)?Worker\s*\(\s*(?:new\s+URL\s*\(\s*)?['"`](?:[a-z][a-z0-9+.-]*:)?\/\//i,
    ],
    ['src=', /\bsrc\s*=\s*['"`]?(?:[a-z][a-z0-9+.-]*:)?\/\//i],
];

// The loader of `wasm-bindgen`: it fetches the WebAssembly file that the package holds, which
// `wasmProblems` checks.
const WASM_FETCH = 'module_or_path = fetch(module_or_path);';

/** Harmless uses, each as its exact statement and never as a whole file. */
const ALLOWED_STATEMENTS = [
    WASM_FETCH,
    // The error text of that loader.
    'failed to fetch Wasm:',
    // Vite's modulepreload polyfill: it loads a `modulepreload` link of a packaged page, which
    // names a packaged chunk.
    'fetch(link.href, fetchOpts);',
];

function manifestProblems(folder: string): string[] {
    const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as Record<
        string,
        unknown
    >;
    const permissions = (manifest.permissions ?? []) as string[];
    const policy = JSON.stringify(buildExtensionManifest().content_security_policy);
    return [
        ...permissions
            .filter((name) => !PERMISSIONS.includes(name))
            .map((name) => `permission ${name} is not allowed`),
        ...PERMISSIONS.filter((name) => !permissions.includes(name)).map(
            (name) => `permission ${name} is missing`,
        ),
        ...FORBIDDEN_KEYS.filter((key) => key in manifest).map((key) => `${key} is not allowed`),
        ...(JSON.stringify(manifest.content_security_policy) === policy
            ? []
            : ['the content security policy differs']),
    ];
}

function packaged(folder: string, address: string): boolean {
    if (!/^\/(?!\/)/.test(address) || address.includes('..')) return false;
    const file = address.split('?')[0];
    return statSync(join(folder, file), { throwIfNoEntry: false })?.isFile() === true;
}

/** The loader may only get the address of a WebAssembly file of the package. */
function wasmProblems(folder: string, file: string, code: string): string[] {
    const loader = [...code.matchAll(/\bbundledWasmUrl\s*=\s*(["'`])(.*?)\1/g)];
    const named = [...code.matchAll(/(["'`])([^"'`\n]*\.wasm(?:\?[^"'`\n]*)?)\1/g)];
    const addresses = new Set([...loader, ...named].map((match) => match[2]));
    const outside = [...addresses]
        .filter((address) => !packaged(folder, address))
        .map((address) => `${file} loads WebAssembly from outside the package: ${address}`);
    if (!code.includes(WASM_FETCH) || loader.length > 0) return outside;
    return [...outside, `${file} fetches WebAssembly from an address that the check cannot see`];
}

function fileProblems(folder: string, file: string): string[] {
    const bytes = readFileSync(join(folder, file));
    const texts = [bytes.toString('utf8'), bytes.toString('utf16le')];
    const held = FORBIDDEN.filter((needle) => texts.some((text) => text.includes(needle))).map(
        (needle) => `${file} holds ${needle}`,
    );
    if (!/\.(js|html)$/.test(file)) return held;
    const code = ALLOWED_STATEMENTS.reduce(
        (text, allowed) => text.replaceAll(allowed, ''),
        texts[0],
    );
    return [
        ...held,
        ...wasmProblems(folder, file, texts[0]),
        ...NETWORK.filter(([, pattern]) => pattern.test(code)).map(
            ([name]) => `${file} uses the network: ${name}`,
        ),
    ];
}

/** @returns one line for each thing in the folder that a release must not hold */
export function releaseProblems(folder: string): string[] {
    return [
        ...manifestProblems(folder),
        ...walk(folder).flatMap((file) => fileProblems(folder, file)),
    ];
}
