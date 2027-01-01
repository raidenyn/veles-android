import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import { gunzipOne, tarFiles } from '../lib/tar.mjs';
import { gnuEntry, paxEntry, paxRecords, tar, tarEntry } from './tar-fixture.mjs';

const long = `package/${'deep/'.repeat(30)}build.rs`;

const contents = (files) => Object.fromEntries([...files].map(([name, bytes]) => [name, bytes.toString()]));

test('reads short names and the long names of pax and GNU headers', () => {
  for (const [label, archive] of [
    ['short', tar(tarEntry('package/a.rs', 'a'))],
    ['pax', tar(paxEntry(long, 'a'))],
    ['gnu', tar(gnuEntry(long, 'a'))],
  ]) {
    assert.deepEqual(contents(tarFiles(archive)), { [label === 'short' ? 'package/a.rs' : long]: 'a' }, label);
  }
});

test('a long name belongs to the next entry only', () => {
  assert.deepEqual(contents(tarFiles(tar(gnuEntry(long, 'a'), tarEntry('package/b', 'b')))), { [long]: 'a', 'package/b': 'b' });
});

test('keeps regular files only; folders, links and pax globals are passed over', () => {
  const archive = tar(paxRecords('g', 'comment', 'x'), tarEntry('package/folder/', '', '5'), tarEntry('package/a', 'a'),
    tarEntry('package/soft', '', '2'), tarEntry('package/hard', '', '1'));
  assert.deepEqual(contents(tarFiles(archive)), { 'package/a': 'a' });
});

test('refuses what another reader could take differently', () => {
  const file = tarEntry('package/a', 'a');
  const badSum = Buffer.from(file);
  badSum[0] += 1;
  for (const [label, archive] of [
    ['a dot part', tar(tarEntry('package/./a', 'a'))],
    ['an empty part', tar(tarEntry('package//a', 'a'))],
    ['a parent part', tar(tarEntry('package/../a', 'a'))],
    ['an absolute name', tar(tarEntry('/package/a', 'a'))],
    ['a contiguous file', tar(tarEntry('package/a', 'a', '7'))],
    ['an unknown type', tar(tarEntry('package/a', 'a', 'S'))],
    ['the same name twice', tar(file, file)],
    ['a link over a file', tar(file, tarEntry('package/a', '', '2'))],
    ['a pax size', tar(paxRecords('x', 'size', '0'), file)],
    ['a wrong header checksum', tar(badSum)],
    ['no end block', file],
    ['a size that is no number', tar(Buffer.from(tarEntry('package/a', '')).fill('z', 124, 135))],
  ]) {
    assert.throws(() => tarFiles(archive), /tar/i, label);
  }
});

test('ends at an all-zero block only', () => {
  const nameless = paxEntry('package/b', 'b');
  nameless[1024] = 0;
  assert.throws(() => tarFiles(tar(nameless)), /checksum/);
});

test('opens one gzip member of a bounded size with its own checks', () => {
  const member = gzipSync('text');
  assert.equal(gunzipOne(member).toString(), 'text');
  const badSum = Buffer.from(member);
  badSum[badSum.length - 8] ^= 1;
  for (const [label, bytes] of [
    ['a second member', Buffer.concat([member, member])],
    ['data after the member', Buffer.concat([member, Buffer.from('x')])],
    ['a cut member', member.subarray(0, -1)],
    ['a wrong checksum', badSum],
    ['no gzip', Buffer.from('plain text, long enough')],
  ]) {
    assert.throws(() => gunzipOne(bytes), /gzip|unexpected end/i, label);
  }
  assert.throws(() => gunzipOne(gzipSync(Buffer.alloc(100)), 99), RangeError);
});

// An entry whose header holds `magic` at its magic and version fields and `prefix` at its prefix field.
function prefixed(magic) {
  const block = Buffer.from(tarEntry('b', 'b'));
  block.write(magic, 257, 'latin1');
  block.write('a', 345);
  block.fill(' ', 148, 156);
  block.write(`${block.subarray(0, 512).reduce((total, byte) => total + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
  return tar(block);
}

test('takes the name prefix from a POSIX header only', () => {
  assert.deepEqual(contents(tarFiles(prefixed('ustar\x0000'))), { 'a/b': 'b' });
  assert.deepEqual(contents(tarFiles(prefixed('ustar  \0'))), { b: 'b' });
  assert.deepEqual(contents(tarFiles(prefixed('\0'.repeat(8)))), { b: 'b' });
  for (const magic of ['ustar\x00  ', 'ustar\x0001', 'ustar 00', 'other\x0000']) {
    assert.throws(() => tarFiles(prefixed(magic)), /tar.*magic/i, JSON.stringify(magic));
  }
});

test('refuses a pax record with a line break, which another reader splits', () => {
  for (const [key, value] of [['comment', 'x\n18 path=package/b'], ['com\nment', 'x'], ['path', 'package/a\n']]) {
    assert.throws(() => tarFiles(tar(paxRecords('x', key, value), tarEntry('package/a', 'a'))), /tar.*line break/i, JSON.stringify(value));
  }
});

test('refuses a pax record length that is not digits only', () => {
  for (const record of ['+19 path=package/c\n', '19x path=package/c\n', ' 19 path=package/c\n', '0x13 path=package/c\n']) {
    assert.throws(() => tarFiles(tar(tarEntry('pax', record, 'x'), tarEntry('package/a', 'a'))), /tar.*pax/i, JSON.stringify(record));
  }
});

test('refuses names that differ by case only', () => {
  assert.throws(() => tarFiles(tar(tarEntry('package/build.rs', 'a'), tarEntry('package/BUILD.rs', 'b'))), /tar.*twice/i);
});

for (const [label, name] of [
  ['a backslash', 'package\\a'], ['a colon', 'package/a:b'], ['a control character', 'package/a\x01'], ['a delete character', 'package/a\x7f'],
  ['a letter outside ASCII', 'package/\u00e9'], ['a part ending in a dot', 'package/a./b'], ['a part ending in a space', 'package/a '],
]) {
  test(`refuses a name with ${label}`, () => {
    assert.throws(() => tarFiles(tar(paxEntry(name, 'a'))), /tar.*name/i);
  });
}
