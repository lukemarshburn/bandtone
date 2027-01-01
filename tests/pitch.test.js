// Note names, cents, and what the tuner shows for real-world measurements.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hzOf, midiOf, nearestNote, noteName, PitchReader, TUNINGS } from '../app/assets/www/core/pitch.js';
import { pluck } from '../app/assets/www/core/tuner_sim.js';

const close = (a, b, within, text) => assert.ok(Math.abs(a - b) <= within, `${text ?? ''} ${a} is not near ${b}`);
const label = ({ letter, accidental, octave }) => `${letter}${accidental}${octave}`;
const at = (midi, cents = 0, reference = 440) => ({ frequency: hzOf(midi + cents / 100, reference), signal: true });
const NONE = { frequency: 0, signal: false };
/** Feed measurements ten times a second and return every view. */
function feed(reader, list, from = 0) { return list.map((m, i) => reader.push(m, from + i * 100)); }
const times = (n, m) => Array.from({ length: n }, () => m);

test('known notes', () => {
  for (const [hz, name] of [[440, 'A4'], [82.4069, 'E2'], [110, 'A2'], [146.832, 'D3'], [195.998, 'G3'], [246.942, 'B3'], [329.628, 'E4'], [30.868, 'B0'], [32.703, 'C1'], [466.164, 'A#4'], [1318.51, 'E6']]) {
    const { midi, cents } = nearestNote(hz);
    assert.equal(label(noteName(midi)), name);
    close(cents, 0, 0.05, name);
  }
  assert.equal(label(noteName(63, true)), 'Eb4');
  assert.equal(label(noteName(63)), 'D#4');
});

test('every note and offset, at every reference pitch', () => {
  for (const reference of [420, 432, 440, 441.5, 442, 460]) {
    assert.equal(nearestNote(reference, reference).midi, 69);
    for (let midi = 23; midi <= 88; midi += 1) {
      for (const cents of [-49, -20, -3, 0, 3, 20, 49]) {
        const found = nearestNote(hzOf(midi + cents / 100, reference), reference);
        assert.equal(found.midi, midi);
        close(found.cents, cents, 1e-6);
      }
    }
  }
  close(nearestNote(440, 432).cents, 31.77, 0.01);
  close(midiOf(880), 81, 1e-9);
});

test('flat, sharp and in tune, with hysteresis', () => {
  const state = (cents) => feed(new PitchReader(), times(6, at(45, cents))).at(-1);
  assert.equal(state(-12).state, 'flat');
  assert.equal(state(-12).cents, -12);
  assert.equal(state(12).state, 'sharp');
  assert.equal(state(2.9).state, 'tune');
  assert.equal(state(3.5).state, 'sharp');
  const reader = new PitchReader();
  assert.equal(feed(reader, times(6, at(45, 1))).at(-1).state, 'tune');
  assert.equal(feed(reader, times(15, at(45, 4.5)), 600).at(-1).state, 'tune', 'a little drift does not count');
  assert.equal(feed(reader, times(15, at(45, 6)), 2100).at(-1).state, 'sharp');
  assert.equal(feed(reader, times(15, at(45, 4.5)), 3600).at(-1).state, 'sharp', 'and it has to come close again');
});

test('one tick when a note settles in tune', () => {
  const reader = new PitchReader();
  const ticks = (views) => views.filter((v) => v?.settled).length;
  assert.equal(ticks(feed(reader, times(30, at(45, 1)))), 1);
  assert.equal(ticks(feed(reader, times(3, at(50, 0)), 3000)), 0, 'not at once');
  assert.equal(ticks(feed(reader, times(20, at(50, 0)), 3300)), 1, 'again for another note');
  assert.equal(ticks(feed(new PitchReader(), times(30, at(45, 10)))), 0);
});

test('noise does not make the note or the number jump', () => {
  const reader = new PitchReader();
  const noise = [3, -2, 1, -3, 2, 0, -1, 3, -3, 1];
  const views = feed(reader, Array.from({ length: 60 }, (_, i) => at(40, -15 + noise[i % 10]))).slice(8);
  for (const view of views) { assert.equal(label(view), 'E2'); close(view.exactCents, -15, 2); }
  let changes = 0;
  views.forEach((v, i) => { if (i && v.cents !== views[i - 1].cents) changes += 1; });
  assert.ok(changes < 15, `${changes} changes`);
});

test('a pitch between two notes does not flicker', () => {
  const views = feed(new PitchReader(), Array.from({ length: 40 }, (_, i) => at(40, 50 + (i % 2 ? 2 : -2)))).filter(Boolean);
  assert.equal(new Set(views.map((v) => v.midi)).size, 1);
});

