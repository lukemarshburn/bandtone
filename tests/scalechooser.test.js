import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleChoices, keyScalable } from '../app/assets/www/scalechooser.js';

test('minor and major keys both give pentatonic minor and major', () => {
  const minor = scaleChoices('Em').filter((o) => !o.relative && o.ok).map((o) => o.scale);
  assert.deepEqual(minor.sort(), ['major', 'minor']);
  const major = scaleChoices('E').filter((o) => !o.relative && o.ok).map((o) => o.scale);
  assert.deepEqual(major.sort(), ['major', 'minor']);
});

test('relative keys: Em -> G major, E -> C# minor', () => {
  const relMinorKey = scaleChoices('Em').find((o) => o.relative);
  assert.ok(relMinorKey, 'Em should offer a relative');
  assert.equal(relMinorKey.scale, 'major');
  assert.equal(relMinorKey.label, 'G pentatonic major (relative)');
  const relMajorKey = scaleChoices('E').find((o) => o.relative);
  assert.ok(relMajorKey, 'E should offer a relative');
  assert.equal(relMajorKey.scale, 'minor');
  assert.equal(relMajorKey.label, 'C# pentatonic minor (relative)');
});

test('guitarscale urls use spelled-out root names', () => {
  const by = (key, scale) => scaleChoices(key).find((o) => !o.relative && o.scale === scale)?.url;
  assert.equal(by('E', 'minor'), 'https://guitarscale.org/e-pentatonic-minor.html');
  assert.equal(by('Bbm', 'minor'), 'https://guitarscale.org/b-flat-pentatonic-minor.html');
  assert.equal(by('F#', 'major'), 'https://guitarscale.org/f-sharp-pentatonic-major.html');
  assert.equal(by('Db', 'major'), 'https://guitarscale.org/d-flat-pentatonic-major.html');
});

test('unrecognised or empty keys give nothing', () => {
  assert.equal(scaleChoices('H').length, 0);
  assert.equal(scaleChoices('').length, 0);
  assert.equal(keyScalable(''), false);
  assert.equal(keyScalable('Em'), true);
});

test('every chromatic root has a working page name', () => {
  for (const key of ['C', 'C#m', 'Dbm', 'D', 'Eb', 'Em', 'F', 'F#', 'G', 'Ab', 'Am', 'Bb', 'B']) {
    const c = scaleChoices(key);
    assert.ok(c.length > 0, key);
    assert.ok(c.every((o) => o.ok), key + ' should all be available');
  }
});