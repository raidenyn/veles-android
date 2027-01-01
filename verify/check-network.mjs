// The host and the installer use no network: their lockfiles hold no network client crate, and their
// shipped sources hold no socket or URL-loading call. The app has the release permission guard and the
// extension the release bundle check. What the operating system itself does when it assesses a package
// is not covered.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { mismatch } from './lib/checksum-manifest.mjs';
import { parseCargoLock } from './verify-sboms.mjs';

export const LOCKFILES = ['native-bridge/host/Cargo.lock', 'native-bridge/installer/Cargo.lock'];

// Every scope must exist: a renamed file is retargeted here, never skipped.
export const SOURCE_SCOPES = [
  'native-bridge/host/src', 'native-bridge/host/vendor/bluest/src',
  'native-bridge/installer/src', 'native-bridge/installer/build_support', 'native-bridge/installer/build.rs',
  'native-bridge/installer/windows', 'native-bridge/installer/macos/Sources', 'native-bridge/installer/macos/Package.swift',
];

// Clients and protocol stacks. `mio` and `socket2` are not listed: the Linux Bluetooth crates and tokio
// bring them, and the source patterns cover a use of them by this code.
const DENIED_CRATES = new Set([
  'reqwest', 'hyper', 'hyper-util', 'ureq', 'curl', 'curl-sys', 'isahc', 'attohttpc', 'surf', 'h2', 'h3',
  'quinn', 'rustls', 'native-tls', 'openssl', 'tungstenite', 'tokio-tungstenite', 'ssh2', 'lettre', 'trust-dns-resolver', 'hickory-resolver',
]);

const CALLS = [
  ['a network socket', /\b(?:Tcp(?:Stream|Listener|Socket)|UdpSocket|AF_INET6?|PF_INET6?|WSAStartup|getaddrinfo)\b|\bDomain::(?:IPV4|IPV6|for_address)\b|\bstd::net\b|\bstd::\{[^;]*(?<!unix::(?:\{[^{};]*)?)\bnet::/],
  ['a Windows network API', /Win32[:_]+Networking|Networking_Sockets|Web_Http|\bWeb::Http\b|\bNetworking::(?:Sockets|WinSock|WinHttp|WinInet|BackgroundTransfer)\b|\bWin32::\{[^;]*\bNetworking::|\bNetworking::\{[^;]*\b(?:Sockets|BackgroundTransfer)\b|\bWeb::\{[^;]*\bHttp\b|\b(?:WinHttp\w*|WinInet|InternetOpen\w*|URLDownloadTo\w+|ws2_32)\b/i],
  ['a network framework', /\bimport\s+(?:Network|CFNetwork|WebKit)\b|\b(?:URLSession|NSURLSession|NSURLConnection|NWConnection|NWListener|CFSocket\w*|CFStreamCreatePairWithSocket\w*)\b/],
  ['a URL load', /\bURL\(\s*string\s*:|\bNSURL\(\s*string\s*:/],
  ['an installer download plugin', /\b(?:inetc|NSISdl|NScurl|nsisdl)::/i],
  // By name, or by a path that ends in the name.
  ['a download tool', /["'`][^"'`\n]*[\\/](?:curl|wget|bitsadmin|certutil)(?:\.exe)?["'`\s]|(?:Command::new\(\s*"|\bExec\w*\s+['"`]*)(?:curl|wget|bitsadmin|certutil)\b|\b(?:Invoke-WebRequest|Invoke-RestMethod|Start-BitsTransfer)\b/i],
];

async function filesUnder(root, path) {
  if (!(await stat(join(root, path))).isDirectory()) return [path];
  const entries = await readdir(join(root, path));
  const nested = await Promise.all(entries.filter((name) => name !== 'AGENTS.md').map((name) => filesUnder(root, `${path}/${name}`)));
  return nested.flat();
}

async function lockProblems(root, lockfile) {
  const packages = parseCargoLock(await readFile(join(root, lockfile), 'utf8'));
  return packages.filter(({ name }) => DENIED_CRATES.has(name)).map(({ name }) => `${lockfile}: denied crate ${name}`);
}

// A `use` statement that rustfmt split over lines is read as one line, numbered where it starts.
function joinUses(lines) {
  const joined = [...lines];
  for (let start = 0; start < lines.length; start += 1) {
    if (!/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s[^;]*$/.test(lines[start])) continue;
    let end = start;
    while (end + 1 < lines.length && !lines[end].includes(';')) {
      end += 1;
      joined[start] += ` ${lines[end].trim()}`;
      joined[end] = '';
    }
    start = end;
  }
  return joined;
}

async function sourceProblems(root, path) {
  const lines = joinUses((await readFile(join(root, path), 'utf8')).split('\n'));
  return lines.flatMap((line, index) => CALLS.filter(([, pattern]) => pattern.test(line)).map(([name]) => `${path}:${index + 1}: ${name}`));
}

export async function sourceFiles(root) {
  return (await Promise.all(SOURCE_SCOPES.map((scope) => filesUnder(root, scope)))).flat().sort();
}

export async function networkProblems(root) {
  const locked = await Promise.all(LOCKFILES.map((lockfile) => lockProblems(root, lockfile)));
  const called = await Promise.all((await sourceFiles(root)).map((path) => sourceProblems(root, path)));
  return [...locked.flat(), ...called.flat()];
}

async function main() {
  const root = process.cwd();
  const problems = await networkProblems(root);
  if (problems.length > 0) throw mismatch(`network policy rejected:\n${problems.join('\n')}`);
  const reports = join(root, 'build', 'verification', 'supply-chain');
  await mkdir(reports, { recursive: true });
  await writeFile(join(reports, 'network.txt'), `${[...LOCKFILES, ...await sourceFiles(root)].join('\n')}\n`);
}

if (import.meta.main) main().catch((caught) => { console.error(caught.message); process.exitCode = caught.exitCode ?? 2; });
