// Song tempos and keys: tapping, ranges, corrections, which song is meant, and
// sending a tempo to the (simulated) amp.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cleanKey, KEYS, keySpoken, keyText, shapesFor, tuningNote } from '../app/assets/www/core/keys.js';
import { Library } from '../app/assets/www/core/library.js';
import { buildRecordingStart, tempoBlock } from '../app/assets/www/core/looper.js';
import { READ_FEATURES } from '../app/assets/www/core/onboard.js';
import { Player, Setlists } from '../app/assets/www/core/setlists.js';
import { Songbook } from '../app/assets/www/core/songbook.js';
import { cleanBpm, forAmp, SongFacts, songInUse, SPEEDS, TapTempo, typedBpm } from '../app/assets/www/core/tempo.js';
import { readShared, shareText } from '../app/assets/www/core/tones.js';
import { connect, effects, sleep, writes } from './support.js';

const memory = (text = null) => ({ text, load() { return this.text; }, save(t) { this.text = t; } });
const tones = JSON.parse(readFileSync(new URL('../app/assets/www/tones/library.json', import.meta.url)));
const tap = (gaps, start = 1000) => { const t = new TapTempo(); let at = start; let r = t.add(at); for (const g of gaps) { at += g; r = t.add(at); } return { ...r, t, at }; };

// ---- Numbers ----

test('a tempo is rounded for the amp, and one outside its range is explained', () => {
  assert.deepEqual(forAmp(94.4), { bpm: 94, problem: '' });
  assert.deepEqual(SPEEDS.map((p) => forAmp(94, p).bpm), [66, 75, 85, 94]);
  assert.equal(forAmp(67.5).bpm, 68);
  for (const edge of [30, 240]) assert.equal(forAmp(edge).problem, '');
  assert.equal(forAmp(240.4).problem, '', 'rounding comes first');
  assert.match(forAmp(241).problem, /30 to 240 BPM, and this is 241\. Use half/);
  assert.match(forAmp(40, 70).problem, /this is 28\. Use double/);
  assert.equal(forAmp(300, 80).problem, '', 'a fast song fits at a lower speed');
});

test('tempos from outside are checked', () => {
  for (const bad of ['94', null, undefined, NaN, Infinity, -94, 0, 19.9, 400.1, 1e9, {}, [94], true]) assert.equal(cleanBpm(bad), null, String(bad));
  assert.equal(cleanBpm(93.96), 94);
  assert.deepEqual(['94', ' 67,5 ', '120.5', '240'].map(typedBpm), [94, 67.5, 120.5, 240]);
  for (const bad of ['', '9', '1e2', '-90', '94bpm', '12.34', '500', '0x50']) assert.equal(typedBpm(bad), null, bad);
});

// ---- Tapping ----

test('tap tempo needs four taps and averages uneven ones', () => {
  assert.deepEqual([[], [500], [500, 500]].map((g) => tap(g).bpm), [null, null, null]);
  assert.equal(tap([500, 500, 500]).bpm, 120);
  assert.equal(tap([640, 625, 650, 632, 645, 638]).bpm, Math.round(60000 / ((640 + 625 + 650 + 632 + 645 + 638) / 6)));
  // With a shaky hand of 25 ms the result stays within 2%.
  let seed = 7;
  const shake = () => { seed = (seed * 16807) % 2147483647; return ((seed / 2147483647) - 0.5) * 50; };
  for (const bpm of [45, 67, 94, 126, 180, 220]) {
    const t = new TapTempo();
    let result;
    for (let i = 0; i < 12; i++) result = t.add(5000 + (i * 60000) / bpm + shake());
    assert.ok(Math.abs(result.bpm / bpm - 1) < 0.02, `${bpm}: ${result.bpm}`);
  }
});

test('tap tempo ignores a double touch, a stray tap and a missed beat', () => {
  assert.equal(tap([500, 500, 40, 460, 500, 500]).bpm, 120, 'double touch');
  assert.equal(tap([500, 500, 1000, 500, 500]).bpm, 120, 'missed beat');
  assert.equal(tap([500, 500, 500, 330, 670, 500, 500]).bpm, 120, 'one early tap');
});

