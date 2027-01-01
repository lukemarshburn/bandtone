// The tuner screen in a real Chrome with the simulated amp: what it shows, and
// that every way out of it turns the amp's sound back on.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { open, sleep } from './chrome.mjs';

let page;
const SIZES = { '412x915': [412, 915], '360x740': [360, 740], landscape: [915, 412] };
const shot = async (name) => { if (process.env.SHOTS) await page.shot(`${process.env.SHOTS}/${name}.png`, { settle: false }); };
const check = async (where) => {
  assert.deepEqual(await page.layout(), [], where);
  assert.deepEqual(await page.contrast(), [], where);
  assert.deepEqual(await page.clipped(), [], where);
  assert.deepEqual(await page.problems(), [], where);
  assert.ok(await page.js("(() => { const e = document.querySelector('#tuner-view'); return e.scrollHeight <= e.clientHeight + 1; })()"), `${where}: everything is in view without scrolling`);
};
const OPEN = '00DD020001000600043802000102';
const FREE = '00DD020001000600043802000100';
const sent = (hex) => page.js(`__amp.received.filter((h) => h === '${hex}').length`);
const shows = (text) => page.until(`document.querySelector('#tuner-word').textContent === ${JSON.stringify(text)}`);
const isOpen = () => page.js("document.querySelector('#tuner-dialog').open");
const haptics = () => page.js('__haptics.splice(0)');
const demo = async (tab = 'practice') => {
  await page.js(`import('./core/sim.js').then(({ SimulatedAmp: { prototype: amp } }) => { const real = amp.send; amp.send = function (hex) { window.__amp = this; return real.call(this, hex); }; })`);
  await page.tap('#demo');
  await page.until("document.querySelector('#now-name').textContent !== 'Choose a preset'");
  await page.idle();
  if (tab) await page.tap(`[data-tab="${tab}"]`);
};
const openTuner = async (selector = '.tuner-open') => { await page.tap(selector); await page.until("document.querySelector('#tuner-dialog').hasAttribute('data-on')"); };
/** What the amp hears from now on: a MIDI note and cents, or nothing. */
const play = (midi, cents = 0) => page.js(midi ? `void (__amp.sound = () => ({ frequency: 440 * 2 ** ((${midi} - 69 + ${cents} / 100) / 12), string: 1, result: 0, signal: 1 }))` : 'void (__amp.sound = () => ({ frequency: 0, string: 0, result: 0, signal: 0 }))');
const note = () => page.js("document.querySelector('#tuner-letter').textContent + document.querySelector('#tuner-octave').textContent");
const closed = async (where) => {
  await page.until("!document.querySelector('#tuner-dialog').open");
  await page.idle();
  assert.equal(await page.js('__amp.tunerPage'), 0, where);
  assert.equal(await sent(FREE), 1, where);
  assert.equal(await page.js('__awake.at(-1)'), false, where);
};

before(async () => {
  page = await open();
  await page.preload(`window.__haptics = []; window.__stored = {}; window.__awake = []; window.__copied = [];
    window.AmpNative = { version: () => '0.2.0', connect() {}, disconnect() {}, choose() {}, fix() {}, share() {}, openFile() {}, keepAwake: (on) => __awake.push(on), write() {}, copy: (t) => __copied.push(t),
      loadNotes: () => null, saveNotes: () => true, loadNote: (k) => __stored[k] ?? null, saveNote: (k, t) => { __stored[k] = t; return true; }, haptic: (kind) => { __haptics.push(kind); } };`);
});
after(() => page.close());
beforeEach(async () => { await page.cdp('Emulation.setEmulatedMedia', { features: [] }); await page.size(412, 915); await page.load(); });

for (const [size, [width, height]] of Object.entries(SIZES)) {
  for (const text of size === 'landscape' ? [100, 200] : [100, 130, 200]) {
    test(`every state fits at ${size}, text ${text}%`, async () => {
      await page.size(width, height);
      await page.load();
      if (text > 100) { await page.js(`void (document.documentElement.style.webkitTextSizeAdjust = '${text}%')`); await page.js("dispatchEvent(new Event('resize'))"); }
      const name = `tuner-${size}${text > 100 ? `-${text}` : ''}`;
      await demo();
      if (text === 100) { await check('practice'); await shot(`${name}-practice`); }
      await openTuner();
      await play(null);
      await shows('Play a string');
      await sleep(500);
      await check('silence');
      await shot(`${name}-0-silence`);
      await play(54, -18);
      await shows('Flat');
      await sleep(600);
      await check('flat');
      await shot(`${name}-1-flat`);
      await play(45, 1);
      await shows('In tune');
      await sleep(600);
      await check('in tune');
      await shot(`${name}-2-in-tune`);
      await page.tap('[data-mode="half_step_down"]');
      await play(63, 14);
      await shows('Sharp');
      await sleep(600);
      assert.equal(await note(), 'Eb4');
      await check('guitar');
      await shot(`${name}-3-guitar`);
      await play(40, -270);
      await sleep(900);
      await check('far away');
      await page.js('clearInterval(__amp.measuring)');
      await page.until("!document.querySelector('#tuner-problem').hidden");
      await page.idle();
      await check('problem');
      await shot(`${name}-4-problem`);
    });
  }
}

