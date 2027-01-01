// Matching a song's tempo, and keys, in a real Chrome with the simulated amp.
// The facts are fixed here, so that new measurements do not change the tests.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { open, sleep } from './chrome.mjs';

let page;
const SIZES = { '412x915': [412, 915], '360x740': [360, 740], landscape: [915, 412], 'large-text': [360, 740] };
const FACTS = { version: 1, songs: {
  'sultans of swing|dire straits': [148, 'e', 'Dm', 'e', 0], 'back in black|ac dc': [94, 'e', 'E', 'e', 0], 'purple rain|prince': [57, 'c', 'Bb', 'c', 0],
  'pride and joy|stevie ray vaughan': [124, 'e', 'Eb', 'c', 1], 'paranoid|black sabbath': [326, 'e'] } };
const shot = async (name) => { if (process.env.SHOTS) await page.shot(`${process.env.SHOTS}/${name}.png`); };
const check = async (where) => {
  assert.deepEqual(await page.layout(), [], where);
  assert.deepEqual(await page.contrast(), [], where);
  assert.deepEqual(await page.clipped(), [], where);
  assert.deepEqual(await page.problems(), [], where);
};
const top = () => page.js("document.querySelector('main').scrollTop = 0");
const visible = (selector) => page.js(`!!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`);
const closeNotice = async () => { if (await page.notice()) await page.tap('#notice-close'); };
const openSong = async (text) => { await page.tap('[data-tab="songs"]'); while (!(await visible('#song-search'))) await page.js('window.ampApp.back()'); await page.js("document.querySelector('#song-search').value = ''"); await page.tap('#song-search'); await page.type(text); await page.idle(); await page.tap('#song-list .song'); };
const demo = async () => { await page.tap('#demo'); await page.until("document.querySelector('#now-name').textContent !== 'Choose a preset'"); await page.idle(); };
const matchText = () => page.text('[data-match="set"]');
const practice = async (group = 'metronome') => { await page.tap('[data-tab="practice"]'); await page.tap(`[data-group="${group}"]`); };
const pick = async (text) => { await page.tap('[data-match="pick"]'); await page.tap('#song-picker-search'); await page.type(text); await page.tap('#song-picker-list .song'); };
const own = () => page.js("JSON.parse(localStorage.getItem('facts') ?? 'null')?.songs ?? {}");
/** Taps on the pad with exact times, which a real finger would not give. */
const tapAlong = (gap, count) => page.js(`(() => { let at = 1000; for (let i = 0; i < ${count}; i++, at += ${gap}) { const e = new PointerEvent('pointerdown', { bubbles: true, isPrimary: true }); Object.defineProperty(e, 'timeStamp', { value: at }); [...document.querySelectorAll('[data-tap]')].filter((p) => p.offsetWidth).at(-1).dispatchEvent(e); } })()`);
async function makeSet(names, follow) {
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="new"]');
  await page.type('Friday at the pub');
  await page.tap('#name-submit');
  await page.tap('[data-lists="add"]');
  for (const i of names.keys()) await page.tap(`#picker-list [data-id="${52 + i}"]`);
  await page.tap('#picker-dialog [data-close]');
  for (const [i, name] of names.entries()) {
    await page.tap(`.entry:nth-child(${i + 1}) .song`);
    await page.js(`document.querySelector('#entry-title').value = ${JSON.stringify(name)}`);
    await page.tap('#entry-form [type="submit"]');
  }
  if (follow) await page.tap('[data-lists="follow"]');
}
const stageTap = async (selector) => { await sleep(400); await page.tap(selector); await page.until("!document.querySelector('#stage-status.pending')"); await page.idle(); };
/** What the simulated amp was asked to do, read from the page's own view of it. */
const ampTempo = async () => { await page.tap('[data-do="readGroup"]'); return page.js("document.querySelector('#tool-metronome_bpm, #tool-drum_bpm').value"); };

before(async () => {
  page = await open();
  await page.preload(`{ const real = window.fetch; window.fetch = (url, ...rest) => String(url).endsWith('tones/facts.json') ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify(FACTS))})) : real(url, ...rest); }`);
});
after(() => page.close());
beforeEach(async () => { await page.size(412, 915); await page.load(); await page.js('localStorage.clear()'); await page.load(); });