test('tap tempo starts again after a pause, and follows a new speed', () => {
  const first = tap([500, 500, 500, 500]);
  const after = first.t.add(first.at + 2700);
  assert.deepEqual(after, { count: 1, bpm: null });
  assert.equal(tap([1900, 1900, 1900]).bpm, 32, 'slow songs are not a pause');
  assert.equal(tap([500, 500, 500, 500, 500, 800, 800, 800]).bpm, 75);
  first.t.reset();
  assert.equal(first.t.result().count, 0);
});

// ---- Keys ----

test('keys are spelled the way guitarists write them', () => {
  assert.equal(new Set(KEYS).size, 24);
  const same = { 'D#m': 'Ebm', Gb: 'F#', 'A#': 'Bb', 'B♭ minor': 'Bbm', Abm: 'G#m', Cb: 'B', 'E major': 'E', Dbm: 'C#m', 'F# min': 'F#m', 'B#': 'C' };
  for (const [from, to] of Object.entries(same)) assert.equal(cleanKey(from), to, from);
  for (const key of KEYS) { assert.equal(cleanKey(key), key); assert.equal(cleanKey(keyText(key)), key); }
  for (const bad of ['', 'H', 'em', 'E minorish', 'E\n<b>', 5, null, {}, 'Emm', 'E##', 'x'.repeat(100)]) assert.equal(cleanKey(bad), null, String(bad));
  assert.deepEqual([keyText('Bbm'), keySpoken('Bbm'), keySpoken('F#'), keySpoken('E')], ['Bb minor', 'B flat minor', 'F sharp major', 'E major']);
});

test('a guitar that is tuned down gets the key of its shapes', () => {
  assert.equal(shapesFor('Eb', 1), 'E');
  assert.equal(shapesFor('Db', 1), 'D');
  assert.equal(shapesFor('Em', 2), 'F#m');
  assert.equal(tuningNote('Eb', 1), 'Guitar tuned down a half step: play E shapes');
  assert.equal(tuningNote('Eb', 0), '');
});

// ---- What is known, and corrections ----

const BUNDLED = { version: 1, songs: { a: [94, 'e', 'E', 'e', 0], b: [123, 'c', 'Em', 'c', 1], c: [null, null, 'G', 'e', 0], d: [80, 'e'] } };

test('corrections are stored, used first, and can be taken back', () => {
  const store = memory();
  const facts = new SongFacts(BUNDLED, store);
  assert.deepEqual(facts.tempo('a'), { bpm: 94, label: 'estimated' });
  assert.deepEqual(facts.key('b'), { key: 'Em', label: 'checked' });
  assert.deepEqual([facts.tempo('c'), facts.key('d'), facts.tempo('nobody'), facts.tempo(null)], [null, null, null, null], 'nothing is invented');
  assert.deepEqual([facts.tunedDown('a'), facts.tunedDown('b'), facts.tunedDown('zz')], [0, 1, 0]);
  facts.setTempo('a', 47);
  facts.setKey('a', 'Em');
  facts.setTempo('c', 67.5);
  const again = new SongFacts(BUNDLED, store);
  assert.deepEqual([again.tempo('a'), again.key('a'), again.tempo('c')], [{ bpm: 47, label: 'yours' }, { key: 'Em', label: 'yours' }, { bpm: 67.5, label: 'yours' }]);
  again.setTempo('a', null);
  assert.deepEqual([again.tempo('a').bpm, again.key('a').label], [94, 'yours'], 'one goes back, the other stays');
  again.setKey('a', null);
  again.setTempo('c', null);
  assert.deepEqual(JSON.parse(store.text), { version: 1, songs: {} });
});

test('half and double go there and back', () => {
  const facts = new SongFacts(BUNDLED);
  facts.setTempo('a', 135);
  facts.setTempo('a', facts.tempo('a').bpm / 2);
  assert.equal(facts.tempo('a').bpm, 67.5);
  facts.setTempo('a', facts.tempo('a').bpm * 2);
  assert.equal(facts.tempo('a').bpm, 135);
});