test('notes, words, needle, reference pitch', async () => {
  await demo();
  await openTuner();
  assert.match(await page.text('#tuner-dialog'), /Your amp is muted while tuning/);
  assert.equal(await page.js('__awake.at(-1)'), true);
  const angle = () => page.js("Number(/rotate\\((-?[\\d.]+)deg/.exec(document.querySelector('#tuner-needle').style.transform)[1])");
  await play(40, -20);
  await shows('Flat');
  await page.until("document.querySelector('#tuner-cents').textContent === '−20 cents'");
  assert.equal(await note(), 'E2');
  assert.match(await page.text('#tuner-hz'), /^81\.5 Hz$/);
  assert.ok(Math.abs(await angle() + 16.8) < 0.5);
  await haptics();
  await play(40, 0);
  await shows('In tune');
  await sleep(900);
  assert.ok(Math.abs(await angle()) < 1);
  assert.deepEqual(await haptics(), ['tick'], 'once');
  assert.match(await page.text('#tuner-say'), /E 2, in tune/);
  await play(40, 30);
  await shows('Sharp');
  await play(null);
  await page.until("document.querySelector('#tuner-dialog').hasAttribute('data-held')");
  assert.equal(await note(), 'E2', 'held while it fades');
  await shows('Play a string');
  assert.equal(await note(), '');
  assert.equal(await angle(), -47, 'the needle rests');
  await play(69);
  await shows('In tune');
  for (let i = 0; i < 2; i += 1) await page.tap('[data-tuner="reference"][data-by="1"]');
  await shows('Flat');
  await page.until('__amp.tools.get(0x3103)[0] === 0x44');
  assert.equal(await page.text('#tuner-reference'), 'A4 = 442 Hz');
  assert.equal(await page.js("__amp.received.filter((h) => h.startsWith('00DD0200') && h.slice(16, 20) === '0331').length"), 1, 'sent once, after the last tap');
  await page.tap('#tuner-close');
  await closed('button');
  await page.tap('[data-group="tuner"]');
  assert.equal(await page.js("document.querySelector('#tool-tuner_reference_hz').value"), '442');
  assert.deepEqual(await page.problems(), []);
});

test('measurements do not redraw the app', async () => {
  await demo('sound');
  await openTuner('.top-tuner button');
  await sleep(300);
  await page.js(`(() => { window.__changes = 0; new MutationObserver((list) => { __changes += list.filter((m) => !document.querySelector('#tuner-dialog').contains(m.target)).length; }).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true }); })()`);
  await sleep(1500);
  assert.equal(await page.js('__changes'), 0);
  await page.tap('#tuner-close');
  await closed('from Sound');
  assert.equal(await page.js("document.querySelector('#view-sound').hidden"), false);
});

test('every way out closes the tuner on the amp', async () => {
  const ways = {
    'close icon': () => page.tap('#tuner-dialog .sheet-head [data-tuner]'),
    back: async () => assert.equal(await page.js('ampApp.back()'), true),
    background: () => page.js("ampApp.event({ type: 'background' })"),
    hidden: () => page.js("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange'))"),
    'Escape key': () => page.js("document.querySelector('#tuner-dialog').dispatchEvent(new Event('cancel', { cancelable: true }))"),
    'closed from elsewhere': () => page.js("document.querySelector('#tuner-dialog').close()"),
    'another tab': () => page.js("document.querySelector('[data-tab=\"volume\"]').click()"),
  };
  for (const [name, leave] of Object.entries(ways)) {
    await page.load();
    await demo();
    await openTuner();
    await leave();
    if (name === 'another tab') await page.until("document.querySelector('#volume-value')?.textContent === '12'");
    await closed(name);
    assert.equal(await page.notice(), '', name);
  }
  // In the middle of opening, and twice.
  await page.load();
  await demo();
  await page.js("document.querySelector('.tuner-open').click()");
  await page.until(`__amp.received.includes('${OPEN}')`);
  await page.js('ampApp.back(); ampApp.back()');
  await closed('while opening');
});

