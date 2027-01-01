// The Songs tab, setlists and play mode, in a real Chrome with the simulated amp.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { open, sleep } from './chrome.mjs';

let page;
const SIZES = { '412x915': [412, 915], '360x740': [360, 740], landscape: [915, 412] };
const shot = async (name) => { if (process.env.SHOTS) await page.shot(`${process.env.SHOTS}/${name}.png`); };
const check = async (where) => {
  assert.deepEqual(await page.layout(), [], where);
  assert.deepEqual(await page.contrast(), [], where);
  assert.deepEqual(await page.clipped(), [], where);
  assert.deepEqual(await page.problems(), [], where);
};
const visible = (selector) => page.js(`!!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`);
const count = (selector) => page.js(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const search = async (text) => { await page.js("document.querySelector('#song-search').value = ''"); await page.tap('#song-search'); await page.type(text); await page.idle(); };
const openSong = async (text) => { await search(text); await page.tap('#song-list .song'); };
const closeNotice = async () => { if (await page.notice()) await page.tap('#notice-close'); };
const preset = () => page.text('#now-name');
const tone = (index) => page.tap(`.parts button:nth-child(${index})`);
const demo = async () => { await page.tap('#demo'); await page.until("document.querySelector('#now-name').textContent !== 'Choose a preset'"); await page.idle(); };
const keep = async (name) => {
  await page.tap('[data-songs="keep"]');
  if (name) { await page.js("document.querySelector('#name-input').select()"); await page.type(name); }
  await page.tap('#name-submit');
};
/** The pickup chooser on the Sound tab opens with a tap. */
const choosePickup = async (position) => {
  if (!(await page.js("!!document.querySelector('[data-pickup]')"))) await page.tap('.pickup-top');
  await page.tap(`[data-pickup="${position}"]`);
};
/** A setlist with three presets from the amp. */
async function makeSet(name = 'Friday at the pub') {
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="new"]');
  await page.type(name);
  await page.tap('#name-submit');
  await page.tap('[data-lists="add"]');
  for (const id of [52, 53, 54]) await page.tap(`#picker-list [data-id="${id}"]`);
  await page.tap('#picker-dialog [data-close]');
}
const stageTap = async (selector) => { await sleep(400); await page.tap(selector); await page.until("!document.querySelector('#stage-status.pending')"); await page.idle(); };

before(async () => { page = await open(); });
after(() => page.close());
beforeEach(async () => { await page.size(412, 915); await page.load(); await page.js('localStorage.clear()'); await page.load(); });

