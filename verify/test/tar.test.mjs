import assert from 'node:assert/strict';
import test from 'node:test';

import { tarFiles } from '../lib/tar.mjs';
import { gnuEntry, paxEntry, tar, tarEntry } from './tar-fixture.mjs';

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

test('takes a regular file only, so a link cannot stand in for one', () => {
  const archive = tar(tarEntry('package/a', 'a'), tarEntry('package/a', '', '2'), tarEntry('package/folder/', '', '5'), tarEntry('package/hard', '', '1'));
  assert.deepEqual(contents(tarFiles(archive)), { 'package/a': 'a' });
});