for (const [size, [width, height]] of Object.entries(SIZES)) {
  test(`tempo and key fit at ${size}`, async () => {
    await page.size(width, height);
    if (size === 'large-text') await page.js("document.documentElement.style.webkitTextSizeAdjust = '200%'; window.dispatchEvent(new Event('resize'))");
    await demo();
    await practice('drum');
    await check('no song');
    await shot(`${size}-tempo-none`);
    await openSong('pride and joy');
    await top();
    await check('song');
    await shot(`${size}-tempo-song`);
    await page.tap('.song-key');
    assert.ok(await page.js("document.querySelector('#scale-dialog').open"));
    await check('scales');
    await shot(`${size}-scales`);
    await page.tap('#scale-dialog [data-close]');
    await page.tap('[data-match="edit"]');
    await check('dialog');
    await shot(`${size}-tempo-dialog`);
    await page.tap('#facts-dialog .primary');
    await page.tap('[data-match="practice"]');
    await top();
    await check('practice');
    await shot(`${size}-tempo-practice`);
    await page.tap('[data-speed="80"]');
    await page.tap('[data-match="set"]');
    await check('matched');
    await page.js("document.querySelector('#match-fix').scrollIntoView({ block: 'start' })");
    await tapAlong(500, 6);
    await closeNotice();
    await check('corrected');
    await shot(`${size}-tempo-corrected`);
    await pick('paranoid');
    await top();
    await check('out of range');
    await shot(`${size}-tempo-range`);
    await pick('enter sandman');
    await top();
    await check('unknown');
    await shot(`${size}-tempo-unknown`);
    await page.tap('[data-match="pick"]');
    await page.tap('#song-picker-search');
    await page.type('black');
    await page.idle();
    await check('picker');
    await shot(`${size}-tempo-picker`);
    await page.tap('#song-picker-dialog [data-close]');
    await makeSet(['Sultans of Swing', 'Back in Black', 'Our own song'], true);
    await page.tap('.entry:nth-child(1) .song');
    await check('entry');
    await shot(`${size}-tempo-entry`);
    await page.tap('#entry-dialog [data-close]');
    await closeNotice();
    await page.tap('[data-tab="sound"]');
    await page.tap('#open-presets');
    await page.tap('[data-preset="52"]');
    if (!(await visible('[data-pickup]'))) await page.tap('.pickup-top');
    await page.tap('[data-pickup="2"]');
    await page.tap('[data-tab="setlists"]');
    await check('setlist');
    await page.js("document.querySelector('.follow').scrollIntoView({ block: 'center' })");
    await shot(`${size}-tempo-setlist`);
    await page.tap('[data-lists="play"]');
    await stageTap('#stage-next');
    await page.until("document.querySelector('#stage-status').innerText.includes('Metronome')");
    await check('playing');
    await shot(`${size}-tempo-play`);
  });
}

test('one tap matches the chosen tool, and nothing starts', async () => {
  await demo();
  await practice('drum');
  assert.match(await page.text('#match'), /Choose a song[^]*Match a song/);
  assert.equal(await visible('#match-fix'), false);
  await pick('back in black');
  assert.equal(await matchText(), 'Match Back in Black, 94 BPM');
  assert.match(await page.text('#match-fix'), /Estimated from recordings/);
  await page.tap('[data-match="set"]');
  assert.equal(await page.notice(), 'Drums set to 94 BPM for Back in Black');
  assert.match(await page.text('#match'), /The drums are set to 94 BPM/);
  assert.equal(await page.js("document.querySelector('[data-set=\"drum_enabled\"][data-value=\"false\"]').getAttribute('aria-pressed')"), 'true');
  assert.equal(await ampTempo(), '94');
  await page.tap('[data-group="metronome"]');
  assert.equal(await page.js("document.querySelector('#tool-metronome_bpm').value"), '90', 'the other tool is left alone');
  await page.tap('[data-group="tuner"]');
  assert.equal(await visible('#match'), false);
  assert.deepEqual(await page.problems(), []);
});

test('practice speed changes what is sent, not the song', async () => {
  await demo();
  await practice();
  await pick('back in black');
  assert.equal(await page.text('.speeds'), '70%\n66 BPM\n80%\n75 BPM\n90%\n85 BPM\n100%\n94 BPM');
  await page.tap('[data-speed="70"]');
  await page.tap('[data-match="set"]');
  assert.equal(await page.notice(), 'Metronome set to 66 BPM for Back in Black');
  assert.equal(await page.js("document.querySelector('#match-fix [data-song-tempo]').value"), '94');
  assert.deepEqual(await own(), {});
  await pick('sultans of swing');
  assert.equal(await matchText(), 'Match Sultans of Swing, 148 BPM', 'another song starts at full speed');
});