test('play mode: back to the same song', async () => {
  await demo('setlists');
  await page.tap('[data-lists="new"]');
  await page.type('Friday at the pub');
  await page.tap('#name-submit');
  await page.tap('[data-lists="add"]');
  for (const id of [52, 53]) await page.tap(`#picker-list [data-id="${id}"]`);
  await page.tap('#picker-dialog [data-close]');
  await page.tap('[data-lists="play"]');
  await page.tap('#stage-next');
  await page.until("!document.querySelector('.pressed, .confirmed, #stage-status.pending')");
  await check('play mode');
  await shot('tuner-play-mode');
  await openTuner('#stage-dialog [data-tuner="open"]');
  await page.js('ampApp.back()');
  await page.until("!document.querySelector('#tuner-dialog').open");
  await page.idle();
  assert.equal(await sent(FREE), 1);
  assert.ok(await page.js("document.querySelector('#stage-dialog').open"));
  assert.equal(await page.text('#stage-now h2'), 'Neck Blues');
  assert.match(await page.text('#stage-status'), /On the amp/);
  assert.equal(await page.js('__awake.at(-1)'), true, 'play mode still keeps the screen on');
  // A switch during a switch of songs waits for the amp, then opens.
  await page.js("document.querySelector('#stage-next').click(); document.querySelector('#stage-dialog [data-tuner=\"open\"]').click()");
  await page.until("document.querySelector('#tuner-dialog').hasAttribute('data-on')");
  assert.equal(await page.js('__amp.selected'), 53);
  // A song that is switched while the tuner is open: first the sound, then the song.
  await page.js("document.querySelector('#stage-previous').click()");
  await page.until('__amp.selected === 52');
  assert.equal(await page.js('__amp.tunerPage'), 0);
  await page.until("!document.querySelector('#tuner-dialog').open");
  assert.deepEqual(await page.problems(), []);
});

test('unsaved edits are still there afterwards', async () => {
  await demo('sound');
  await page.tap('#sound-state button');
  await page.set('.parameter .range', '63');
  await page.tap('#apply');
  await page.set('.parameter:nth-child(2) .range', '21');
  await openTuner('.top-tuner button');
  await page.tap('#tuner-close');
  await closed('edits');
  assert.equal(await page.js("document.querySelector('.parameter .range').value"), '63');
  assert.equal(await page.js("document.querySelector('.parameter:nth-child(2) .range').value"), '21');
  assert.equal(await page.text('#now-note'), '1 change not applied');
  await page.tap('#undo');
  assert.equal(await page.text('#now-note'), 'Changes not saved');
  await page.tap('#save');
  assert.match(await page.notice(), /Saved/);
});

test('refused while a loop is being recorded', async () => {
  await demo();
  await page.tap('[data-group="looper"]');
  await page.tap('[data-looper="start_recording"]');
  await page.tap('.tuner-open');
  assert.match(await page.text('#tuner-problem'), /loop is being recorded/);
  assert.equal(await sent(OPEN), 0);
  await shot('tuner-recording');
  await page.tap('#tuner-problem [data-tuner="close"]');
  await page.tap('[data-looper="stop_recording"]');
  await openTuner();
});

test('refused while a tone is being sent', async () => {
  await demo(null);
  await page.tap('#song-search');
  await page.type('enter sandman');
  await page.idle();
  await page.tap('#song-list .song');
  await page.js("document.querySelector('[data-songs=\"try\"]').click()");
  await page.js("document.querySelector('.tuner-open').click()");
  assert.match(await page.text('#tuner-problem'), /tone is being sent/);
  assert.equal(await sent(OPEN), 0);
  await page.tap('#tuner-problem [data-tuner="close"]');
});

test('a tuner that gives no readings: message, details, try again', async () => {
  await demo();
  await page.js('void (__amp.measureEvery = 1e8)');
  await openTuner();
  assert.equal(await page.text('#tuner-word'), 'Waiting for the amp');
  await page.until("!document.querySelector('#tuner-problem').hidden");
  await page.idle();
  assert.match(await page.text('#tuner-problem'), /did not open[^]*sent no readings[^]*play again/);
  assert.equal(await page.js('__amp.tunerPage'), 0);
  await page.tap('#tuner-copy');
  const [text] = await page.js('__copied');
  assert.match(text, /^BandTone 0\.2\.0, demo amp\n[^]*0x3804=0102[^]*0 measurements/);
  assert.match(await page.text('#tuner-problem'), /Copied/);
  await page.js('void (__amp.measureEvery = 100)');
  await page.tap('#tuner-again');
  await page.until("document.querySelector('#tuner-letter').textContent");
  await page.js('ampApp.back()');
  await page.until("!document.querySelector('#tuner-dialog').open");
  await page.idle();
  await page.tap('#menu-button');
  await page.tap('#menu-about');
  await page.tap('#about-tuner');
  assert.match(await page.js('__copied.at(-1)'), /The tuner page is closed/);
  await shot('tuner-about');
  await check('about');
});