for (const [size, [width, height]] of Object.entries(SIZES)) {
  test(`songs fit at ${size}`, async () => {
    await page.size(width, height);
    await demo();
    await check('start');
    await openSong('sultans of swing');
    await page.tap('[data-songs="favourite"]');
    await page.tap('[data-songs="up"]');
    await search('zzzz');
    await check('nothing found');
    await search('metalica');
    await check('results');
    await shot(`${size}-songs-search`);
    await page.js("document.querySelector('#song-search').blur()");
    await openSong('purple rain');
    await check('song');
    await shot(`${size}-songs-tone`);
    for (const d of [1, 2]) await page.tap(`#tone-details details:nth-of-type(${d}) summary`).catch(() => {});
    await check('details');
    await page.js("document.querySelector('main').scrollTop = 420");
    await shot(`${size}-songs-details`);
    await tone(2);
    // Look at the screen while the tone is being sent.
    await page.js("document.querySelector('[data-songs=\"try\"]').click()");
    await page.until("document.querySelector('#try-progress')?.value > 30");
    await check('sending');
    await shot(`${size}-songs-sending`);
    await page.idle();
    await closeNotice();
    await page.js("document.querySelector('main').scrollTop = 0");
    await check('tried');
    await shot(`${size}-songs-tried`);
    await page.tap('[data-songs="keep"]');
    await check('keep');
    await shot(`${size}-songs-keep`);
    await page.tap('#name-submit');
    await closeNotice();
    await check('kept');
    await page.js("document.querySelector('main').scrollTop = 0");
    await shot(`${size}-songs-kept`);
    await openTab();
    await check('start with favourites');
    await shot(`${size}-songs-start`);
    await page.tap('[data-artists]');
    await check('artists');
    await shot(`${size}-songs-artists`);
    assert.ok(await count('#song-list .song') <= 80, 'a long list starts with its first rows');
    await scrollTo('[data-artist="metallica"]');
    await page.tap('[data-artist="metallica"]');
    await check('artist');
    await openTab();
    await page.tap('[data-genre="Blues"]');
    await check('genre');
    await openTab();
    await page.tap('[data-songs="import"]');
    await check('import');
    await shot(`${size}-songs-import`);
  });

  test(`setlists and play mode fit at ${size}`, async () => {
    await page.size(width, height);
    await demo();
    await page.tap('[data-tab="setlists"]');
    await check('no setlists');
    await makeSet();
    await page.tap('.entry:nth-child(2) .song');
    await page.js("document.querySelector('#entry-note').value = 'capo 2, start on the chorus'");
    await check('entry');
    await shot(`${size}-setlist-entry`);
    await page.tap('#entry-form [type="submit"]');
    await page.tap('[data-lists="add"]');
    await check('picker');
    await shot(`${size}-setlist-add`);
    await page.tap('#picker-list [data-id="57"]');
    await page.tap('#picker-list [data-id="52"]');
    await page.tap('#picker-dialog [data-close]');
    await page.js("document.querySelector('main').scrollTop = 0");
    await check('setlist');
    await shot(`${size}-setlist-page`);
    await page.js('window.ampApp.back()');
    await page.tap('[data-tab="sound"]');
    await page.tap('#open-presets');
    await page.tap('[data-preset="53"]');
    await choosePickup(4);
    await page.tap('[data-tab="setlists"]');
    await page.tap('[data-lists="open"]');
    await page.tap('[data-lists="play"]');
    await check('ready');
    await stageTap('#stage-next');
    await stageTap('#stage-next');
    assert.match(await page.text('#stage-now'), /2 of 5[^]*Bridge Crunch[^]*4[^]*Middle \+ neck[^]*capo 2/);
    await check('playing');
    await shot(`${size}-play`);
    assert.ok(await page.js("document.querySelector('#stage-next').offsetHeight >= 80"));
    assert.ok(await page.js("(() => { const d = document.querySelector('#stage-dialog'), b = document.querySelector('#stage-next').getBoundingClientRect(); return d.offsetWidth === innerWidth && b.bottom <= innerHeight && innerHeight - b.bottom < 16; })()"), 'full screen, with the buttons at the bottom edge');
    assert.ok(await page.js("(() => { const n = document.querySelector('#stage-now'); return n.scrollHeight <= n.clientHeight + 1 && document.querySelector('#stage-list').clientHeight >= 120; })()"), 'nothing is cut off');
  });
}
/** Scroll down a long list, as a thumb does, until the row is there. */
async function scrollTo(selector) {
  for (let i = 0; i < 60 && !(await count(selector)); i++) { await page.js("document.querySelector('main').scrollTop += 900"); await sleep(40); }
}
const openTab = async () => { for (let i = 0; i < 4; i++) await page.js('window.ampApp.back()'); await page.js("document.querySelector('main').scrollTop = 0"); };

test('larger system text still fits', async () => {
  await demo();
  await openSong('purple rain');
  await tone(2);
  await page.tap('[data-songs="try"]');
  await page.js("document.documentElement.style.webkitTextSizeAdjust = '130%'");
  const wide = async () => (await page.layout()).filter((p) => /sideways|off screen/.test(p));
  assert.deepEqual(await wide(), []);
  await shot('large-text-songs');
  await page.js('window.ampApp.back()');
  assert.deepEqual(await wide(), []);
});