test('correct a tempo by button, typing and tapping, and take it back', async () => {
  await demo();
  await practice();
  await pick('back in black');
  await page.tap('#match-fix [data-match="half"]');
  assert.equal(await matchText(), 'Match Back in Black, 47 BPM');
  await page.tap('#match-fix [data-match="double"]');
  await page.tap('#match-fix [data-match="less"]');
  assert.match(await page.text('#match-fix'), /Your tempo[^]*Go back to 94 BPM/);
  assert.deepEqual(await own(), { 'back in black|ac dc': { bpm: 93 } });
  await page.tap('#match-fix [data-song-tempo]');
  await page.js("document.querySelector('#match-fix [data-song-tempo]').select()");
  await page.type('101');
  assert.equal(await matchText(), 'Match Back in Black, 101 BPM');
  // Straight from typing to the button: the first tap must count.
  await page.tap('[data-match="set"]');
  assert.equal(await page.notice(), 'Metronome set to 101 BPM for Back in Black');
  await page.set('#match-fix [data-song-tempo]', '9');
  await page.set('#match-fix [data-song-tempo]', '9', 'change');
  assert.match(await page.notice(), /20 to 400/);
  assert.equal(await page.js("document.querySelector('#match-fix [data-song-tempo]').value"), '101');
  await tapAlong(600, 3);
  assert.match(await page.text('#match-fix [data-tap]'), /1 more/);
  await tapAlong(600, 8);
  assert.match(await page.text('#match-fix [data-tap]'), /100 BPM from 8 taps/);
  assert.equal(await matchText(), 'Match Back in Black, 100 BPM');
  await page.load();
  await demo();
  await practice();
  await pick('back in black');
  assert.equal(await matchText(), 'Match Back in Black, 100 BPM', 'remembered');
  await page.tap('[data-match="reset"]');
  assert.equal(await matchText(), 'Match Back in Black, 94 BPM');
  assert.deepEqual(await own(), {});
  assert.deepEqual(await page.problems(), []);
});

test('a real touch on the pad counts once', async () => {
  await demo();
  await practice();
  await pick('enter sandman');
  await page.tap('#match-fix [data-tap]');
  assert.match(await page.text('#match-fix [data-tap]'), /Keep going, 3 more/);
});

test('an unknown tempo is said, and can be tapped or typed', async () => {
  await demo();
  await practice();
  await pick('enter sandman');
  assert.match(await page.text('#match'), /tempo of this song is not known/);
  assert.equal(await visible('[data-match="set"]'), false);
  assert.ok(await page.js("document.querySelector('#match-fix [data-match=\"half\"]').disabled"));
  await tapAlong(488, 8);
  assert.equal(await matchText(), 'Match Enter Sandman, 123 BPM');
  await page.tap('[data-match="reset"]');
  assert.match(await page.text('#match'), /not known/);
  await openSong('enter sandman');
  assert.match(await page.text('.song-tempo'), /Tempo not known/);
  assert.equal(await visible('[data-match="practice"]'), false);
  assert.equal(await visible('.song-key'), false);
});

test('a tempo outside the amp’s range is explained and not sent', async () => {
  await demo();
  await practice();
  await pick('paranoid');
  assert.match(await page.text('#match'), /30 to 240 BPM, and this is 326/);
  assert.ok(await page.js("document.querySelector('[data-match=\"set\"]').disabled"));
  await page.tap('#match-fix [data-match="half"]');
  assert.equal(await matchText(), 'Match Paranoid, 163 BPM');
  assert.ok(!(await page.js("document.querySelector('[data-match=\"set\"]').disabled")));
});

test('the looper guard says why, and asks about a stored loop', async () => {
  await demo();
  await practice();
  await pick('back in black');
  await page.tap('[data-group="looper"]');
  await page.tap('[data-looper="start_recording"]');
  await page.tap('[data-group="metronome"]');
  await page.tap('[data-match="set"]');
  assert.match(await page.notice(), /looper is recording/);
  await page.tap('[data-group="looper"]');
  await page.tap('[data-looper="stop_recording"]');
  await page.tap('[data-group="metronome"]');
  await page.tap('[data-match="set"]');
  assert.match(await page.notice(), /loop is playing/);
  await page.tap('[data-group="looper"]');
  await page.tap('[data-set="looper_playback"][data-value="stop"]');
  await page.tap('[data-group="metronome"]');
  await page.tap('[data-match="set"]');
  assert.match(await page.text('#confirm-dialog'), /loop on the amp/);
  await page.tap('#confirm-dialog [data-close]');
  assert.equal(await ampTempo(), '90');
  await page.tap('[data-match="set"]');
  await page.tap('#confirm-yes');
  await page.idle();
  assert.equal(await page.notice(), 'Metronome set to 94 BPM for Back in Black');
});

