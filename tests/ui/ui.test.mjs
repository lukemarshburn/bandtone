// Drives the real screens in Chrome with the simulated amp.
//   CHROME=/path/to/chrome node --test tests/ui/ui.test.mjs
// Set SHOTS=folder to also save screenshots.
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
const current = () => page.text('#now-name');

before(async () => { page = await open(); });
after(() => page.close());
beforeEach(async () => { await page.size(412, 915); await page.load(); });
// The app opens on Songs. The tests of the older screens start on Sound.
const demo = async () => { await page.tap('#demo'); await page.until("document.querySelector('#now-name').textContent !== 'Choose a preset'"); await page.idle(); await page.tap('[data-tab="sound"]'); };
/** The pickup chooser on the Sound tab opens with a tap. */
const choosePickup = async (position) => {
  if (!(await page.js("!!document.querySelector('[data-pickup]')"))) await page.tap('.pickup-top');
  await page.tap(`[data-pickup="${position}"]`);
};
const loadUser = async (id = 52) => {
  await page.tap('#open-presets');
  await page.tap(`[data-preset="${id}"]`);
};

for (const [size, [width, height]] of Object.entries(SIZES)) {
  test(`every screen fits at ${size}`, async () => {
    await page.size(width, height);
    await page.load();
    await check('connect');
    await shot(`${size}-1-connect`);
    await demo();
    await check('saved');
    await loadUser();
    await sleep(100);
    await check('sound');
    await page.tap('#notice-close');
    await page.js("document.querySelector('main').scrollTop = 0");
    await shot(`${size}-2-sound`);
    await choosePickup(2);
    await check('pickup chooser');
    await shot(`${size}-2-pickups`);
    await page.tap('.pickup-top');
    for (const slot of [0, 1, 2, 3, 4, 5, 6, 7]) { await page.tap(`[data-slot="${slot}"]`); await check(`block ${slot}`); }
    await page.tap('[data-slot="3"]');
    await page.tap('.parameter .step[data-step="1"]');
    await page.js("document.querySelector('#editor').scrollIntoView({ block: 'end' })");
    await check('edit waiting');
    await shot(`${size}-3-edit`);
    await page.tap('#apply');
    await page.tap('#notice-close');
    await page.tap('#open-presets');
    await check('presets');
    await shot(`${size}-4-presets`);
    await page.tap('#presets-dialog [data-close]');
    await page.tap('[data-tab="volume"]');
    await check('volume');
    await shot(`${size}-5-volume`);
    await page.tap('[data-tab="practice"]');
    for (const group of ['drum', 'metronome', 'tuner', 'looper']) {
      await page.tap(`[data-group="${group}"]`);
      await check(group);
      if (group === 'drum' || group === 'looper') await shot(`${size}-6-${group}`);
    }
    await page.tap('#menu-button');
    await check('menu');
    await shot(`${size}-7-menu`);
    await page.tap('#menu-save-as');
    await check('name');
    await shot(`${size}-8-save-as`);
    await page.tap('#name-dialog [data-close]');
    await page.tap('#menu-button');
    await page.tap('#menu-about');
    await page.until("document.querySelector('#licences').textContent.includes('OpenJBL')");
    await check('about');
  });
}

test('larger system text still fits', async () => {
  await page.size(412, 915);
  await page.load();
  await demo();
  await loadUser();
  await page.js("document.documentElement.style.webkitTextSizeAdjust = '130%'");
  for (const tab of ['sound', 'volume', 'practice']) {
    await page.tap(`[data-tab="${tab}"]`);
    assert.deepEqual((await page.layout()).filter((p) => /sideways|off screen/.test(p)), [], tab);
    await shot(`large-text-${tab}`);
  }
});

test('the demo is clearly marked and does not touch real pickup notes', async () => {
  assert.equal(await page.text('#status-label'), 'Not connected');
  await demo();
  assert.equal(await page.text('#status-label'), 'Demo amp');
  assert.match(await page.text('#demo-bar'), /simulated amp/);
  await choosePickup(2);
  assert.match(await page.text('.pickup-top'), /Bridge \+ middle/);
  assert.equal(await page.js("localStorage.getItem('pickups')"), null);
  await page.tap('#exit-demo');
  assert.equal(await page.text('#status-label'), 'Not connected');
  assert.equal(await page.js("document.querySelector('.now').offsetHeight"), 0);
});