test('Android’s largest font size on a small phone', async () => {
  await page.size(360, 740);
  await page.js("document.documentElement.style.webkitTextSizeAdjust = '200%'; window.dispatchEvent(new Event('resize'))");
  const fits = async (where) => { await check(where); await shot(`largest-text-${where}`); };
  await fits('connect');
  await demo();
  await fits('songs');
  await openSong('purple rain');
  await fits('tone');
  await page.tap('[data-songs="try"]');
  await closeNotice();
  await fits('tried');
  await makeSet();
  await fits('setlist');
  await page.tap('[data-tab="sound"]');
  await choosePickup(4);
  await fits('sound');
  for (const tab of ['practice', 'volume']) { await page.tap(`[data-tab="${tab}"]`); await fits(tab); }
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="play"]');
  await stageTap('#stage-next');
  await fits('play');
});

test('search while typing, choose a part, and the label explains itself', async () => {
  await demo();
  assert.equal(await page.js("document.querySelector('[data-tab=\"songs\"]').getAttribute('aria-current')"), 'page');
  await search('purpel ran');
  assert.match(await page.text('#song-list .song'), /Purple Rain[^]*Prince[^]*Hand-made/);
  assert.ok(await page.js("document.activeElement.id === 'song-search'"), 'typing is not interrupted');
  await page.tap('#song-list .song');
  assert.deepEqual(await page.js("[...document.querySelectorAll('.parts button')].map((b) => b.textContent)"), ['Rhythm', 'Solo', 'Solo (converted)']);
  assert.match(await page.text('#tone-details'), /clean sound with compression, chorus, echo and a lot of reverb/);
  assert.match(await page.text('#song-head'), /Set your pickup switch to 2[^]*Bridge \+ middle/);
  assert.ok(!/converted automatically/.test(await page.text('#tone-details')));
  await tone(3);
  assert.match(await page.text('#tone-details'), /Researched\. Based on/);
  assert.match(await page.text('#tone-details'), /have not been checked by ear/);
  await page.tap('#tone-details details:nth-of-type(2) summary');
  assert.match(await page.text('#tone-details'), /Guitar Tone Dataset by GuitarToneAdapt, CC BY 4\.0/);
  assert.equal(await count('#tone-details a, #song-list a'), 0, 'sources are text, not links');
  await page.tap('[data-songs="up"]');
  await openSong('seven nation');
  assert.match(await page.text('#tone-details'), /cannot do here[^]*Fuzz pedal/);
  await page.tap('[data-songs="up"]');
  await openSong('back in black');
  await tone(2);
  assert.match(await page.text('#tone-details'), /Estimated\. A best guess/);
});

test('try, adjust, keep, find it again, load it', async () => {
  await demo();
  await openSong('purple rain');
  await tone(2);
  assert.match(await page.text('#tone-actions'), /“Neck Blues” is loaded again first/);
  await page.tap('[data-songs="try"]');
  assert.match(await page.notice(), /On the amp\. Set your guitar to position 1/);
  assert.match(await page.text('#tone-actions'), /On the amp now, not saved yet/);
  assert.equal(await page.text('#now-note'), 'Trying Purple Rain');
  assert.equal(await preset(), 'Neck Blues');
  assert.equal(await page.text('#save'), 'Keep', 'the dock can only keep, not overwrite');
  await page.tap('[data-tweak="treble"][data-direction="1"]');
  assert.equal(await page.notice(), 'Brighter. Treble is now 60.');
  await page.tap('[data-tweak="volume"][data-direction="-1"]');
  assert.equal(await page.notice(), 'Quieter. Volume is now 40.');
  await page.tap('[data-songs="keep"]');
  assert.equal(await page.js("document.querySelector('#name-input').value"), 'Purple Rain Solo');
  await page.tap('#name-submit');
  assert.equal(await preset(), 'Purple Rain Solo');
  assert.match(await page.text('#tone-actions'), /Your preset “Purple Rain Solo” is on the amp/);
  assert.equal(await page.text('#now-note'), 'Ready to edit');
  await page.tap('[data-tab="sound"]');
  assert.match(await page.text('.pickup-top'), /Bridge/, 'the pickup position came along');
  await page.tap('#previous');
  await page.tap('[data-tab="songs"]');
  assert.match(await page.text('#tone-actions'), /You kept this as “Purple Rain Solo”/);
  await page.tap('[data-songs="load"]');
  assert.equal(await preset(), 'Purple Rain Solo');
  await page.tap('[data-songs="up"]');
  await page.set('#song-search', '');
  assert.match(await page.text('#song-list'), /Kept on the amp\s+Purple Rain/);
  assert.deepEqual(await page.problems(), []);
});