test('the song follows what is on the amp', async () => {
  await demo();
  await openSong('back in black');
  await page.tap('[data-songs="try"]');
  await practice('drum');
  assert.match(await page.text('.match-song'), /Song on the amp[^]*Back in Black/, 'tried');
  await pick('sultans of swing');
  assert.match(await page.text('.match-song'), /Chosen song[^]*Sultans/);
  await openSong('back in black');
  await page.tap('[data-songs="keep"]');
  await page.tap('#name-submit');
  await practice('drum');
  assert.match(await page.text('.match-song'), /Song on the amp[^]*Back in Black/, 'kept; the choice ended with the sound it was made for');
  await page.tap('#previous');
  if (await page.js("document.querySelector('#confirm-dialog').open")) await page.tap('#confirm-yes');
  await page.idle();
  assert.match(await page.text('#match'), /Choose a song/, 'another preset');
});

test('setlist songs: own tempo, play mode, and a metronome that follows only when asked', async () => {
  await demo();
  await makeSet(['Back in Black', 'Sultans of Swing', 'Our own song']);
  await page.tap('.entry:nth-child(2) .song');
  assert.match(await page.js("document.querySelector('#entry-tempo').placeholder"), /148/);
  await page.tap('#entry-tempo');
  await page.type('7');
  await page.tap('#entry-form [type="submit"]');
  assert.match(await page.text('#entry-dialog'), /from 20 to 400/);
  await page.tap('#entry-tempo');
  await page.type('7');
  await page.tap('#entry-form [type="submit"]');
  await page.tap('[data-lists="play"]');
  await stageTap('#stage-next');
  assert.match(await page.text('#stage-now'), /1 of 3 · 94 BPM[^]*Back in Black[^]*E major/);
  await sleep(1300);
  assert.equal(await page.text('#stage-status'), 'On the amp', 'off by default');
  await stageTap('#stage-next');
  assert.match(await page.text('#stage-now'), /2 of 3 · 77 BPM/);
  await page.tap('#stage-dialog [data-close]');
  await practice();
  assert.match(await page.text('#match'), /Sultans of Swing[^]*Match Sultans of Swing, 77 BPM/);
  assert.match(await page.text('#match-fix'), /Set in this setlist[^]*Go back to 148 BPM/);
  assert.equal(await ampTempo(), '90', 'nothing was sent');
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="follow"]');
  await page.tap('[data-lists="play"]');
  await stageTap('#stage-next');
  await page.until("document.querySelector('#stage-status').innerText.includes('Metronome 94 BPM')");
  // Quickly on: no tempo for the song that was passed.
  await stageTap('#stage-next');
  await stageTap('#stage-next');
  await page.until("document.querySelector('#stage-status').innerText.includes('No tempo known')");
  assert.ok(!(await visible('.stage-status.failed')));
  await page.tap('#stage-dialog [data-close]');
  await practice();
  assert.match(await page.text('.match-song'), /Setlist song[^]*Our own song/);
  assert.equal(await ampTempo(), '94');
  assert.equal(await page.js("document.querySelector('[data-set=\"metronome_enabled\"][data-value=\"false\"]').getAttribute('aria-pressed')"), 'true');
  await tapAlong(500, 6);
  assert.equal(await matchText(), 'Match Our own song, 120 BPM');
  assert.deepEqual(await page.problems(), []);
});

test('a tap on the key lists its scales, and a scale opens its page', async () => {
  await demo();
  await page.js('void (window.__opened = [], window.open = (url) => { __opened.push(url); })');
  await openSong('purple rain');
  await page.tap('.song-key');
  assert.equal(await page.text('#scale-title'), 'Scales for Bb major');
  assert.deepEqual(await page.js("[...document.querySelectorAll('.scale-option strong')].map((e) => e.textContent)"), ['Bb major pentatonic', 'G minor pentatonic', 'Bb minor pentatonic']);
  await shot('scales-purple-rain');
  await page.tap('.scale-option:nth-child(2)');
  assert.deepEqual(await page.js('__opened'), ['https://guitarscale.org/g-pentatonic-minor.html']);
  assert.equal(await page.js("document.querySelector('#scale-dialog').open"), false);
  await shot('scales-after');
  await openSong('paranoid');
  assert.equal(await visible('.song-key'), false);
  assert.deepEqual(await page.problems(), []);
});

