// Makes app/assets/www/tones/library.json from the Guitar Tone Dataset and the
// hand-made tones:
//   node tools/convert_tones.mjs [--check]
// The same input always gives the same bytes. With --check nothing is written;
// it fails when the bundled file is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { Effects } from '../app/assets/www/core/effects.js';
import { resolve } from '../app/assets/www/core/tones.js';
import { convert } from './tone_rules.mjs';

const at = (path) => new URL(path, import.meta.url);
const json = (path) => JSON.parse(readFileSync(at(path), 'utf8'));
const OUT = at('../app/assets/www/tones/library.json');

export function build() {
  const effects = new Effects(json('../app/assets/www/core/effect_catalog.json'));
  const used = new Set();
  const unique = (id) => { let name = id; for (let n = 2; used.has(name); n++) name = `${id}--${n}`; used.add(name); return name; };
  const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const hand = json('hand_made_tones.json').map((tone) => ({ id: unique(`hand--${slug(tone.song)}--${slug(tone.artist)}--${tone.part}`), label: 'hand', ...tone }));
  const converted = json('data/guitar-tones.json').map((entry) => {
    const { page, ...tone } = convert(entry);
    // The dataset's own page name is stable, so favourites survive an update.
    const id = unique(page || `${slug(tone.song)}--${slug(tone.artist)}--${tone.part}`);
    // Leave out what is empty; the app has the same defaults.
    return Object.fromEntries(Object.entries({ id, ...tone }).filter(([, value]) => value !== '' && value !== false && !(Array.isArray(value) && !value.length)));
  });
  const tones = [...hand, ...converted];
  for (const tone of tones) resolve(effects, tone.blocks);
  return tones;
}

/** One tone per line, so changes can be reviewed. */
export const text = (tones) => `[\n${tones.map((tone) => JSON.stringify(tone)).join(',\n')}\n]\n`;

if (process.argv[1] === at(import.meta.url).pathname) {
  const result = text(build());
  if (process.argv.includes('--check')) {
    if (readFileSync(OUT, 'utf8') !== result) { console.error('library.json is out of date. Run: node tools/convert_tones.mjs'); process.exit(1); }
  } else writeFileSync(OUT, result);
  console.log(`${result.split('\n').length - 3} tones, ${Buffer.byteLength(result)} bytes`);
}