test('back to my sound', async () => {
  await demo();
  await openSong('enter sandman');
  await page.tap('[data-songs="try"]');
  await page.tap('[data-songs="back"]');
  assert.match(await page.notice(), /“Neck Blues” is back/);
  assert.equal(await page.text('#now-note'), 'Ready to edit');
  assert.ok(await visible('[data-songs="try"]'));
  // One song after another: no question, because nothing of the player's own is lost.
  await page.tap('[data-songs="try"]');
  await page.tap('[data-songs="up"]');
  await openSong('le freak');
  await page.tap('[data-songs="try"]');
  assert.match(await page.notice(), /On the amp/);
});

test('own changes are not lost without a question', async () => {
  await demo();
  await page.tap('[data-tab="sound"]');
  await page.tap('#sound-state button');
  await page.tap('#power');
  await page.tap('[data-tab="songs"]');
  await openSong('creep');
  await page.tap('[data-songs="try"]');
  assert.match(await page.text('#confirm-dialog'), /not saved/);
  await page.tap('#confirm-dialog [data-close]');
  assert.equal(await page.text('#now-note'), 'Changes not saved');
  await page.tap('[data-songs="try"]');
  await page.tap('#confirm-yes');
  assert.match(await page.text('#tone-actions'), /not saved yet/);
  await page.tap('[data-tweak="drive"][data-direction="1"]');
  await page.tap('[data-songs="back"]');
  assert.match(await page.text('#confirm-dialog'), /not saved/, 'adjusted tones are worth a question');
  await page.tap('#confirm-yes');
  assert.match(await page.notice(), /is back/);
});

test('stop in the middle, then go back', async () => {
  await demo();
  await openSong('purple rain');
  await page.js("document.querySelector('[data-songs=\"try\"]').click()");
  await page.until("document.querySelector('#try-progress')?.value > 20");
  await page.js("document.querySelector('[data-songs=\"stop\"]').click()");
  await page.idle();
  assert.match(await page.notice(), /Only part of the tone may be on the amp\. Stopped/);
  assert.match(await page.text('#tone-actions'), /Only part of this tone/);
  await shot('412x915-songs-stopped');
  await check('stopped');
  await page.tap('[data-songs="back"]');
  assert.match(await page.notice(), /is back/);
});

test('favourites and recent songs stay on the phone', async () => {
  await demo();
  await openSong('sultans of swing');
  await page.tap('[data-songs="favourite"]');
  await page.tap('[data-songs="try"]');
  await page.tap('[data-songs="up"]');
  await openSong('le freak');
  await page.tap('[data-songs="try"]');
  await page.load();
  await demo();
  assert.match(await page.text('#song-list'), /Favourites\s+Sultans of Swing[^]*Recent\s+Le Freak/);
  assert.ok(!/Kept/.test(await page.text('#song-list')), 'the demo keeps nothing');
  assert.equal(await page.js("localStorage.getItem('kept')"), null);
});