test('the key beside the name: readable, not amber, and easy to correct', async () => {
  await demo();
  await openSong('pride and joy');
  assert.equal(await page.js("document.querySelector('.song-key .unseen').textContent"), 'Key: E flat major');
  assert.equal(await page.js("document.querySelector('.song-key [aria-hidden]').textContent"), 'Eb major');
  assert.notEqual(await page.js("getComputedStyle(document.querySelector('.song-key')).color"), 'rgb(242, 163, 60)');
  assert.equal(await page.text('.tuned'), 'Guitar tuned down a half step: play E shapes');
  await page.tap('[data-match="edit"]');
  assert.match(await page.text('#facts-key'), /Checked/);
  await page.set('#song-key', 'Em', 'change');
  assert.match(await page.text('#facts-key'), /Your key[^]*Go back to Eb major/);
  await shot('key-corrected');
  await page.tap('#facts-dialog .primary');
  assert.equal(await page.js("document.querySelector('.song-key [aria-hidden]').textContent"), 'E minor');
  await page.tap('[data-match="edit"]');
  await page.tap('[data-match="reset-key"]');
  await page.tap('#facts-dialog .primary');
  assert.equal(await page.js("document.querySelector('.song-key [aria-hidden]').textContent"), 'Eb major');
  assert.deepEqual(await own(), {});
  assert.deepEqual(await page.problems(), []);
});

test('play mode never shrinks a title for the key', async () => {
  await demo();
  await makeSet(['Back in Black', 'Sultans of Swing']);
  await page.tap('[data-lists="play"]');
  for (const [width, height] of [[412, 915], [360, 740], [360, 600], [915, 412]]) {
    await page.size(width, height);
    await stageTap('#stage-next').catch(() => {});
    await sleep(100);
    const sizes = await page.js(`(() => { const box = document.querySelector('#stage-now'), h = box.querySelector('h2'), key = box.querySelector('.stage-key'); const fits = box.scrollHeight <= box.clientHeight; const shown = !key.hidden; const size = h.style.getPropertyValue('--fit'); return { fits, shown, size }; })()`);
    assert.ok(sizes.fits || !sizes.shown, `${width}x${height}: ${JSON.stringify(sizes)}`);
  }
});

test('an imported tone and setlist bring their tempo and key', async () => {
  await demo();
  const text = JSON.stringify({ format: 'bandtone-tone', version: 1, song: 'Garage Jam', artist: 'The Neighbours', part: 'riff', pickup: 2, tempo: 88, key: 'F#m', blocks: { AMP: ['UK Crunch', { Drive: 40 }] } });
  await page.tap('[data-songs="import"]');
  await page.js(`document.querySelector('#import-text').value = ${JSON.stringify(text)}`);
  await page.tap('[data-songs="add"]');
  assert.match(await page.text('.song-tempo'), /88 BPM[^]*From a shared tone/);
  assert.equal(await page.js("document.querySelector('.song-key [aria-hidden]').textContent"), 'F#m'.replace('m', ' minor'));
});

test('the tuner and a setlist tempo: tuning is left alone, and the tempo follows', async () => {
  await demo();
  await makeSet(['Back in Black', 'Sultans of Swing'], true);
  await page.tap('[data-lists="play"]');
  await stageTap('#stage-next');
  await page.tap('#stage-dialog [data-tuner="open"]');
  await page.until("document.querySelector('#tuner-dialog').hasAttribute('data-on')");
  await sleep(1500);
  assert.ok(await page.js("document.querySelector('#tuner-dialog').open && document.querySelector('#tuner-dialog').hasAttribute('data-on')"), 'still tuning');
  await page.tap('#tuner-close');
  await page.until("!document.querySelector('#tuner-dialog').open");
  await page.until("document.querySelector('#stage-status').innerText.includes('Metronome 94 BPM')");
  assert.ok(!(await visible('.stage-status.failed')));
  await page.tap('#stage-dialog [data-close]');
  await practice();
  assert.equal(await ampTempo(), '94');
  // In Practice the tuner covers the tempo tools, and everything is as it was afterwards.
  await page.tap('[data-speed="80"]');
  await page.tap('.tuner-open');
  await page.until("document.querySelector('#tuner-dialog').hasAttribute('data-on')");
  await page.js("document.querySelector('[data-match=\"set\"]').click()");
  assert.ok(await page.js("document.querySelector('#tuner-dialog').hasAttribute('data-on')"), 'Match never ends the tuning');
  await page.tap('#tuner-close');
  await page.until("!document.querySelector('#tuner-dialog').open");
  await closeNotice();
  assert.equal(await matchText(), 'Match Back in Black, 75 BPM');
  await page.tap('[data-match="set"]');
  assert.equal(await page.notice(), 'Metronome set to 75 BPM for Back in Black');
  assert.deepEqual(await page.problems(), []);
});
