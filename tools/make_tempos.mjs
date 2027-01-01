#!/usr/bin/env node
// Step 2 of 2 for the song tempos and keys: turn the evidence into the small
// file that the app uses, and measure how good it is. Needs no network.
//
//   node tools/make_tempos.mjs             write app/assets/www/tones/facts.json
//   node tools/make_tempos.mjs --check     fail when that file is out of date
//   node tools/make_tempos.mjs --report    show the accuracy, on both halves
//
// The rules and limits are in tempo_rules.mjs; see docs/song-tempos.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { cleanKey } from '../app/assets/www/core/keys.js';
import { Library } from '../app/assets/www/core/library.js';
import { estimateKey, estimateTempo, measure } from './tempo_rules.mjs';

const at = (path) => new URL(path, import.meta.url);
const json = (path) => JSON.parse(readFileSync(at(path), 'utf8'));
const OUT = '../app/assets/www/tones/facts.json';

const library = new Library(json('../app/assets/www/tones/library.json'));
const evidence = json('data/tempo-evidence.json');
const references = json('data/song-references.json');
const tunings = json('data/song-tunings.json');

const guesses = new Map();
for (const key of library.songs.keys()) {
  const found = evidence[key];
  guesses.set(key, found ? { tempo: estimateTempo(found), key: estimateKey(found) } : { tempo: null, key: null });
}

if (process.argv.includes('--report')) {
  console.log(JSON.stringify({ tempo: { tune: measure(guesses, references, 'bpm', 'tune'), held: measure(guesses, references, 'bpm', 'held') },
    key: { tune: measure(guesses, references, 'key', 'tune'), held: measure(guesses, references, 'key', 'held') } }, null, 1));
}

const songs = {};
const count = { tempo: { estimated: 0, checked: 0, unknown: 0 }, key: { estimated: 0, checked: 0, unknown: 0 } };
for (const key of [...library.songs.keys()].sort()) {
  const guess = guesses.get(key);
  const reference = references[key] ?? {};
  // A published value is never contradicted: it is used instead of the estimate.
  const bpm = reference.bpm ?? guess.tempo?.bpm ?? null;
  const name = cleanKey(reference.key) ?? guess.key?.key ?? null;
  const kind = (checked, value) => (value === null ? null : checked ? 'c' : 'e');
  const line = [bpm, kind(reference.bpm, bpm), name, kind(reference.key, name), name ? tunings[key]?.down ?? 0 : 0];
  count.tempo[{ c: 'checked', e: 'estimated' }[line[1]] ?? 'unknown'] += 1;
  count.key[{ c: 'checked', e: 'estimated' }[line[3]] ?? 'unknown'] += 1;
  if (bpm === null && name === null) continue;
  while (line.length && !line.at(-1)) line.pop();
  songs[key] = line;
}
const text = `{"version":1,"songs":{\n${Object.entries(songs).map(([key, line]) => `${JSON.stringify(key)}:${JSON.stringify(line)}`).join(',\n')}\n}}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(at(OUT), 'utf8') !== text) { console.error('facts.json is out of date. Run: node tools/make_tempos.mjs'); process.exit(1); }
} else if (!process.argv.includes('--report')) writeFileSync(at(OUT), text);
console.log(JSON.stringify(count));
