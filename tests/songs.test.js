// Search, grouping, what the phone remembers, and sharing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Library, plain, songKey, toneNames, typos } from '../app/assets/www/core/library.js';
import { PickupNotes } from '../app/assets/www/core/pickups.js';
import { KeptTones, Songbook } from '../app/assets/www/core/songbook.js';
import { PARTS, readShared, shareText } from '../app/assets/www/core/tones.js';
import { esc } from '../app/assets/www/view.js';
import { effects } from './support.js';

const tones = JSON.parse(readFileSync(new URL('../app/assets/www/tones/library.json', import.meta.url)));
const library = new Library(tones);
const top = (query) => { const [song] = library.search(query); return song && `${song.song} - ${song.artist}`; };
const memory = (text = null) => ({ text, load() { return this.text; }, save(t) { this.text = t; } });

test('search forgives case, accents, punctuation, "the" and small typing mistakes', () => {
  for (const [query, wanted] of [['purple rain', 'Purple Rain - Prince'], ['PURPLE  RAIN!', 'Purple Rain - Prince'], ['purpel rain', 'Purple Rain - Prince'], ['prince purple', 'Purple Rain - Prince'],
    ['master of pupets', 'Master of Puppets - Metallica'], ['smels like teen', 'Smells Like Teen Spirit - Nirvana'], ['hotel califronia', 'Hotel California - Eagles'], ['comfortbly num', 'Comfortably Numb - Pink Floyd'],
    ['stairway heaven', 'Stairway to Heaven - Led Zeppelin'], ['sweet child of mine', "Sweet Child O' Mine - Guns N' Roses"], ['спокойная', 'Спокойная ночь - Kino'], ['black bird', 'Blackbird - The Beatles'],
    ['creep stone', 'Creep - Stone Temple Pilots'], ['nirvna come as', 'Come As You Are - Nirvana']]) assert.equal(top(query), wanted, query);
  for (const [query, artist, count] of [['acdc', 'AC/DC', 9], ['ac/dc', 'AC/DC', 9], ['the beatles', 'The Beatles', 8], ['beatles', 'The Beatles', 8], ['led zepplin', 'Led Zeppelin', 10],
    ['guns and roses', /Guns N.? Roses/, 8], ['metalica', 'Metallica', 15], ['motley crue', 'Mötley Crüe', 2], ['blink182', 'blink-182', 7], ['maneskin', 'Måneskin', 3]]) {
    const found = library.search(query);
    assert.ok(found.length >= count, `${query}: ${found.length}`);
    for (const song of found.slice(0, count)) assert.match(song.artist, artist instanceof RegExp ? artist : new RegExp(`^${artist}$`, 'i'), query);
  }
  assert.deepEqual(library.search('zzqqxx'), []);
  assert.deepEqual(library.search('   '), []);
  assert.ok(library.search('the').length > 0);
  for (const odd of ['.*', '(', '\\', '<script>', '🎸', 'x'.repeat(5000)]) assert.ok(Array.isArray(library.search(odd)));
});

test('search is fast enough to run at every key press', () => {
  const start = performance.now();
  for (const query of ['m', 'me', 'met', 'meta', 'metal', 'metali', 'metalic', 'metalica', 'wxyz', 'abcdefghij klmnopqrs']) library.search(query);
  assert.ok((performance.now() - start) / 10 < 60);
});

test('typing distance', () => {
  assert.equal(typos('rain', 'rain', 1), 0);
  assert.equal(typos('rian', 'rain', 1), 1, 'two swapped letters count once');
  assert.equal(typos('numb', 'num', 1), 1);
  assert.ok(typos('abc', 'xyz', 1) > 1);
});

