// The converter over the whole dataset, and the bundled library that it makes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describe, LABELS, PARTS, resolve, volumeLimit } from '../app/assets/www/core/tones.js';
import { build, text } from '../tools/convert_tones.mjs';
import { convert, readEffects, readPickup, readSources } from '../tools/tone_rules.mjs';
import { effects } from './support.js';

const file = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const dataset = JSON.parse(file('../tools/data/guitar-tones.json'));
const library = JSON.parse(file('../app/assets/www/tones/library.json'));
const entry = (song, artist, change = {}) => ({ ...dataset.find((e) => e.song === song && e.artist.includes(artist) && Object.entries(change.where ?? {}).every(([k, v]) => e[k] === v)), ...change.set });
const amp = (tone) => tone.blocks.AMP[0];

test('every entry becomes a valid tone', () => {
  assert.equal(dataset.length, 1252);
  for (const raw of dataset) {
    const tone = convert(raw);
    const where = `${tone.song}, ${tone.artist}`;
    resolve(effects, tone.blocks); // model names, setting names and ranges
    assert.ok([1, 2, 3, 4, 5].includes(tone.pickup), where);
    assert.ok(tone.label === (tone.sources.length ? 'researched' : 'estimated'), where);
    assert.ok(tone.part in PARTS, where);
    assert.ok(tone.blocks.AMP[1].Volume <= volumeLimit(tone.blocks), `${where} is too loud`);
    assert.ok(tone.blocks.AMP[1].Volume >= 28, `${where} is too quiet`);
    assert.ok(Object.entries(tone.blocks.AMP[1]).every(([name, v]) => name === 'Notch' || (v >= 10 && v <= (name === 'Volume' ? 84 : 76))), where);
    assert.equal(tone.blocks.CAB === undefined, amp(tone) === 'Acoustic Amp', where);
    assert.match(describe(tone.blocks), /^An? .+ sound.+\.$/);
  }
});

test('the bundled library is up to date, deterministic, and has unique IDs', () => {
  const first = text(build());
  assert.equal(first, text(build()));
  assert.equal(file('../app/assets/www/tones/library.json'), first, 'run: node tools/convert_tones.mjs');
  assert.equal(library.length, 1257);
  assert.equal(new Set(library.map((t) => t.id)).size, 1257);
  assert.equal(library.filter((t) => t.label === 'hand').length, 5);
  assert.ok(library.every((t) => t.label in LABELS && t.label !== 'ear'), 'nothing claims to be checked by ear');
});

test('hand-made tones stay within the volume limit too', () => {
  for (const tone of library.filter((t) => t.label === 'hand')) { resolve(effects, tone.blocks); assert.ok(tone.blocks.AMP[1].Volume <= volumeLimit(tone.blocks), tone.id); }
});

test('no effect in the dataset disappears without a note', () => {
  const unknown = dataset.flatMap((e) => readEffects(e).unmapped);
  assert.deepEqual(unknown, ['modulation (multi-effects)']);
  const strange = convert({ ...dataset[0], effects: ['Ring modulator <b>', 'octave', 'talk-box', 'whammy', 'rotary speaker (Leslie)', 'EBow (sustainer)'] });
  assert.ok(strange.cannot.some((c) => c.includes('Ring modulator <b>')));
  for (const word of ['Octave', 'Talk box', 'Pitch', 'Rotary', 'Sustainer']) assert.ok(strange.cannot.some((c) => c.startsWith(word)), word);
});

test('a second modulation effect is listed, not dropped', () => {
  const tone = convert({ ...dataset[0], effects: ['chorus', 'flanger'] });
  assert.equal(tone.blocks.MOD[0], 'Chorus');
  assert.ok(tone.cannot.some((c) => c.startsWith('Flanger')));
});

test('spellings of the same effect give the same result', () => {
  for (const name of ['noise_gate', 'noise-gate', 'noise gate', 'Boss NS-2 noise gate']) assert.equal(readEffects({ effects: [name] }).gate, true, name);
  assert.equal(readEffects({ effects: ['light overdrive'] }).drive, true);
  assert.equal(readEffects({ effects: ['distortion'] }).drive, false, 'on its own this is the amp’s distortion');
});

test('pickup text to a position on the 5-way switch', () => {
  const position = (pickup, options) => readPickup({ pickup, original_gear: { guitar: '' } }, options).pickup;
  for (const [text2, wanted] of [['Bridge pickup', 1], ['bridge humbucker', 1], ['neck humbucker (woman tone)', 5], ['Neck pickup (Position 5)', 5], ['Position 4 (neck + middle)', 4],
    ['Position 2 (bridge + middle)', 2], ['bridge/middle (bright, jangly)', 2], ['neck/middle single-coil', 4], ['middle/neck single-coil', 4], ['middle single-coil', 3],
    ['bridge/neck (Les Paul)', 1], ['neck/bridge (bright, clean)', 5], ['both pickups', 2]]) assert.equal(position(text2), wanted, text2);
  assert.equal(position('both pickups', { clean: true }), 4);
  assert.equal(position('', { clean: true }), 4);
  assert.match(readPickup({ pickup: '' }).tip, /not known/);
  assert.match(readPickup({ pickup: 'bridge humbucker' }).tip, /humbucker/);
  assert.match(readPickup({ pickup: 'acoustic' }, { clean: true, acoustic: true }).tip, /acoustic guitar/);
  const seen = new Set(dataset.map((e) => convert(e).pickup));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5]);
});