test('if the amp does not confirm the sound, the player is told, also after leaving', async () => {
  await demo();
  await openTuner();
  await page.js("void (__amp.apply = ((real) => function (feature, v) { return feature === 0x3804 || feature === 0x3100 ? null : real.call(this, feature, v); })(__amp.apply))");
  await page.js("ampApp.back(); document.querySelector('#tuner-dialog').close()");
  await page.until("!document.querySelector('#tuner-problem').hidden && document.querySelector('#tuner-dialog').open", 30000);
  await page.idle();
  assert.match(await page.text('#tuner-problem'), /may still be muted[^]*Leave the tuner on the amp itself/);
  assert.equal(await sent(FREE), 3);
  await check('muted');
  await shot('tuner-muted');
  await page.js('delete __amp.apply; void 0');
  await page.tap('#tuner-again');
  await page.until("!document.querySelector('#tuner-dialog').open");
  assert.equal(await page.js('__amp.tunerPage'), 0);
});

test('a tuner that is opened on the amp appears here, and goes again', async () => {
  await demo('songs');
  await page.js('__amp.setTunerPage(1)');
  await page.until("document.querySelector('#tuner-dialog').open && document.querySelector('#tuner-letter').textContent");
  assert.match(await page.text('#tuner-muted'), /Opened on the amp/);
  await check('followed');
  await page.js('__amp.setTunerPage(0)');
  await page.until("!document.querySelector('#tuner-dialog').open");
  assert.equal(await sent(FREE), 0);
  // Not over another dialog, and not stopped from the background.
  await page.tap('#menu-button');
  await page.js('__amp.setTunerPage(1)');
  await sleep(500);
  assert.equal(await isOpen(), false);
  await page.js("document.querySelector('#menu-dialog').close()");
  await page.until("document.querySelector('#tuner-dialog').open");
  await page.js("ampApp.event({ type: 'background' })");
  assert.equal(await page.js('__amp.tunerPage'), 1);
});

test('connection lost while tuning', async () => {
  await demo();
  await openTuner();
  // The demo ends like a real connection here.
  await page.js("document.querySelector('#exit-demo').click()");
  await page.until("document.querySelector('#status-label').textContent === 'Not connected'");
  assert.equal(await isOpen(), false);
  await page.until('__awake.at(-1) === false');
  assert.deepEqual(await page.problems(), []);
});

test('a real connection that is lost while tuning: a clear message, and closed after connecting again', async () => {
  await page.js(`(async () => { const { SimulatedAmp } = await import('./core/sim.js'); const { Effects } = await import('./core/effects.js');
    const effects = new Effects(await (await fetch('core/effect_catalog.json')).json());
    window.__amp = new SimulatedAmp(effects, { latency: 5, heartbeat: 0 }); __amp.deliver = (hex) => ampApp.event({ type: 'packet', hex });
    AmpNative.write = (id, hex) => { __amp.send(hex); setTimeout(() => ampApp.event({ type: 'write', id, ok: true })); };
    AmpNative.disconnect = () => { __calls.push(__amp.tunerPage); ampApp.event({ type: 'closed', quiet: true, message: 'x' }); }; window.__calls = [];
    ampApp.event({ type: 'ready', mtu: 517 }); })()`);
  await page.idle();
  await page.tap('[data-tab="practice"]');
  await openTuner();
  await page.js("ampApp.event({ type: 'closed', message: 'The connection to the amp was lost.' })");
  assert.equal(await isOpen(), false);
  assert.match(await page.text('#connect-problem'), /lost.*tuner was open.*may still be muted/);
  await check('lost');
  assert.equal(await page.js('__amp.tunerPage'), 2, 'the amp is still muted');
  await page.js("ampApp.event({ type: 'ready', mtu: 517 })");
  await page.until('__amp.tunerPage === 0');
  await page.idle();
  assert.equal(await isOpen(), false);
  // Disconnecting on purpose first gives the sound back.
  await openTuner();
  await page.js("document.querySelector('#menu-disconnect').click()");
  await page.until("document.querySelector('#status-label').textContent === 'Not connected'");
  assert.deepEqual(await page.js('__calls'), [0]);
  assert.deepEqual(await page.problems(), []);
});

test('reduced motion: the needle does not glide', async () => {
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await demo();
  await openTuner();
  assert.match(await page.js("getComputedStyle(document.querySelector('#tuner-needle')).transition"), /^none|0s/);
});