test('a wrong octave or a single odd value is not shown', () => {
  const reader = new PitchReader();
  feed(reader, times(6, at(40)));
  for (const wrong of [52, 64, 59, 28, 43]) {
    for (const view of feed(reader, [at(wrong), ...times(3, at(40))], 600)) assert.equal(label(view), 'E2', String(wrong));
  }
  for (const view of feed(reader, [...times(3, at(52)), at(40)], 1000)) assert.equal(label(view), 'E2', 'three wrong octaves in a row');
});

test('another string is shown quickly, also one that is an octave away', () => {
  const reader = new PitchReader();
  feed(reader, times(6, at(40)));
  const next = feed(reader, times(4, at(45)), 600);
  assert.equal(label(next[1]), 'A2', 'after 0.2 s');
  const octave = feed(reader, times(6, at(57)), 1000);
  assert.equal(label(octave[3]), 'A3', 'after 0.4 s');
});

test('no note without a signal, and the last one is held while it fades', () => {
  const reader = new PitchReader();
  assert.deepEqual(feed(reader, times(5, NONE)), times(5, null));
  feed(reader, times(6, at(45)), 500);
  const fading = feed(reader, times(20, NONE), 1100);
  assert.ok(fading[3].held && label(fading[3]) === 'A2');
  assert.equal(fading[3].settled, false);
  assert.equal(fading.at(-1), null);
  assert.ok(fading.findIndex((v) => v === null) <= 13);
  assert.equal(reader.push({ frequency: 110, signal: false }, 9000), null, 'a frequency without the signal flag');
  assert.equal(reader.push(at(45), 9100), null, 'one measurement is not a note yet');
});

test('random leaps do not keep an old note alive', () => {
  const reader = new PitchReader();
  feed(reader, times(6, at(45)));
  const wild = feed(reader, Array.from({ length: 30 }, (_, i) => at(50 + (i * 7) % 30)), 600);
  assert.equal(wild.at(-1), null);
});

test('values that are not a pitch are ignored', () => {
  for (const frequency of [NaN, Infinity, -110, 0, 3, 24, 1600, 1e9]) assert.deepEqual(feed(new PitchReader(), times(5, { frequency, signal: true })), times(5, null), String(frequency));
});

test('guitar tunings show the nearest string', () => {
  const strings = (key) => TUNINGS[key].strings.map((n) => label(noteName(n, TUNINGS[key].flats))).join(' ');
  assert.equal(strings('standard'), 'E2 A2 D3 G3 B3 E4');
  assert.equal(strings('half_step_down'), 'Eb2 Ab2 Db3 Gb3 Bb3 Eb4');
  assert.equal(strings('drop_d'), 'D2 A2 D3 G3 B3 E4');
  const reader = new PitchReader();
  reader.setTuning('standard');
  const low = feed(reader, times(6, at(38))).at(-1);
  assert.equal(label(low), 'E2');
  assert.equal(low.string, 0);
  assert.equal(low.cents, -200);
  reader.setTuning('drop_d');
  assert.equal(label(feed(reader, times(3, at(38)), 600).at(-1)), 'D2');
  reader.setTuning(null);
  assert.equal(feed(reader, times(3, at(38)), 900).at(-1).string, null);
  reader.setTuning('half_step_down');
  for (const [i, n] of TUNINGS.half_step_down.strings.entries()) assert.equal(feed(reader, times(5, at(n, 5)), 2000 + i * 500).at(-1).string, i);
});

test('a new reference pitch counts at once', () => {
  const reader = new PitchReader();
  close(feed(reader, times(8, at(45))).at(-1).exactCents, 0, 0.1);
  reader.setReference(442);
  const view = reader.push(at(45), 800);
  close(view.exactCents, -7.85, 0.05);
  assert.equal(view.state, 'flat');
});

test('the simulated guitar: right strings, no wrong octave, each ends in tune', () => {
  for (const reference of [440, 432]) {
    const reader = new PitchReader();
    reader.setReference(reference);
    const seen = new Map();
    let ticks = 0;
    for (let t = 0; t < 18 * 3600; t += 100) {
      const view = reader.push(pluck(t, reference), t);
      if (!view) continue;
      if (view.settled) ticks += 1;
      const count = Math.floor(t / 3600);
      if (t % 3600 > 900 && t % 3600 < 2700) seen.set(count, [...(seen.get(count) ?? []), view]);
    }
    assert.equal(seen.size, 18);
    for (const [count, views] of seen) {
      assert.deepEqual([...new Set(views.map((v) => v.midi))], [TUNINGS.standard.strings[Math.floor(count / 3)]], `pluck ${count}`);
      assert.equal(views.at(-1).state, ['flat', 'sharp', 'tune'][count % 3], `pluck ${count}`);
    }
    assert.ok(ticks >= 6 && ticks <= 9, `${ticks} ticks`);
  }
});
