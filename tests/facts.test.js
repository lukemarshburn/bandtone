// The bundled tempos and keys: the file itself, the rules that made it, and the
// accuracy that docs/song-tempos.md states. No network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanKey, KEYS } from '../app/assets/www/core/keys.js';
import { Library } from '../app/assets/www/core/library.js';
import { cleanBpm, SongFacts } from '../app/assets/www/core/tempo.js';
import { estimateKey, estimateTempo, evidenceFor, measure, readTitle } from '../tools/tempo_rules.mjs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const json = (path) => JSON.parse(readFileSync(at(path), 'utf8'));
const FACTS = 'app/assets/www/tones/facts.json';
const facts = json(FACTS);
const references = json('tools/data/song-references.json');
const evidence = json('tools/data/tempo-evidence.json');
const library = new Library(json('app/assets/www/tones/library.json'));

test('facts.json is what the tool makes from the evidence, and it is small', () => {
  execFileSync(process.execPath, [fileURLToPath(at('tools/make_tempos.mjs')), '--check']);
  assert.ok(statSync(at(FACTS)).size < 80000);
});

test('every bundled fact is valid and belongs to a song', () => {
  const entries = Object.entries(facts.songs);
  assert.ok(entries.length > 300);
  const known = new SongFacts(facts);
  for (const [song, [bpm, kind, key, keyKind, down = 0, ...rest]] of entries) {
    assert.ok(library.songs.has(song), song);
    assert.equal(rest.length, 0, song);
    assert.ok(bpm === null || (cleanBpm(bpm) === bpm && bpm >= 30 && bpm <= 240), `${song}: ${bpm}`);
    assert.ok((key ?? null) === null || KEYS.includes(key), `${song}: ${key}`);
    assert.ok(bpm === null ? kind === null : ['e', 'c'].includes(kind), song);
    assert.ok(key ? ['e', 'c'].includes(keyKind) : !keyKind, song);
    assert.ok(Number.isInteger(down) && down >= 0 && down < 6 && (!down || key), song);
    if (bpm) assert.equal(known.tempo(song).bpm, bpm);
  }
});

test('no bundled fact contradicts a reference', () => {
  for (const [song, { bpm, key, bpm_sources: bpmFrom, key_sources: keyFrom }] of Object.entries(references)) {
    const [hasBpm, bpmKind, hasKey, keyKind] = facts.songs[song];
    if (bpm) { assert.deepEqual([hasBpm, bpmKind], [bpm, 'c'], song); assert.ok(bpmFrom.every((u) => u.startsWith('https://')) && bpmFrom.length, song); }
    if (key) { assert.deepEqual([hasKey, keyKind], [cleanKey(key), 'c'], song); assert.ok(keyFrom.every((u) => u.startsWith('https://')) && keyFrom.length, song); }
  }
});

test('the accuracy on the songs that were held out', () => {
  const half = (what, name) => Object.values(references).filter((r) => r[`${what}_half`] === name).length;
  for (const what of ['bpm', 'key']) assert.ok(half(what, 'tune') + half(what, 'held') >= 60 && Math.abs(half(what, 'tune') - half(what, 'held')) <= 1, what);
  const guesses = new Map(Object.entries(evidence).map(([key, e]) => [key, { tempo: estimateTempo(e), key: estimateKey(e) }]));
  const tempo = measure(guesses, references, 'bpm', 'held');
  assert.ok(tempo.octave / tempo.shown >= 0.9, JSON.stringify(tempo));
  const key = measure(guesses, references, 'key', 'held');
  if (Object.values(facts.songs).some((f) => f[3] === 'e')) assert.ok(key.exact / key.shown >= 0.85, JSON.stringify(key));
});

