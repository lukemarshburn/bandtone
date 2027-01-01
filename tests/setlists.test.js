// Setlists and play mode, with the simulated amp.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSetlist, Player, readMessage, Setlists, statusOf } from '../app/assets/www/core/setlists.js';
import { connect, sleep, writes } from './support.js';

const memory = (text = null) => ({ text, load() { return this.text; }, save(t) { this.text = t; } });
const P = (preset_id, name) => ({ preset_id, name });
const titles = (setlists, id) => setlists.get(id).entries.map((e) => e.title);

function show(store = memory()) {
  const setlists = new Setlists(store);
  const id = setlists.create('Friday');
  const [a, b, c] = [P(52, 'Neck Blues'), P(53, 'Bridge Crunch'), P(54, 'Twin ')].map((p) => setlists.add(id, p));
  return { store, setlists, id, a, b, c };
}

/** Play mode on a connected rig. The clock moves one second per tap unless told otherwise. */
async function stage(options) {
  const rig = connect(options);
  await rig.panel.act('refresh');
  rig.amp.received.length = 0;
  const { setlists, id, a, b, c, store } = show();
  let clock = 0;
  const player = new Player({ setlists, listId: id, inventory: () => rig.panel.state.presets, load: (e) => rig.panel.act('load', e.preset_id, e.preset_name), now: () => (clock += 1000) });
  return { ...rig, setlists, id, a, b, c, store, player };
}

test('create, rename, duplicate, delete', () => {
  const { store, setlists, id } = show();
  const copy = setlists.duplicate(id);
  setlists.rename(copy, '  Saturday  ');
  assert.deepEqual(setlists.lists.map((l) => l.name), ['Friday', 'Saturday']);
  const ids = setlists.lists.flatMap((l) => [l.id, ...l.entries.map((e) => e.id)]);
  assert.equal(new Set(ids).size, ids.length, 'a copy has its own IDs');
  setlists.edit(copy, setlists.get(copy).entries[0].id, { title: 'Changed' });
  assert.equal(titles(setlists, id)[0], 'Neck Blues');
  setlists.remove(id);
  assert.deepEqual(new Setlists(store).lists.map((l) => l.name), ['Saturday']);
  for (const bad of ['', '  ', '\u200b']) { assert.throws(() => setlists.create(bad), /Type a name/); assert.throws(() => setlists.rename(copy, bad), /Type a name/); }
});

test('order, repeated presets, titles and notes', () => {
  const { store, setlists, id, a, b, c } = show();
  const again = setlists.add(id, P(52, 'Neck Blues'), 'Encore');
  setlists.move(id, c, -1);
  setlists.move(id, a, 1);
  setlists.move(id, a, 1);
  assert.deepEqual(titles(setlists, id), ['Twin', 'Bridge Crunch', 'Neck Blues', 'Encore']);
  setlists.move(id, c, -1); // already first
  setlists.move(id, again, 1); // already last
  setlists.move(id, 999, 1);
  assert.deepEqual(titles(setlists, id), ['Twin', 'Bridge Crunch', 'Neck Blues', 'Encore']);
  setlists.edit(id, b, { title: ' ', note: '  capo 2 ' });
  assert.deepEqual([setlists.entry(id, b).title, setlists.entry(id, b).note], ['Bridge Crunch', 'capo 2'], 'an empty title is ignored');
  setlists.removeEntry(id, a);
  assert.deepEqual(titles(new Setlists(store), id), ['Twin', 'Bridge Crunch', 'Encore']);
});