test('damaged, hostile or newer stored corrections do no harm', () => {
  for (const text of ['', '{', 'null', '[]', '5', '{"version":1}', '{"version":1,"songs":5}', '{"version":1,"songs":{"a":null,"b":{"bpm":"9"},"c":{"key":"<b>"}}}']) {
    assert.equal(new SongFacts(BUNDLED, memory(text)).own.size, 0, text);
  }
  const newer = memory('{"version":2,"songs":{}}');
  const facts = new SongFacts(BUNDLED, newer);
  assert.throws(() => facts.setTempo('a', 50), /newer version/);
  assert.equal(newer.text, '{"version":2,"songs":{}}');
  const full = new SongFacts(BUNDLED, { load: () => null, save() { throw new Error('full'); } });
  assert.throws(() => full.setTempo('a', 50), /full/);
  assert.equal(full.tempo('a').bpm, 94, 'not used when it could not be stored');
});

test('a shared tempo counts more than an estimate, and less than a checked or own one', () => {
  const facts = new SongFacts(BUNDLED);
  assert.deepEqual(facts.tempo('a', 90), { bpm: 90, label: 'shared' });
  assert.deepEqual(facts.tempo('b', 90), { bpm: 123, label: 'checked' });
  assert.deepEqual(facts.tempo('a', 'x'), { bpm: 94, label: 'estimated' });
  facts.setTempo('a', 95);
  assert.equal(facts.tempo('a', 90).label, 'yours');
});

// ---- Which song ----

test('the song in use: chosen, tried, kept, then the setlist', () => {
  const entry = { id: 1, title: 'X' };
  const all = { picked: 'p', tried: 't', kept: 'k', entry, entrySong: 'e' };
  assert.deepEqual(songInUse(all), { song: 'p', entry: null });
  assert.deepEqual(songInUse({ ...all, picked: null }), { song: 't', entry: null });
  assert.deepEqual(songInUse({ ...all, picked: null, tried: null }), { song: 'k', entry });
  assert.deepEqual(songInUse({ kept: null, entry, entrySong: 'e' }), { song: 'e', entry });
  assert.deepEqual(songInUse({ entry, entrySong: null }), { song: null, entry });
  assert.equal(songInUse({}), null);
});

test('a setlist title finds a song only when it is the only one', () => {
  const library = new Library(tones);
  assert.equal(library.only('back in BLACK').artist, 'AC/DC');
  assert.equal(library.only('Creep'), null, 'two bands have one');
  assert.equal(library.only('My own tune'), null);
  assert.equal(library.only(''), null);
});

// ---- Setlists ----

test('setlists from before tempos load, and keep everything when they are changed', () => {
  const old = '{"version":1,"lists":[{"id":1,"name":"Friday","entries":[{"id":2,"preset_id":52,"preset_name":"Neck Blues","title":"One","note":"capo 2"}]}],"place":{"list":1,"entry":2}}';
  const store = memory(old);
  const setlists = new Setlists(store);
  assert.deepEqual(setlists.entry(1, 2), { id: 2, preset_id: 52, preset_name: 'Neck Blues', title: 'One', note: 'capo 2' });
  assert.ok(!setlists.get(1).follow, 'off by default');
  setlists.setPlace(1, 2);
  assert.deepEqual(JSON.parse(store.text), JSON.parse(old), 'nothing is added');
  setlists.edit(1, 2, { tempo: 88 });
  setlists.setFollow(1, true);
  const again = new Setlists(store);
  assert.deepEqual([again.entry(1, 2).tempo, again.entry(1, 2).note, again.get(1).follow], [88, 'capo 2', true]);
  again.edit(1, 2, { title: 'Two' });
  assert.equal(again.entry(1, 2).tempo, 88);
  const copy = again.duplicate(1);
  assert.deepEqual([again.get(copy).follow, again.get(copy).entries[0].tempo], [true, 88]);
  again.edit(1, 2, { tempo: null });
  again.setFollow(1, false);
  assert.deepEqual(JSON.parse(store.text).lists[0], { id: 1, name: 'Friday', entries: [{ id: 2, preset_id: 52, preset_name: 'Neck Blues', title: 'Two', note: 'capo 2' }] });
});