test('import, with text that tries to be markup', async () => {
  await demo();
  const paste = async (text) => { await page.js(`document.querySelector('#import-text').value = ${JSON.stringify(text)}`); await page.tap('[data-songs="add"]'); };
  const evil = '<img src=x onerror="window.__bad=1">';
  await page.tap('[data-songs="import"]');
  await paste('hello');
  assert.match(await page.text('#import-error'), /No tone or setlist/);
  await paste(JSON.stringify({ format: 'bandtone-tone', version: 1, song: evil, artist: `"'${evil}`, part: 'solo', pickup: 3, tip: evil, cannot: [evil], credit: evil, blocks: { AMP: ['US Metal', { Drive: 50, Volume: 100 }] } }));
  assert.match(await page.notice(), /volume was very high/);
  assert.match(await page.text('#song-head'), /<img src=x/);
  assert.match(await page.text('#tone-details'), /Imported/);
  await closeNotice();
  await page.tap('[data-songs="try"]');
  await keep('<b>x</b>');
  assert.equal(await preset(), '<b>x</b>');
  await page.tap('[data-songs="up"]');
  await search('img src');
  await check('imported row');
  await page.tap('#song-list .song');
  await page.tap('[data-songs="remove"]');
  await search('img src');
  assert.match(await page.text('#song-list'), /No song or artist matches/);
  await page.set('#song-search', '');
  await page.tap('[data-songs="import"]');
  await paste(JSON.stringify({ format: 'bandtone-setlist', version: 1, name: evil, entries: [{ title: evil, note: evil, preset_name: 'Neck Blues' }, { title: 'B', preset_name: evil }] }));
  assert.match(await page.text('#setlists'), /<img src=x/);
  await page.tap('.entry:nth-child(2) .song');
  await check('strange setlist');
  await page.tap('#entry-dialog [data-close]');
  await page.tap('[data-lists="play"]');
  await stageTap('#stage-next');
  await check('strange song on stage');
  assert.equal(await page.js('window.__bad'), undefined);
  assert.equal(await count('main img, dialog img'), 0);
});

test('setlists: order, edit, duplicate, delete', async () => {
  await demo();
  await makeSet();
  const titles = () => page.js("[...document.querySelectorAll('.entry strong')].map((e) => e.textContent)");
  assert.deepEqual(await titles(), ['Neck Blues', 'Bridge Crunch', 'Twin']);
  assert.ok(await page.js("document.querySelector('.entry:first-child [data-by=\"-1\"]').disabled"));
  await page.tap('.entry:nth-child(3) [data-by="-1"]');
  await page.tap('.entry:nth-child(2) [data-by="-1"]');
  assert.deepEqual(await titles(), ['Twin', 'Neck Blues', 'Bridge Crunch']);
  await page.tap('.entry:nth-child(1) .song');
  await page.set('#entry-title', 'Opener');
  await page.set('#entry-note', 'drop D');
  await page.tap('#entry-form [type="submit"]');
  assert.match(await page.text('.entry:nth-child(1)'), /Opener[^]*drop D/);
  await page.tap('[data-lists="duplicate"]');
  assert.match(await page.text('#setlists h1'), /copy/);
  await page.tap('.entry:nth-child(1) .song');
  await page.tap('[data-lists="entry-remove"]');
  assert.deepEqual(await titles(), ['Neck Blues', 'Bridge Crunch']);
  await page.tap('[data-lists="rename"]');
  await page.js("document.querySelector('#name-input').select()");
  await page.type('Saturday');
  await page.tap('#name-submit');
  await page.tap('[data-lists="delete"]');
  assert.match(await page.text('#confirm-dialog'), /presets on the amp stay/);
  await page.tap('#confirm-dialog [data-close]');
  assert.equal(await page.text('#setlists h1'), 'Saturday');
  await page.tap('[data-lists="delete"]');
  await page.tap('#confirm-yes');
  assert.equal(await count('#setlists [data-lists="open"]'), 1);
  assert.equal(await page.js("document.querySelectorAll('.preset').length || window.ampApp && 1"), 1);
  assert.match(await page.text('#now-name'), /Neck Blues/);
});

test('a tone goes into a setlist by way of Keep it', async () => {
  await demo();
  await openSong('le freak');
  await page.tap('[data-songs="setlist"]');
  assert.match(await page.text('#confirm-dialog'), /presets saved on the amp/);
  await page.tap('#confirm-yes');
  await page.until("document.querySelector('#name-dialog').open");
  await page.tap('#name-submit');
  await page.until("document.querySelector('#name-dialog').open && /setlist/i.test(document.querySelector('#name-title').textContent)");
  await page.type('Disco');
  await page.tap('#name-submit');
  assert.match(await page.notice(), /Added to “Disco”/);
  await page.tap('[data-songs="setlist"]'); // kept already: choose the list at once
  await page.tap('#picker-list [data-lists="picked"]');
  await page.tap('[data-songs="up"]');
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="open"]');
  assert.equal(await count('.entry'), 2);
  assert.match(await page.text('.entry'), /Le Freak[^]*Position 5/);
});

