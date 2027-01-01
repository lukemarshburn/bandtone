import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEYS } from '../app/assets/www/core/keys.js';
import { scaleChoices } from '../app/assets/www/scalechooser.js';

const names = (key) => scaleChoices(key).map((c) => c.name);
const pages = (key) => scaleChoices(key).map((c) => c.url.replace('https://guitarscale.org/', ''));

test('a major key: its own scale first, then the relative minor, then the blues sound', () => {
  assert.deepEqual(names('Bb'), ['Bb major pentatonic', 'G minor pentatonic', 'Bb minor pentatonic']);
  assert.deepEqual(names('E'), ['E major pentatonic', 'C# minor pentatonic', 'E minor pentatonic']);
  assert.deepEqual(names('C'), ['C major pentatonic', 'A minor pentatonic', 'C minor pentatonic']);
});

test('a minor key: its own scale first, then the relative major, and no clashing major', () => {
  assert.deepEqual(names('Em'), ['E minor pentatonic', 'G major pentatonic']);
  assert.deepEqual(names('Bm'), ['B minor pentatonic', 'D major pentatonic']);
  assert.deepEqual(names('Bbm'), ['Bb minor pentatonic', 'Db major pentatonic']);
});

test('page names spell out sharps and flats', () => {
  assert.deepEqual(pages('Bb'), ['b-flat-pentatonic-major.html', 'g-pentatonic-minor.html', 'b-flat-pentatonic-minor.html']);
  assert.deepEqual(pages('F#m'), ['f-sharp-pentatonic-minor.html', 'a-pentatonic-major.html']);
});

test('every key leads only to pages that were seen on the site (January 2027)', () => {
  const major = ['c', 'd-flat', 'd', 'e-flat', 'e', 'f', 'f-sharp', 'g', 'a-flat', 'a', 'b-flat', 'b'];
  const minor = ['c', 'c-sharp', 'd', 'e-flat', 'e', 'f', 'f-sharp', 'g', 'g-sharp', 'a', 'b-flat', 'b'];
  const seen = new Set([...major.map((r) => `${r}-pentatonic-major.html`), ...minor.map((r) => `${r}-pentatonic-minor.html`)]);
  const used = new Set(KEYS.flatMap(pages));
  assert.deepEqual([...used].sort(), [...seen].sort());
});

test('no key, no scales', () => {
  for (const key of ['', null, undefined, 'H', 'E/../x', '<b>']) assert.deepEqual(scaleChoices(key), []);
});