test('stored data is versioned and checked', () => {
  const { store, setlists, id, b } = show();
  setlists.setPlace(id, b);
  assert.equal(JSON.parse(store.text).version, 1);
  const back = new Setlists(store);
  assert.deepEqual(back.lists, setlists.lists);
  assert.deepEqual(back.place, { list: id, entry: b });
  assert.ok(back.create('New') > b, 'IDs are not used twice');
  back.removeEntry(id, b);
  assert.equal(new Setlists(store).place, null, 'a removed song cannot be the place');
  for (const bad of ['nope', '[]', 'null', '5', '{"version":"1"}', '{"version":1}', '{"version":1,"lists":{"a":1}}', '{"version":1,"lists":[null,5,{"id":1},{"id":0,"name":"x"},{"name":"x"}]}']) {
    assert.deepEqual(new Setlists(memory(bad)).lists, [], bad);
  }
  const messy = new Setlists(memory(JSON.stringify({ version: 1, place: { list: 1, entry: 77 }, lists: [{ id: 1, name: 'a\u202eb', entries: [{ id: 1, title: 'same ID' }, { id: 2, title: 'ok', preset_id: 9999, preset_name: 5, note: 'n'.repeat(500) }, { id: 3 }, 7] }] })));
  assert.deepEqual(messy.lists, [{ id: 1, name: 'a b', entries: [{ id: 2, preset_id: 0, preset_name: '', title: 'ok', note: 'n'.repeat(80) }] }]);
  assert.equal(messy.place, null);
});

test('data from a newer app version is never overwritten', () => {
  const store = memory('{"version":2,"lists":[]}');
  const setlists = new Setlists(store);
  assert.throws(() => setlists.create('x'), /newer version/);
  assert.equal(store.text, '{"version":2,"lists":[]}');
});

test('when the phone cannot store it, nothing changes', () => {
  const { store, setlists, id } = show();
  store.save = () => { throw new Error('full'); };
  assert.throws(() => setlists.remove(id));
  assert.equal(setlists.lists.length, 1);
});

test('missing and renamed presets need attention; a rename in the app is followed', () => {
  const { setlists, id, a } = show();
  const status = (inventory) => statusOf(setlists.entry(id, a), inventory);
  assert.equal(status([P(52, 'Neck Blues ')]), 'ok');
  assert.equal(status([P(52, 'Other')]), 'renamed');
  assert.equal(status([P(9, 'Neck Blues')]), 'gone');
  setlists.presetRenamed(52, 'Neck Blues', 'Slow Blues');
  setlists.presetRenamed(53, 'A different name', 'Wrong');
  assert.equal(status([P(52, 'Slow Blues')]), 'ok');
  assert.equal(setlists.get(id).entries[1].preset_name, 'Bridge Crunch');
  setlists.edit(id, a, { preset: P(60, 'New') });
  assert.equal(status([P(60, 'New')]), 'ok');
});

test('playing through a set: one load for each song, and the place is stored', async () => {
  const s = await stage();
  assert.equal(s.player.neighbour(-1).entry, null);
  assert.equal(s.player.neighbour(1).entry.id, s.a);
  assert.equal(await s.player.go(s.a), true);
  assert.equal(s.amp.selected, 52);
  assert.equal(await s.player.go(s.player.neighbour(1).entry.id), true);
  assert.equal(s.player.current, s.b);
  assert.equal(writes(s.amp).length, 2, 'one write for each switch');
  assert.deepEqual(new Setlists(s.store).place, { list: s.id, entry: s.b });
  await s.player.go(s.c);
  assert.equal(s.player.neighbour(1).entry, null);
});

test('the new song is current only after the amp has confirmed it', async () => {
  const s = await stage();
  await s.player.go(s.a);
  const going = s.player.go(s.b);
  assert.deepEqual([s.player.current, s.player.pending], [s.a, s.b]);
  await going;
  assert.deepEqual([s.player.current, s.player.pending], [s.b, null]);
});

test('double taps and taps while busy do nothing', async () => {
  const s = await stage();
  let clock = 0;
  s.player.now = () => clock;
  const first = s.player.go(s.a);
  assert.equal(await s.player.go(s.b), false, 'busy');
  await first;
  clock = 200;
  assert.equal(await s.player.go(s.b), false, 'the second half of a double tap');
  assert.equal(writes(s.amp).length, 1);
  clock = 1000;
  assert.equal(await s.player.go(s.b), true);
});