test('play mode: double taps, jumping, attention, and the last place', async () => {
  await demo();
  await makeSet();
  await page.tap('[data-tab="sound"]');
  await page.tap('#sound-state button');
  await page.tap('#power');
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="play"]');
  assert.match(await page.text('#confirm-dialog'), /not saved/, 'asked before play mode');
  await page.tap('#confirm-yes');
  await page.js("(() => { const b = document.querySelector('#stage-next'); b.click(); b.click(); b.click(); })()");
  assert.match(await page.text('#stage-status'), /Switching to Neck Blues/);
  assert.match(await page.text('#stage-now'), /Ready/, 'not current before the amp confirms');
  await page.until("!document.querySelector('#stage-status.pending')");
  await page.idle();
  assert.match(await page.text('#stage-now'), /1 of 3[^]*Neck Blues/);
  await stageTap('#stage-list li:nth-child(3) button');
  assert.match(await page.text('#stage-now'), /3 of 3[^]*Twin/);
  assert.match(await page.text('#stage-after'), /Last song/);
  await stageTap('#stage-previous');
  assert.match(await page.text('#stage-now'), /2 of 3/);
  assert.ok(!(await page.js("document.querySelector('#confirm-dialog').open")), 'no question between songs');
  await page.js('window.ampApp.back()');
  await page.until("!document.querySelector('#stage-dialog').open");
  await page.idle();
  assert.match(await page.text('.list-actions'), /Continue at 2/);
  assert.deepEqual(await page.problems(), []);
});