test('shared setlists carry tempos and keys as untrusted extras', () => {
  const setlists = new Setlists();
  const id = setlists.create('Friday', [{ preset_id: 52, preset_name: 'Neck Blues', title: 'One', note: '', tempo: 88 }, { preset_id: 53, preset_name: 'B', title: 'Two', note: '' }]);
  setlists.setFollow(id, true);
  const text = setlists.share(id, {}, (e) => (e.title === 'Two' ? { tempo: 101, key: 'Em' } : { tempo: 70 }));
  const data = JSON.parse(text.slice(text.indexOf('{')));
  assert.deepEqual(data.entries.map((e) => [e.tempo, e.key]), [[88, undefined], [101, 'Em']], 'the setlist’s own tempo comes first');
  assert.ok(!('follow' in data), 'someone else’s setlist never starts sending tempos');
  const other = new Setlists();
  const got = other.get(other.import({ ...data, follow: true, entries: [...data.entries, { title: 'Bad', tempo: 9999, key: '<img>' }, { title: 'Odd', tempo: '90', key: 7 }] }, []));
  assert.deepEqual(got.entries.map((e) => [e.title, e.tempo, e.key]), [['One', 88, undefined], ['Two', 101, 'Em'], ['Bad', undefined, undefined], ['Odd', undefined, undefined]]);
  assert.ok(!got.follow);
});

test('shared tones carry a tempo and a key as untrusted extras', () => {
  const text = shareText({ ...tones[0], tempo: 57, key_name: 'Bb' });
  const { tone } = readShared(effects, text);
  assert.deepEqual([tone.tempo, tone.key_name], [57, 'Bb']);
  const store = memory();
  new Songbook(store, effects).import(tone);
  const [kept] = new Songbook(store, effects).imported;
  assert.deepEqual([kept.tempo, kept.key_name], [57, 'Bb'], 'kept after a restart');
  const data = JSON.parse(text.slice(text.indexOf('{')));
  for (const bad of [{ tempo: -1, key: 'H' }, { tempo: '57', key: ['E'] }, { tempo: 1e99, key: { a: 1 } }, { tempo: null, key: null }]) {
    const read = readShared(effects, JSON.stringify({ ...data, ...bad })).tone;
    assert.ok(!('tempo' in read) && !('key_name' in read), JSON.stringify(bad));
  }
  const plain = readShared(effects, shareText(tones[0])).tone;
  assert.ok(!('tempo' in plain));
});

// ---- The amp ----

const set = (amp, name, value) => amp.tools.set(READ_FEATURES[name], value);
const bpm = (amp, tool) => amp.tools.get(READ_FEATURES[`${tool}_bpm`])[0];

test('matching sets only the tempo, and only after looking at the looper', async () => {
  const { amp, panel } = connect();
  for (const tool of ['drum', 'metronome']) {
    amp.received.length = 0;
    const result = await panel.act('matchTempo', tool, 94);
    assert.deepEqual([result.value, bpm(amp, tool)], [94, 94]);
    assert.equal(writes(amp).length, 1, 'one write');
    assert.equal(amp.received.length, 5, 'four looper readings first');
    assert.deepEqual(amp.tools.get(READ_FEATURES[`${tool}_enabled`]), [0], 'nothing starts');
  }
  for (const bad of [29, 241, 94.4, '94', NaN]) await assert.rejects(panel.act('matchTempo', 'drum', bad), Error, String(bad));
  await assert.rejects(panel.act('matchTempo', 'tuner', 94));
  assert.equal(bpm(amp, 'drum'), 94);
});

test('a loop in use stops a tempo change, and a stored loop needs a yes', async () => {
  const { amp, panel } = connect();
  const refused = async (loop, text, options) => {
    amp.received.length = 0;
    await assert.rejects(panel.act('matchTempo', 'drum', 94, options), (e) => e.loop === loop && text.test(e.message));
    assert.equal(writes(amp).length, 0);
  };
  set(amp, 'looper_recording_state', [1]);
  await refused('busy', /is recording/, { loopOk: true });
  set(amp, 'looper_recording_state', [0]);
  set(amp, 'looper_recorded_length', [0x10, 0x27]);
  set(amp, 'looper_playback', [1]);
  await refused('busy', /is playing/, { loopOk: true });
  set(amp, 'looper_playback', [0]);
  await refused('stored', /keeps its own tempo/);
  assert.equal((await panel.act('matchTempo', 'drum', 94, { loopOk: true })).value, 94);
  const fine = { verified: true, age_seconds: 1, looper_recording_state: 0, looper_playback: 0, looper_recorded_length: 0, looper_layer_count: 0 };
  assert.equal(tempoBlock(fine), null);
  assert.ok(buildRecordingStart({ ...fine, drum_enabled: false, metronome_enabled: false }));
  for (const odd of [{ verified: false }, { age_seconds: 31 }, { looper_playback: 9 }, { looper_layer_count: undefined }]) assert.throws(() => tempoBlock({ ...fine, ...odd }));
});

