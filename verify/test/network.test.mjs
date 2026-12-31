// D.network: a network client in the host or the installer makes the check fail.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { LOCKFILES, SOURCE_SCOPES, networkProblems } from '../check-network.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));

// One harmless file for each lockfile and source scope, so that every scope exists.
async function fixture(t, files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'veles-network-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const harmless = Object.fromEntries([...LOCKFILES, ...SOURCE_SCOPES.map((scope) => /\.[a-z]+$/.test(scope) ? scope : `${scope}/ok.rs`)].map((path) => [path, '']));
  for (const [path, text] of Object.entries({ ...harmless, ...files })) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

test('the host and the installer of this repository have no network client', async () => {
  assert.deepEqual(await networkProblems(repository), []);
});

test('a split group of local Unix sockets is no problem', async (t) => {
  const text = 'use std::{\n    io,\n    os::unix::{fs::PermissionsExt, net::UnixStream},\n};\n';
  assert.deepEqual(await networkProblems(await fixture(t, { 'native-bridge/host/src/a.rs': text })), []);
});

test('a harmless tree has no problem', async (t) => {
  assert.deepEqual(await networkProblems(await fixture(t)), []);
});

for (const crate of ['reqwest', 'hyper', 'ureq', 'curl-sys', 'tungstenite']) {
  test(`the denied crate ${crate} in a lockfile is found`, async (t) => {
    const lockfile = 'native-bridge/installer/Cargo.lock';
    const root = await fixture(t, { [lockfile]: `[[package]]\nname = "${crate}"\nversion = "1.0.0"\n` });
    assert.deepEqual(await networkProblems(root), [`${lockfile}: denied crate ${crate}`]);
  });
}

const CALLS = [
  ['native-bridge/host/src/a.rs', 'use std::net::TcpStream;'],
  ['native-bridge/host/src/a.rs', 'let s = tokio::net::UdpSocket::bind(a);'],
  ['native-bridge/host/vendor/bluest/src/a.rs', 'use std::{io, net::TcpListener};'],
  ['native-bridge/installer/src/a.rs', 'socket(AF_INET, SOCK_STREAM, 0);'],
  ['native-bridge/installer/src/a.rs', 'use windows::Win32::Networking::WinHttp;'],
  ['native-bridge/installer/src/a.rs', 'Command::new("curl")'],
  ['native-bridge/installer/src/a.rs', 'let c = windows::Web::Http::HttpClient::new();'],
  ['native-bridge/installer/src/a.rs', 'use windows::Networking::Sockets::StreamSocket;'],
  ['native-bridge/installer/src/a.rs', 'use windows::Win32::{\n    Networking::WinSock::{connect, socket},\n};'],
  ['native-bridge/host/src/a.rs', 'use std::{\n    io::{self},\n    net::ToSocketAddrs,\n};'],
  ['native-bridge/installer/src/a.rs', 'Command::new("/usr/bin/curl")'],
  ['native-bridge/installer/macos/Sources/a.swift', 'process.executableURL = URL(fileURLWithPath: "/usr/bin/curl")'],
  ['native-bridge/installer/windows/installer.nsi', `ExecWait '"$SYSDIR\\curl.exe" u'`],
  ['native-bridge/installer/src/a.rs', 'use windows::Networking::{HostName, Sockets::StreamSocket};'],
  ['native-bridge/installer/src/a.rs', 'use windows::{\n    core::HSTRING,\n    Networking::{HostName, Sockets::StreamSocket},\n};'],
  ['native-bridge/installer/src/a.rs', 'use windows::Web::{Http::HttpClient, Http::Headers::X};'],
  ['native-bridge/installer/windows/installer.nsi', `nsExec::ExecToLog '$SYSDIR\\curl.exe -L -o a u'`],
  ['native-bridge/installer/macos/Sources/a.swift', 'p.arguments = ["-c", "/usr/bin/curl -fsSL u"]'],
  ['native-bridge/host/src/a.rs', 'let s = Socket::new(Domain::IPV4, Type::STREAM, None)?;'],
  ['native-bridge/installer/macos/Sources/a.swift', 'URLSession.shared.dataTask(with: u)'],
  ['native-bridge/installer/macos/Sources/a.swift', 'import Network'],
  ['native-bridge/installer/macos/Sources/a.swift', 'let u = URL(string: address)'],
  ['native-bridge/installer/windows/installer.nsi', 'inetc::get "u" "f"'],
  ['native-bridge/installer/windows/installer.nsi', 'NSISdl::download u f'],
  ['native-bridge/installer/windows/installer.nsi', "System::Call 'urlmon::URLDownloadToFileW(i 0)'"],
];

for (const [path, line] of CALLS) {
  test(`${line} in ${path} is found`, async (t) => {
    const problems = await networkProblems(await fixture(t, { [path]: `${line}\n` }));
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], new RegExp(`^${path}:1: `));
  });
}

test('a local socket pair and a file URL are no network client', async (t) => {
  const root = await fixture(t, {
    'native-bridge/installer/src/a.rs': 'socketpair(AF_UNIX, SOCK_STREAM, 0, fds); use std::os::unix::net::UnixStream;\n',
    'native-bridge/installer/macos/Sources/a.swift': 'let u = URL(fileURLWithPath: path)\n',
  });
  assert.deepEqual(await networkProblems(root), []);
});

test('a scope that is gone fails instead of being skipped', async (t) => {
  const root = await fixture(t);
  await rm(join(root, 'native-bridge/installer/macos/Sources'), { recursive: true });
  await assert.rejects(networkProblems(root), /ENOENT/);
});