test('only real addresses count as sources', () => {
  assert.deepEqual(readSources({ sources: ['source: turn0search1', 'source from web.run', 'Wikipedia Cliff Burton equipment', 'javascript:alert(1)', 5, null] }), []);
  assert.deepEqual(readSources({ sources: ['https://equipboard.com/x', 'equipboard.com/x', 'http://a.org/b?c=1'] }), ['equipboard.com/x', 'a.org/b?c=1']);
  assert.equal(library.filter((t) => t.label === 'researched').length, dataset.filter((e) => readSources(e).length).length);
});

test('damaged entries are clamped or refused', () => {
  const base = dataset[0];
  const wild = convert({ ...base, amp_settings: { gain: 99, bass: -4, mid: '7', treble: NaN, presence: null, reverb: 1e9 }, effects: null, sources: 'x', confidence: {}, pickup: 7, original_gear: null });
  resolve(effects, wild.blocks);
  assert.ok(wild.blocks.AMP[1].Volume <= volumeLimit(wild.blocks));
  assert.throws(() => convert({ ...base, song: ' \u202e ' }));
  assert.throws(() => convert({ ...base, artist: null }));
});

test('well-known songs get a sensible amp', () => {
  const expected = [['Sultans of Swing', 'Dire Straits', 'American Clean'], ['Boys Don\'t Cry', 'The Cure', 'Jazz Sound'], ['Every Breath You Take (Remastered 2003)', 'Police', 'Jazz Sound'],
    ['Enter Sandman', 'Metallica', 'American Gain Stack'], ['Raining Blood', 'Slayer', 'British Lead'], ['Bleed', 'Meshuggah', 'US Metal'], ['Eruption', 'Van Halen', 'British Lead'],
    ['Wonderwall', 'Oasis', 'Acoustic Amp'], ['Blackbird', 'Beatles', 'Acoustic Amp'], ['Hallelujah', 'Buckley', 'American Clean'], ['Day Tripper', 'Beatles', 'Yellow Tweed'],
    ['Green Onions', 'Booker', 'Yellow Tweed'], ['Le Freak', 'Chic', 'American Clean'], ['Misirlou', 'Dick Dale', 'American Clean'], ['Seven Nation Army', 'White Stripes', 'Vintage Drive']];
  for (const [song, artist, model] of expected) assert.equal(amp(convert(entry(song, artist))), model, song);
  assert.equal(convert(entry('Where the Streets Have No Name', 'U2')).blocks.CAB[0], 'Voks 2x12');
  assert.equal(convert(entry('Misirlou', 'Dick Dale')).blocks.RVB[1].Mix, 46);
});

test('bass parts that are filed as clean or distorted use the bass amp', () => {
  const parts = dataset.filter((e) => !('reverb' in e.amp_settings));
  assert.equal(parts.length, 19);
  for (const e of parts) { assert.equal(amp(convert(e)), 'Bass Amp'); assert.equal(convert(e).part, 'bass'); }
});

test('more gain means more drive and never more volume', () => {
  for (const name of ['Marshall JCM800', 'Fender Twin Reverb', 'Mesa/Boogie Dual Rectifier', 'Vox AC30', 'high-gain amp']) {
    let before = null;
    for (let gain = 3; gain <= 9.5; gain += 0.5) {
      const tone = convert({ ...dataset[0], tone_type: 'distorted', effects: [], amp_settings: { ...dataset[0].amp_settings, gain }, original_gear: { amp: name, guitar: '', notes: '' } });
      const now = { model: amp(tone), ...tone.blocks.AMP[1] };
      if (before?.model === now.model) { assert.ok(now.Drive >= before.Drive, name); assert.ok(now.Volume <= before.Volume, name); }
      before = now;
    }
  }
});

// From the first listening test on a Solo: Purple Rain (rhythm) at 72 and Pride
// and Joy at 56 were too quiet next to Purple Rain (solo) at 52 and Enter Sandman at 40.
test('clean tones get more volume than driven ones', () => {
  const volume = (song, part) => library.find((t) => t.song === song && t.part === part).blocks.AMP[1].Volume;
  assert.ok(volume('Purple Rain', 'rhythm') >= 80);
  assert.ok(volume('Pride and Joy', 'riff') >= 65);
  assert.ok(volume('Purple Rain', 'solo') <= 48);
  assert.ok(volume('Enter Sandman', 'riff') <= 35);
});