test('a failed switch is shown, not repeated, and can be tapped again', async () => {
  const s = await stage();
  await s.player.go(s.a);
  s.amp.received.length = 0;
  s.amp.intercept = (request, frames) => (request.feature === 0x3442 ? [] : frames);
  assert.equal(await s.player.go(s.b), false);
  await sleep(150);
  assert.equal(writes(s.amp).length, 1, 'no automatic retry');
  assert.deepEqual([s.player.current, s.player.pending, s.player.failed.entry], [s.a, null, s.b]);
  assert.match(s.player.failed.message, /did not confirm it\. Tap the song/);
  assert.equal(s.panel.state.uncertain, true);
  s.amp.intercept = (request, frames) => frames;
  assert.equal(await s.player.go(s.b), true);
  assert.equal(s.player.failed, null);
  assert.equal(s.panel.state.uncertain, false);
});

test('an entry that needs attention is never loaded, and Next goes past it', async () => {
  const s = await stage();
  s.setlists.edit(s.id, s.b, { preset: P(200, 'Gone') });
  await s.player.go(s.a);
  assert.deepEqual([s.player.neighbour(1).entry.id, s.player.neighbour(1).skipped], [s.c, 1]);
  const before = s.amp.received.length;
  assert.equal(await s.player.go(s.b), false);
  assert.equal(s.amp.received.length, before, 'nothing is sent');
  assert.match(s.player.failed.message, /missing or has another name/);
});

test('a preset that was replaced since the last reading is caught before the load', async () => {
  const s = await stage();
  s.amp.find(53).name = 'Somebody else’s sound';
  assert.equal(await s.player.go(s.b), false);
  assert.equal(writes(s.amp).length, 0);
  assert.match(s.player.failed.message, /another name now/);
  assert.equal(statusOf(s.setlists.entry(s.id, s.b), s.panel.state.presets), 'renamed', 'the list shows it now');
  s.amp.presets = s.amp.presets.filter((p) => p.preset_id !== 54);
  assert.equal(await s.player.go(s.c), false);
  assert.equal(writes(s.amp).length, 0);
});

test('disconnect during a switch, connect again, and carry on at the same song', async () => {
  const s = await stage();
  await s.player.go(s.a);
  s.amp.intercept = (request, frames) => { if (request.feature !== 0x3442) return frames; setTimeout(() => { s.link.close('gone'); s.panel.detach(); }, 1); return []; };
  assert.equal(await s.player.go(s.b), false);
  assert.equal(s.player.current, s.a);
  const next = connect();
  await next.panel.act('refresh');
  const setlists = new Setlists(s.store);
  assert.deepEqual(setlists.place, { list: s.id, entry: s.a });
  const player = new Player({ setlists, listId: s.id, inventory: () => next.panel.state.presets, load: (e) => next.panel.act('load', e.preset_id, e.preset_name) });
  player.current = setlists.place.entry;
  assert.equal(await player.go(player.neighbour(1).entry.id), true);
  assert.equal(player.current, s.b);
});

test('not being able to store the place is not a failed switch', async () => {
  const s = await stage();
  s.store.save = () => { throw new Error('full'); };
  assert.equal(await s.player.go(s.a), true);
  assert.equal(s.player.failed, null);
});

test('a shared setlist links only names that are clear', () => {
  const { setlists, id, a } = show();
  setlists.edit(id, a, { note: '<b>capo 2</b>' });
  const data = readMessage(`Look:\n${setlists.share(id, { 52: 4 })}\nbye`);
  assert.ok(isSetlist(data));
  const other = new Setlists(memory());
  const got = other.get(other.import(data, [P(70, 'Neck Blues'), P(71, 'Twin'), P(72, 'Twin ')]));
  assert.deepEqual(got.entries.map((e) => e.preset_id), [70, 0, 0], 'missing and doubtful names are left open');
  assert.equal(got.entries[0].note, '<b>capo 2</b>', 'kept as plain data');
  assert.throws(() => other.import({ ...data, version: 9 }, []), /newer version/);
  assert.throws(() => other.import({ ...data, name: '' }, []), /name/);
  assert.equal(other.get(other.import({ ...data, entries: Array(999).fill({ title: 'x' }) }, [])).entries.length, 150);
  assert.throws(() => readMessage('x'.repeat(60001)), /too long/);
  assert.throws(() => readMessage('hello'), /No tone or setlist/);
});