test('one row per song, hand-made first, and every choice has its own name', () => {
  assert.equal([...library.songs.values()].reduce((sum, s) => sum + s.tones.length, 0), 1257);
  const rain = library.search('purple rain')[0];
  assert.deepEqual(toneNames(rain, PARTS), ['Rhythm', 'Solo', 'Solo (converted)']);
  assert.equal(library.search('slow dancing in')[0].tones[0].label, 'hand');
  assert.equal(songKey('Lithium (Live In Amsterdam, 1991)', 'Nirvana'), songKey('Lithium', 'Nirvana'));
  assert.notEqual(songKey('Voodoo Child (Slight Return)', 'X'), songKey('Voodoo Child', 'X'), 'not every bracket is a version');
  assert.equal(songKey("Livin' on a Prayer", 'Bon Jovi'), songKey('Livin on a Prayer', 'Bon Jovi'));
  for (const song of library.songs.values()) {
    const names = toneNames(song, PARTS);
    assert.equal(new Set(names).size, names.length, song.song);
    assert.ok(names.every((n) => n && !n.includes('undefined')));
  }
  assert.equal(plain('Mötley  Crüe'), 'motley crue');
});

test('browsing covers every song', () => {
  assert.equal(library.byArtist().reduce((sum, a) => sum + a.songs.length, 0), library.songs.size);
  assert.equal(library.genres().reduce((sum, g) => sum + g.count, 0), library.songs.size);
  for (const { name, count } of library.genres()) assert.equal(library.inGenre(name).length, count);
});

test('a shared tone survives the trip', () => {
  for (const tone of tones.filter((_, i) => i % 25 === 0)) {
    const { tone: back, lowered } = readShared(effects, `Hi!\n${shareText(tone)}\nSent from my phone`);
    assert.deepEqual(back.blocks, tone.blocks);
    assert.deepEqual([back.song, back.artist, back.pickup, back.label, lowered], [tone.song, tone.artist, tone.pickup, 'imported', false]);
    if (tone.label !== 'hand') assert.match(back.credit, /GuitarToneAdapt.*CC BY 4\.0/);
  }
});

test('imported text is not trusted', () => {
  const good = { format: 'bandtone-tone', version: 1, song: 'S', artist: 'A', pickup: 1, blocks: { AMP: ['US Metal', { Drive: 50, Volume: 40 }] } };
  const read = (change) => readShared(effects, JSON.stringify({ ...good, ...change }));
  assert.equal(read({}).tone.part, 'main');
  for (const bad of ['', 'hello', '{', '[]', 'null', '{}', 'x'.repeat(30000)]) assert.throws(() => readShared(effects, bad), Error, bad.slice(0, 20));
  for (const bad of [{ version: 2 }, { format: 'x' }, { song: '' }, { song: 5 }, { artist: '\u200b' }, { pickup: 6 }, { pickup: '1' }, { blocks: null }, { blocks: { AMP: ['US Metal', { Drive: -1 }] } },
    { blocks: { AMP: ['US Metal', { Drive: 1e99 }] } }, { blocks: { AMP: ['Unknown', {}] } }]) assert.throws(() => read(bad), Error, JSON.stringify(bad));
  const loud = read({ blocks: { AMP: ['US Metal', { Drive: 100, Volume: 100 }] } });
  assert.equal(loud.lowered, true);
  assert.equal(loud.tone.blocks.AMP[1].Volume, 48);
  assert.equal(read({ blocks: { AMP: ['US Metal', {}] } }).tone.blocks.AMP[1].Volume, 48, 'a missing volume is filled in');
  const claims = read({ label: 'ear', sources: ['https://x.y'], id: '../x', part: '__proto__', tip: 'a\u202eb\n<b>', cannot: ['<img>', 5, 'x'.repeat(999)], extra: 1 }).tone;
  assert.equal(claims.label, 'imported');
  assert.equal(claims.part, 'main');
  assert.equal(claims.tip, 'a b <b>');
  assert.deepEqual(claims.cannot.map((c) => c.length), [5, 160]);
  assert.ok(!('sources' in claims) && !('id' in claims) && !('extra' in claims));
  assert.equal(esc('<img src=x onerror="a(\'b\')">&'), '&#60;img src=x onerror=&#34;a(&#39;b&#39;)&#34;&#62;&#38;');
});