test('load, edit, change model, switch, save', async () => {
  await demo();
  assert.match(await page.text('#sound-state'), /Load the preset to edit it/);
  assert.ok(await page.js("document.querySelector('#power').disabled && document.querySelector('.range').disabled"));
  await page.tap('#sound-state button');
  assert.equal(await page.text('#sound-state'), '');
  const first = '.parameter:nth-child(1)';
  await page.set(`${first} .range`, '63');
  assert.equal(await page.js(`document.querySelector('${first} .number').value`), '63');
  await page.set('.parameter:nth-child(2) .number', '500'); // clamped
  await page.js("document.querySelector('.parameter:nth-child(2) .number').dispatchEvent(new Event('change', { bubbles: true }))");
  assert.equal(await page.js("document.querySelector('.parameter:nth-child(2) .number').value"), '100');
  assert.equal(await page.text('#apply'), 'Apply 2 changes');
  assert.equal(await page.text('#now-note'), '2 changes not applied');
  await page.tap('#apply');
  assert.equal(await page.text('#now-note'), 'Changes not saved');
  assert.equal(await page.js(`document.querySelector('${first} .range').value`), '63');
  await page.set('#model', '6:3', 'change');
  assert.equal(await page.text('#apply'), 'Change to UK Crunch');
  await page.tap('#undo');
  await page.set('#model', '6:3', 'change');
  await page.tap('#apply');
  assert.match(await page.notice(), /left this block off/);
  assert.equal(await page.js("document.querySelector('#power').getAttribute('aria-checked')"), 'false');
  await page.tap('#power');
  assert.equal(await page.js("document.querySelector('#power').getAttribute('aria-checked')"), 'true');
  await page.tap('#save');
  assert.match(await page.notice(), /Saved/);
  assert.equal(await page.text('#now-note'), 'Ready to edit');
  assert.ok(await page.js("document.querySelector('#save').hidden"));
  assert.deepEqual(await page.problems(), []);
});

test('unsaved changes ask before loading', async () => {
  await demo();
  await loadUser(52);
  await page.tap('#power');
  await page.tap('#next');
  assert.match(await page.text('#confirm-dialog'), /not saved/);
  await shot('412x915-9-confirm');
  await page.tap('#confirm-dialog [data-close]');
  assert.equal(await current(), 'Neck Blues');
  await page.tap('#next');
  await page.tap('#confirm-yes');
  assert.equal(await current(), 'Bridge Crunch');
  await page.tap('#next'); // no question this time
  assert.equal(await current(), 'Twin');
  assert.equal(await page.text('#now-number'), '31');
  await page.tap('#next');
  assert.equal(await page.text('#now-number'), '32');
});

test('search, filter, save as, rename, pickups', async () => {
  await demo();
  await page.tap('#open-presets');
  await page.tap('#search');
  await page.type('twin');
  await page.idle();
  assert.equal(await page.js("document.querySelectorAll('.preset').length"), 2);
  await page.set('#search', '');
  await page.tap('[data-filter="user"]');
  assert.equal(await page.js("document.querySelectorAll('.preset').length"), 7);
  await page.tap('[data-filter="all"]');
  await page.tap('[data-preset="3"]');
  assert.equal(await current(), 'Warm Jazz');
  await choosePickup(5);
  await page.tap('#menu-button');
  assert.ok(await page.js("document.querySelector('#menu-rename').disabled"), 'factory presets cannot be renamed');
  await page.tap('#menu-save-as');
  await page.tap('#name-submit');
  assert.match(await page.text('#name-error'), /Type a name/);
  await page.type('<b>Mine & yours</b>');
  await page.tap('#name-submit');
  assert.equal(await current(), '<b>Mine & yours</b>');
  assert.match(await page.text('.pickup-top'), /Neck/);
  await page.tap('#menu-button');
  await page.tap('#menu-rename');
  await page.js("document.querySelector('#name-input').select()");
  await page.type('Jazz two');
  await page.tap('#name-submit');
  assert.equal(await current(), 'Jazz two');
  assert.equal(await page.text('#now-number'), '35');
  await choosePickup(5); // same position again clears it
  assert.match(await page.text('.pickup-top'), /Not chosen/);
  assert.deepEqual(await page.problems(), []);
});

test('volume and practice tools', async () => {
  await demo();
  await page.tap('[data-tab="volume"]');
  assert.equal(await page.text('#volume-value'), '12');
  await page.tap('[data-volume-step="1"]');
  await page.tap('#set-volume');
  assert.equal(await page.notice(), 'Volume is 13');
  await page.tap('[data-tab="practice"]');
  await page.tap('[data-set="drum_enabled"][data-value="true"]');
  await page.tap('[data-tool-step="1"]');
  await page.tap('[data-apply="drum_bpm"]');
  assert.equal(await page.notice(), 'Tempo: 101 BPM');
  await page.set('#tool-drum_pattern', 'jazz');
  await page.tap('[data-apply="drum_pattern"]');
  await page.tap('[data-group="looper"]');
  await page.tap('[data-looper="start_recording"]');
  assert.match(await page.notice(), /Turn off the drums/);
  await page.tap('[data-group="drum"]');
  await page.tap('[data-set="drum_enabled"][data-value="false"]');
  await page.tap('[data-group="looper"]');
  await page.tap('[data-looper="start_recording"]');
  assert.match(await page.notice(), /Recording/);
  await page.tap('[data-looper="stop_recording"]');
  assert.match(await page.notice(), /4\.2 s/);
  await page.tap('[data-looper="start_recording"]');
  assert.match(await page.notice(), /already has a loop/);
  await page.tap('[data-group="tuner"]');
  await page.set('#tool-tuner_reference_hz', '441.5');
  await page.tap('[data-apply="tuner_reference_hz"]');
  assert.equal(await page.notice(), 'Reference pitch: 441.5 Hz');
  assert.deepEqual(await page.problems(), []);
});