test('no answer about the looper means no tempo change', async () => {
  const { amp, panel } = connect();
  amp.intercept = ({ feature }, frames) => (feature === READ_FEATURES.looper_playback ? [] : frames);
  await assert.rejects(panel.act('matchTempo', 'drum', 94), /could not check the looper, so the tempo was not changed/);
  assert.equal(writes(amp).length, 0);
  assert.ok(!panel.state.uncertain);
});

test('a tempo that the amp does not confirm is reported and not repeated', async () => {
  const { amp, panel } = connect();
  await panel.act('refresh');
  amp.intercept = ({ feature, command }, frames) => (feature === READ_FEATURES.drum_bpm && command === 2 ? [] : frames);
  amp.received.length = 0;
  await assert.rejects(panel.act('matchTempo', 'drum', 94), (e) => e.uncertain && /did not confirm/.test(e.message));
  assert.equal(writes(amp).length, 1);
  const busy = panel.act('refresh');
  await assert.rejects(panel.act('matchTempo', 'drum', 94), /Wait for the amp/);
  await busy;
  panel.detach();
  await assert.rejects(panel.act('matchTempo', 'drum', 94), /Connect/);
});

// ---- The metronome follows a setlist ----

async function stage() {
  const rig = connect();
  await rig.panel.act('refresh');
  const setlists = new Setlists();
  const id = setlists.create('Friday');
  const [a, b] = [[52, 'Neck Blues'], [53, 'Bridge Crunch']].map(([preset_id, name]) => setlists.add(id, { preset_id, name }));
  let clock = 0;
  const player = new Player({ setlists, listId: id, inventory: () => rig.panel.state.presets, load: (e) => rig.panel.act('load', e.preset_id, e.preset_name), now: () => (clock += 1000) });
  return { ...rig, player, a, b };
}

test('following sets the metronome without being busy, and starts nothing', async () => {
  const { amp, panel, player, a } = await stage();
  assert.equal(await player.go(a), true);
  amp.received.length = 0;
  const done = panel.followTempo(77);
  assert.equal(panel.busy, false);
  assert.equal(await done, 'set');
  assert.equal(bpm(amp, 'metronome'), 77);
  assert.deepEqual(amp.tools.get(READ_FEATURES.metronome_enabled), [0]);
  assert.equal(writes(amp).length, 1);
  set(amp, 'looper_recording_state', [1]);
  assert.equal(await panel.followTempo(99), 'loop');
  assert.equal(bpm(amp, 'metronome'), 77);
});

test('a song change right away is not refused and ends the following', async () => {
  const { amp, panel, player, a, b } = await stage();
  await player.go(a);
  let current = a;
  const done = panel.followTempo(77, { cancelled: () => current !== a });
  current = b;
  assert.equal(await player.go(b), true);
  assert.equal(await done, 'cancelled');
  assert.equal(panel.state.current.preset_id, 53);
  assert.equal(bpm(amp, 'metronome'), 90, 'no tempo of the song before');
});

test('a failed tempo leaves the song confirmed and editable', async () => {
  const { amp, panel, player, a } = await stage();
  await player.go(a);
  amp.intercept = ({ feature, command }, frames) => (feature === READ_FEATURES.metronome_bpm && command === 2 ? [] : frames);
  assert.equal(await panel.followTempo(77), 'failed');
  assert.deepEqual([player.failed, player.current, panel.state.uncertain, panel.snapshot().editable], [null, a, false, true]);
  amp.intercept = (_, frames) => frames;
  assert.equal(await panel.followTempo(500), 'failed', 'a tempo that the amp cannot do never throws');
  panel.detach();
  assert.equal(await panel.followTempo(77), 'cancelled');
  await sleep(5);
});