test('the documentation states what is bundled and measured', () => {
  const doc = readFileSync(at('docs/song-tempos.md'), 'utf8');
  const count = (i, kind) => Object.values(facts.songs).filter((f) => f[i] === kind).length;
  assert.ok(doc.includes(`| ${count(1, 'e')} | ${count(3, 'e')} |`));
  assert.ok(doc.includes(`| ${count(1, 'c')} | ${count(3, 'c')} |`));
  const guesses = new Map(Object.entries(evidence).map(([key, e]) => [key, { tempo: estimateTempo(e), key: estimateKey(e) }]));
  const tempo = measure(guesses, references, 'bpm', 'held');
  const key = measure(guesses, references, 'key', 'held');
  assert.ok(doc.includes(`| ${tempo.references} | ${tempo.shown} | ${tempo.exact} | **`));
  assert.ok(doc.includes(`| ${key.references} | ${key.shown} | ${key.exact} | **`));
});

// ---- The rules ----

const row = (bpm, { beats = bpm, steady = 95 } = {}) => ['id', 200, bpm, beats, steady, 0, 0, 0];
const tempo = (...rows) => estimateTempo({ tempo: rows })?.bpm ?? null;

test('submissions have to agree, and half and double are put together', () => {
  assert.equal(tempo(row(94), row(94.4), row(94.2), row(120)), 94);
  assert.equal(tempo(row(67), row(134), row(134.2)), 134);
  assert.ok([67, 134].includes(tempo(row(67), row(134))), 'as many at half as at double');
  assert.equal(tempo(row(94), row(120), row(101)), null);
  assert.equal(tempo(row(94), row(120)), null);
  assert.equal(tempo(), null);
  assert.equal(tempo(row(250), row(250)), 125, 'too fast to play along');
});

test('an uneven or lonely measurement is not enough', () => {
  assert.equal(tempo(row(94, { steady: 40 }), row(94, { steady: 50 })), null);
  assert.equal(tempo(row(94, { steady: 80 })), null);
  assert.equal(tempo(row(94, { steady: 95 })), 94);
  assert.equal(tempo(row(94, { beats: 99 })), null, 'the two ways of measuring differ');
});

test('live, remix and cover versions are left out', () => {
  for (const bad of ['One (live)', 'One - Live at Wembley', 'One (Acoustic)', 'One (remix)', 'One (karaoke version)', 'One [demo]']) assert.ok(readTitle(bad).unwanted, bad);
  for (const good of ['One', 'One (Remastered 2009)', 'One - 2011 Remaster', 'One (album version)']) assert.deepEqual([readTitle(good).unwanted, readTitle(good).bare], [false, 'one'], good);
  const song = { song: 'One', artist: 'Metallica' };
  const recording = (id, more = {}) => ({ id, title: 'One', length: 446000, 'artist-credit': [{ name: 'Metallica', artist: { name: 'Metallica' } }], releases: [{ status: 'Official', 'release-group': { 'primary-type': 'Album', 'secondary-types': [] } }], ...more });
  const live = [{ status: 'Official', 'release-group': { 'primary-type': 'Album', 'secondary-types': ['Live'] } }];
  const picked = evidenceFor.pick(song, [recording('a'), recording('b', { length: 600000 }), recording('c', { releases: live }), recording('d', { disambiguation: 'live, 1989' }),
    recording('e', { 'artist-credit': [{ name: 'U2', artist: { name: 'U2' } }] }), recording('f', { title: 'One (live)' }), recording('g'), recording('h', { title: 'One More' })]);
  assert.deepEqual(picked.map((r) => r.id), ['a', 'g']);
});

test('a key needs a clear lead and a second opinion', () => {
  const E_MINOR = [3.9, 1.9, 5.5, 2.3, 6.9, 1.9, 4.2, 5.2, 1.7, 4.1, 2.1, 5.6].map((v) => Math.round(v * 22));
  const line = (key, chords = key, cents = 3) => [key, 70, chords, cents, ...E_MINOR];
  assert.equal(estimateKey({ key: [line(16)] }, 0)?.key, 'Em');
  assert.equal(estimateKey({ key: [line(7)] }, 0), null, 'AcousticBrainz says G');
  assert.equal(estimateKey({ key: [line(16, 16, 48)] }, 0), null, 'between two keys');
  assert.equal(estimateKey({ key: [line(null)] }, 0), null, 'the tuning was not measured');
  assert.equal(estimateKey({ key: [line(16)] }, 5), null);
  assert.equal(estimateKey({ key: [] }), null);
});