test('back closes dialogs first, then returns to Songs, then leaves', async () => {
  await demo();
  await page.tap('[data-tab="volume"]');
  await page.tap('#open-presets');
  const back = () => page.js('window.ampApp.back()');
  assert.equal(await back(), true);
  assert.equal(await page.js("document.querySelectorAll('dialog[open]').length"), 0);
  assert.equal(await back(), true);
  assert.equal(await page.js("document.querySelector('#view-songs').hidden"), false);
  assert.equal(await back(), false);
});

test('turning the phone keeps edits', async () => {
  await demo();
  await loadUser();
  await page.set('.parameter .range', '63');
  await page.size(915, 412);
  await sleep(100);
  await page.size(412, 915);
  assert.equal(await page.js("document.querySelector('.parameter .range').value"), '63');
  assert.equal(await page.text('#apply'), 'Apply change');
});

test('the Android bridge: connect, choose, use, lose the connection', async () => {
  // A stand-in for AppBridge that answers from the simulated amp.
  const { identifier } = await page.preload(`window.__calls = []; window.__notes = '{"52":4}';
    window.AmpNative = {
      version: () => '0.2.0', loadNote: () => null, saveNote: () => true, keepAwake() {}, connect: () => __calls.push('connect'), choose: (id) => __calls.push('choose ' + id),
      disconnect: () => { __calls.push('disconnect'); setTimeout(() => ampApp.event({ type: 'closed', quiet: true, message: 'x' })); },
      fix: (what) => __calls.push('fix ' + what), loadNotes: () => __notes, saveNotes: (t) => { __notes = t; return true; },
      write: (id, hex) => { __calls.push(hex); if (window.__mute) return; __amp.send(hex); setTimeout(() => ampApp.event({ type: 'write', id, ok: true })); },
    };`);
  await page.load();
  await page.tap('#connect');
  assert.equal(await page.text('#status-label'), 'Connecting');
  await page.js("ampApp.event({ type: 'progress', text: 'Several amps were found.', devices: [{ id: 'a', name: '<i>JBL BandBox Solo</i>', note: 'Strong signal' }, { id: 'b', name: 'JBL BandBox Solo', note: 'Weak signal' }] })");
  assert.equal(await page.js("document.querySelectorAll('.device').length"), 2);
  assert.match(await page.text('.device'), /<i>JBL/);
  await check('device list');
  await shot('412x915-10-choose');
  await page.tap('.device:nth-child(2)');
  await page.js(`(async () => { const { SimulatedAmp } = await import('./core/sim.js'); const { Effects } = await import('./core/effects.js');
    const effects = new Effects(await (await fetch('core/effect_catalog.json')).json());
    window.__amp = new SimulatedAmp(effects, { latency: 5, heartbeat: 0 }); __amp.deliver = (hex) => ampApp.event({ type: 'packet', hex });
    ampApp.event({ type: 'ready', mtu: 517 }); })()`);
  await page.idle();
  await page.tap('[data-tab="sound"]');
  assert.equal(await page.text('#status-label'), 'Connected');
  assert.equal(await current(), 'Neck Blues');
  assert.match(await page.text('.pickup-top'), /Middle \+ neck/, 'pickup notes come from the phone');
  assert.deepEqual(await page.js('__calls.slice(0, 3)'), ['connect', 'choose b', '00DD0200010005004134010001']);
  await choosePickup(1);
  assert.equal(await page.js('__notes'), '{"52":1}');
  await page.tap('#sound-state button');
  await page.tap('#power');
  assert.equal(await page.text('#now-note'), 'Changes not saved');
  // Lose the connection with a change in flight.
  await page.js("(() => { const real = AmpNative.write; AmpNative.write = (id, hex) => { if (hex.slice(16, 20) === '4534') { __calls.push(hex); return; } real(id, hex); }; })()");
  const before = await page.js("__calls.filter((c) => c.slice(16, 20) === '4534').length");
  await page.js("document.querySelector('#power').click()");
  await page.until(`__calls.filter((c) => c.slice(16, 20) === '4534').length === ${before + 1}`);
  await page.js("ampApp.event({ type: 'closed', message: 'The connection to the amp was lost.' })");
  await sleep(300);
  assert.equal(await page.js("__calls.filter((c) => c.slice(16, 20) === '4534').length"), before + 1, 'not sent again');
  assert.equal(await page.text('#status-label'), 'Not connected');
  assert.match(await page.text('#connect-problem'), /lost.*unsaved changes/s);
  assert.match(await page.notice(), /may or may not have happened/);
  await check('lost connection');
  await shot('412x915-11-lost');
  await page.js("ampApp.event({ type: 'closed', message: 'Bluetooth is off.', fix: 'bluetooth' })");
  await page.tap('#connect-fix');
  assert.equal(await page.js('__calls.at(-1)'), 'fix bluetooth');
  await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
});