test('favourites, recent songs and imports are stored and checked', () => {
  const store = memory();
  const book = new Songbook(store, effects);
  book.toggleFavourite('a|b');
  book.toggleFavourite('c|d');
  book.toggleFavourite('a|b');
  for (let i = 0; i < 12; i++) book.used(`s${i}|x`);
  book.used('s5|x');
  const { tone } = readShared(effects, shareText(tones[0]));
  const added = book.import(tone);
  const again = new Songbook(store, effects);
  assert.deepEqual(again.favourites, ['c|d']);
  assert.equal(again.recent.length, 8);
  assert.equal(again.recent[0], 's5|x');
  assert.deepEqual(again.imported[0].blocks, tones[0].blocks);
  assert.equal(again.import(tone).id, 'import-2');
  again.removeImport(added.id);
  assert.deepEqual(new Songbook(store, effects).imported.map((t) => t.id), ['import-2']);
  for (const bad of ['nope', '[]', 'null', '5', '{"favourites":5,"recent":[1,null,""],"imported":[{"id":"x","text":"{}"},null,{"id":5}]}']) {
    const damaged = new Songbook(memory(bad), effects);
    assert.deepEqual([damaged.favourites, damaged.recent, damaged.imported], [[], [], []], bad);
  }
  const full = { load: () => null, save() { throw new Error('full'); } };
  const failing = new Songbook(full, effects);
  assert.throws(() => failing.toggleFavourite('a|b'));
  assert.deepEqual(failing.favourites, [], 'what is shown is what is stored');
});

test('a kept tone is only offered while its preset is really there', () => {
  const store = memory();
  const kept = new KeptTones(store);
  kept.set(58, { tone: 't', key: 'k', name: 'Rain' });
  const on = (inventory) => new KeptTones(store).on(inventory).map((k) => k.preset_id);
  assert.deepEqual(on([{ preset_id: 58, name: 'Rain ' }]), [58]);
  assert.deepEqual(on([{ preset_id: 58, name: 'Something else' }]), [], 'the ID was used again');
  assert.deepEqual(on([{ preset_id: 57, name: 'Rain' }]), []);
  kept.renamed(58, 'Storm');
  kept.renamed(99, 'Nothing');
  assert.deepEqual(on([{ preset_id: 58, name: 'Storm' }]), [58]);
  for (const bad of ['nope', 'null', '{"58":5,"x":{"tone":"a"},"59":{"tone":"a","key":"b"}}']) assert.deepEqual(new KeptTones(memory(bad)).presets, {});
});

test('updating from 0.1.0: stored pickup choices are read, and the new data has its own keys', () => {
  // Exactly what 0.1.0 wrote: one JSON text under the key "pickups" in "notes".
  assert.deepEqual(new PickupNotes(memory('{"3":5,"52":4,"58":1}')).positions, { 3: 5, 52: 4, 58: 1 });
  const java = readFileSync(new URL('../app/src/app/ampremote/MainActivity.java', import.meta.url), 'utf8');
  assert.match(java, /return notes\(\)\.getString\("pickups", null\);/);
  assert.match(java, /notes\(\)\.edit\(\)\.putString\("pickups", text\)\.commit\(\)/);
  assert.match(java, /getSharedPreferences\("notes", MODE_PRIVATE\)/);
  const keys = /NOTES = Set\.of\((.*)\)/.exec(java)[1];
  assert.ok(!keys.includes('pickups'), 'the new storage cannot overwrite the old key');
  assert.equal(/^APP_ID="(.*)"$/m.exec(readFileSync(new URL('../app.conf', import.meta.url), 'utf8'))[1], 'com.lukemarshburn.bandtone');
});