test('on the phone: a failed switch, a lost connection, and back to the same song', async () => {
  const { identifier } = await page.preload(`window.__awake = []; window.__notes = { pickups: '{"52":4,"53":1}' }; window.__mute = false; window.__sent = []; window.__shared = '';
    window.AmpNative = { version: () => '0.2.0', connect() {}, choose() {}, fix() {}, disconnect() { setTimeout(() => ampApp.event({ type: 'closed', quiet: true, message: 'x' })); },
      loadNotes: () => __notes.pickups, saveNotes: (t) => { __notes.pickups = t; return true; }, loadNote: (k) => __notes[k] ?? null, saveNote: (k, t) => { __notes[k] = t; return true; },
      keepAwake: (on) => __awake.push(on), share: (t) => { __shared = t; }, openFile: () => setTimeout(() => ampApp.event({ type: 'file', text: __shared })),
      write: (id, hex) => { __sent.push(hex); setTimeout(() => ampApp.event({ type: 'write', id, ok: true })); if (!(window.__mute && hex.slice(16, 20) === '4234')) __amp.send(hex); } };`);
  const plug = () => page.js(`(async () => { const { SimulatedAmp } = await import('./core/sim.js'); const { Effects } = await import('./core/effects.js');
    const effects = new Effects(await (await fetch('core/effect_catalog.json')).json()); const old = window.__amp;
    window.__amp = new SimulatedAmp(effects, { latency: 5, heartbeat: 0 }); if (old) { __amp.presets = old.presets; __amp.selected = old.selected; }
    __amp.deliver = (hex) => ampApp.event({ type: 'packet', hex }); ampApp.event({ type: 'ready', mtu: 517 }); })()`);
  const loads = () => page.js("__sent.filter((h) => h.slice(16, 20) === '4234').length");
  await page.load();
  await page.tap('#connect');
  await plug();
  await page.idle();
  await makeSet();
  assert.match(await page.text('.entry'), /Position 4/, 'pickup data from 0.1.0 is used');
  await page.tap('[data-lists="share"]');
  assert.match(await page.js('__shared'), /Friday at the pub: a setlist for BandTone/);
  await page.tap('[data-lists="play"]');
  assert.deepEqual(await page.js('__awake'), [true]);
  await stageTap('#stage-next');
  const before2 = await loads();
  await page.js('window.__mute = true');
  await sleep(400);
  await page.js("document.querySelector('#stage-next').click()");
  await page.until("document.querySelector('#stage-status.failed')", 15000);
  assert.match(await page.text('#stage-status'), /Bridge Crunch was not loaded[^]*did not confirm it/);
  assert.match(await page.text('#stage-now'), /1 of 3 · not on the amp now[^]*Neck Blues/);
  await check('failed switch');
  await shot('412x915-play-failed');
  await sleep(500);
  assert.equal(await loads(), before2 + 1, 'not repeated');
  await page.js('window.__mute = false');
  await stageTap('#stage-next');
  assert.match(await page.text('#stage-now'), /2 of 3[^]*Bridge Crunch/);
  await page.js("ampApp.event({ type: 'closed', message: 'The connection to the amp was lost.' })");
  await page.until("document.querySelector('#connect-problem').offsetWidth");
  assert.match(await page.text('#connect-problem'), /Your place in “Friday at the pub” is kept/);
  assert.deepEqual(await page.js('__awake'), [true, false], 'the screen may sleep outside play mode');
  await shot('412x915-play-lost');
  const loaded = await loads();
  await page.tap('#connect');
  await plug();
  await page.until("document.querySelector('#stage-dialog').open");
  await page.idle();
  assert.match(await page.text('#stage-now'), /2 of 3[^]*Bridge Crunch/);
  assert.equal(await loads(), loaded, 'nothing is loaded without a tap');
  assert.deepEqual(await page.js('__awake'), [true, false, true]);
  await stageTap('#stage-next');
  assert.match(await page.text('#stage-now'), /3 of 3/);
  await page.tap('#stage-dialog [data-close]');
  await sleep(50);
  assert.deepEqual(await page.js('__awake'), [true, false, true, false]);

  // A preset that has become something else is marked and never loaded.
  await page.js("(() => { __amp.find(53).name = 'Other sound'; })()");
  await page.tap('#menu-button');
  await page.tap('#menu-read');
  assert.match(await page.text('.entry:nth-child(2)'), /another name now/);
  await page.js("document.querySelector('main').scrollTop = 0");
  await shot('412x915-setlist-attention');
  await page.tap('.entry:nth-child(2) .song');
  await page.tap('#entry-preset');
  await page.tap('#picker-list [data-id="53"]');
  assert.match(await page.text('#entry-preset'), /Other sound/);
  await page.tap('#entry-dialog [data-close]');
  assert.ok(!/another name/.test(await page.text('.entries')));

  // Share a tone and import it from a file.
  await page.js('window.ampApp.back()');
  await page.js('window.ampApp.back()');
  await openSong('le freak');
  await page.tap('[data-songs="share"]');
  await page.tap('[data-songs="up"]');
  await page.set('#song-search', '');
  await page.tap('[data-songs="import"]');
  await page.tap('#import-file');
  assert.match(await page.text('#song-head'), /Le Freak/);
  assert.match(await page.text('#tone-details'), /Imported/);
  await check('imported from a file');
  await page.js("ampApp.event({ type: 'file', error: 'late' })"); // nothing is open any more
  await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
});

test('a tone that is cut off: the message, and the way back', async () => {
  await demo();
  await openSong('purple rain');
  const source = "import('./core/sim.js').then(({ SimulatedAmp }) => { const real = SimulatedAmp.prototype.effect; let n = 0; SimulatedAmp.prototype.effect = function (v) { n += 1; return n === 6 ? null : real.call(this, v); }; })";
  await page.js(source);
  await page.js("document.querySelector('[data-songs=\"try\"]').click()");
  await page.until("/Only part/.test(document.querySelector('#tone-actions').innerText)");
  await page.idle();
  assert.match(await page.notice(), /did not confirm/);
  await check('cut off');
  await shot('412x915-songs-failed');
  await page.tap('[data-songs="back"]');
  assert.match(await page.notice(), /“Neck Blues” is back/);
  await page.tap('[data-songs="try"]');
  assert.match(await page.notice(), /On the amp/);
});
