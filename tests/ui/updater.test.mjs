// The update note and the Updates part of About, with a stand-in for Updater.java.
// Set SHOTS=folder to also save screenshots.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { open, sleep } from './chrome.mjs';

let page;
const shot = async (name) => { if (process.env.SHOTS) await page.shot(`${process.env.SHOTS}/${name}.png`); };
const check = async (where) => {
  assert.deepEqual(await page.layout(), [], where);
  assert.deepEqual(await page.contrast(), [], where);
  assert.deepEqual(await page.clipped(), [], where);
  assert.deepEqual(await page.problems(), [], where);
};
const BASE = { phase: 'idle', message: '', manual: false, percent: 0, goOn: false, automatic: true, unsupported: '' };
const FOUND = { ...BASE, phase: 'available', version: '0.2.0', size: 1234567, notes: 'New Songs and Setlists tabs.\n- Faster connecting\n- Smaller fixes' };
const give = (state) => page.js(`ampUpdate.event(${JSON.stringify({ ...FOUND, ...state })})`);
const calls = () => page.js('__calls.splice(0)');
const note = () => page.js("document.querySelector('#update-note').hidden ? '' : document.querySelector('#update-note').innerText");
const noteShown = () => page.until("!document.querySelector('#update-note').hidden", 5000);
const press = (action, where = '#update-note') => page.tap(`${where} [data-update="${action}"]`);
const openAbout = async () => { await page.tap('#menu-button'); await page.tap('#menu-about'); };
const demo = async () => {
  await page.tap('#demo');
  await page.until("document.querySelector('#now-name').textContent !== 'Choose a preset'");
  await page.idle();
  await page.tap('[data-tab="sound"]'); // the app opens on Songs
};
const start = async (state = BASE) => {
  const { identifier } = await page.preload(`window.__calls = []; window.__state = ${JSON.stringify(state)};
    window.AmpUpdate = Object.fromEntries(['check', 'download', 'cancel', 'skip', 'install', 'allow', 'setAutomatic']
      .map((name) => [name, (...given) => { __calls.push([name, ...given].join(' ')); }]));
    AmpUpdate.state = () => JSON.stringify(__state);`);
  await page.load();
  await page.until('window.ampUpdate');
  await page.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
};

before(async () => { page = await open(); });
after(() => page.close());
beforeEach(() => page.size(412, 915));

for (const [size, width, height] of [['412x915', 412, 915], ['360x740', 360, 740]]) {
  test(`every update step fits at ${size}`, async () => {
    await page.size(width, height);
    await start(FOUND);
    await noteShown();
    await check('available');
    await shot(`${size}-update-1-available`);
    for (const [step, state] of [['metered', {}], ['downloading', { percent: 42 }], ['verifying', {}], ['ready', {}], ['permission', {}], ['installing', {}],
      ['error', { message: 'The downloaded file does not match the published checksum, so it was deleted.' }]]) {
      await give({ phase: step, ...state });
      await check(step);
      if (['metered', 'downloading', 'ready', 'permission', 'error'].includes(step)) await shot(`${size}-update-2-${step}`);
    }
    await give({ phase: 'available', notes: 'word '.repeat(119) });
    await check('long notes');
    await openAbout();
    await check('about with an update');
    await page.js(`ampUpdate.event(${JSON.stringify({ ...BASE, phase: 'current', message: 'You have the newest version.' })})`);
    await check('about');
    assert.match(await page.text('#about-updates'), /newest version/);
    await shot(`${size}-update-3-about`);
  });
}

test('each button asks for one step and passes no details', async () => {
  await start(FOUND);
  await noteShown();
  assert.match(await note(), /Version 0\.2\.0 is available\s+Download size: 1\.2 MB\s+New Songs/);
  assert.deepEqual(await calls(), [], 'nothing happens by itself');
  await press('download');
  await press('skip');
  await press('cancel');
  await give({ phase: 'metered' });
  assert.match(await note(), /mobile data[^]*1\.2 MB/);
  await press('download');
  await give({ phase: 'downloading', percent: 10 });
  await page.js("window.__button = document.querySelector('#update-note button')");
  await give({ phase: 'downloading', percent: 55 });
  assert.match(await note(), /55% of 1\.2 MB/);
  assert.ok(await page.js("__button.isConnected && document.querySelector('#update-note progress').value === 55"), 'progress keeps the button');
  await press('cancel');
  await give({ phase: 'ready' });
  assert.match(await note(), /closes the app and disconnects the amp/);
  await press('install');
  await give({ phase: 'permission' });
  await press('allow');
  assert.deepEqual(await calls(), ['download', 'skip', 'cancel', 'download', 'cancel', 'install', 'allow']);
  await give({ phase: 'ready', goOn: true });
  assert.deepEqual(await calls(), ['install'], 'goes on after the permission');
  await page.js(`ampUpdate.event(${JSON.stringify(BASE)})`);
  assert.equal(await note(), '');
});

test('release notes are text, never markup', async () => {
  await start({ ...FOUND, notes: '<script>__calls.push("bad")</script><img src=x onerror=__calls.push("bad")> [link](https://evil.example) <a href="https://evil.example">x</a>' });
  await noteShown();
  assert.match(await note(), /<script>.*<img src=x.*\[link\]\(https:\/\/evil\.example\) <a href/);
  assert.equal(await page.js("document.querySelectorAll('#update-note :is(a, img, script)').length"), 0);
  assert.deepEqual(await calls(), []);
  assert.deepEqual(await page.problems(), []);
});

test('the note waits until nothing would be interrupted', async () => {
  await start();
  await demo();
  await page.tap('#sound-state button');
  await page.set('.parameter .range', '63');
  await give();
  await sleep(2600);
  assert.equal(await note(), '', 'not with changes waiting');
  await page.tap('#undo');
  await sleep(600);
  assert.equal(await note(), '', 'not right after a touch');
  await page.tap('#menu-button');
  await sleep(2600);
  assert.equal(await note(), '', 'not with a dialog open');
  await page.tap('#menu-dialog [data-close]');
  await noteShown();
});

test('looper recording holds back the note and the install', async () => {
  await start();
  await demo();
  await page.tap('[data-tab="practice"]');
  await page.tap('[data-group="looper"]');
  await page.tap('[data-looper="start_recording"]');
  await give();
  await sleep(2600);
  assert.equal(await note(), '');
  await openAbout();
  await give({ phase: 'ready' });
  await press('install', '#about-updates');
  assert.match(await page.text('#about-updates'), /looper is recording/);
  assert.deepEqual(await calls(), []);
});

/** The note must stay away for longer than the quiet time. */
const staysAway = async (why) => { await give(); await sleep(2600); assert.equal(await note(), '', why); };
/** Ask for the install the way Android's settings screen does on return: even with a dialog open. */
const goOn = async () => { await give({ phase: 'permission' }); await give({ phase: 'ready', goOn: true }); return page.js("document.querySelector('#about-updates .update-panel').textContent"); };
const openSong = async () => { await page.tap('[data-tab="songs"]'); await page.tap('#song-search'); await page.type('purple rain'); await page.idle(); await page.tap('#song-list .song'); };

test('a tone that is being tried holds back the note and the install', async () => {
  await start();
  await demo();
  await openSong();
  await page.js("document.querySelector('[data-songs=\"try\"]').click()");
  await page.until("document.querySelector('#try-progress')?.value > 10");
  await staysAway('not while a tone is sent');
  await page.idle();
  assert.match(await page.text('#tone-actions'), /not saved yet/);
  await sleep(2600);
  assert.equal(await note(), '', 'not with a tone that was not kept');
  assert.match(await goOn(), /You have unsaved changes/);
  assert.deepEqual(await calls(), []);
  await page.tap('[data-songs="back"]');
  await give();
  await noteShown();
  assert.match(await goOn(), /is ready/);
  assert.deepEqual(await calls(), ['install']);
});

test('play mode is never interrupted', async () => {
  await start();
  await demo();
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="new"]');
  await page.type('Friday');
  assert.match(await goOn(), /You have unsaved changes/, 'a name that is being typed');
  await page.tap('#name-submit');
  await page.tap('[data-lists="add"]');
  for (const id of [52, 53]) await page.tap(`#picker-list [data-id="${id}"]`);
  await page.tap('#picker-dialog [data-close]');
  await page.tap('.entry .song');
  await calls();
  await goOn();
  assert.deepEqual(await calls(), ['install'], 'an open dialog without changes is no reason to wait');
  await page.set('#entry-note', 'capo 2');
  assert.match(await goOn(), /You have unsaved changes/, 'a note that is not saved');
  await page.tap('#entry-dialog [data-close]');
  await page.tap('[data-lists="play"]');
  await page.tap('#stage-next');
  await staysAway('not in play mode');
  assert.match(await goOn(), /Play mode is open/);
  assert.deepEqual(await calls(), []);
  await page.tap('#stage-dialog [data-close]');
  await give();
  await noteShown();
  await page.tap('[data-tab="songs"]');
  await page.tap('[data-songs="import"]');
  await page.set('#import-text', 'pasted');
  assert.match(await goOn(), /You have unsaved changes/, 'a pasted message');
  assert.deepEqual(await page.problems(), []);
});

test('unsaved changes block the install until saved or discarded', async () => {
  await start();
  await demo();
  await page.tap('#sound-state button');
  await give({ phase: 'ready' });
  await noteShown();
  await page.set('.parameter .range', '63');
  await press('install');
  assert.match(await note(), /You have unsaved changes/);
  await shot('412x915-update-4-unsaved');
  await press('back');
  assert.match(await note(), /is ready/);
  await press('install');
  assert.deepEqual(await calls(), []);
  await press('discard');
  assert.deepEqual(await calls(), ['install']);
  await give({ phase: 'permission' });
  await press('allow');
  assert.deepEqual(await calls(), ['allow'], 'the choice still counts');
  await page.set('.parameter .range', '64');
  await give({ phase: 'ready', goOn: true });
  assert.match(await note(), /You have unsaved changes/, 'newer changes ask again');
  assert.deepEqual(await calls(), []);
  await press('back');
  await page.tap('#undo');
  await press('install');
  assert.deepEqual(await calls(), ['install']);
});

test('About: check, answers, the setting, and builds that cannot update', async () => {
  await start();
  await openAbout();
  const text = () => page.text('#about-updates');
  await press('check', '#about-updates');
  await press('automatic', '#about-updates');
  assert.deepEqual(await calls(), ['check', 'setAutomatic false']);
  const answer = (state) => page.js(`ampUpdate.event(${JSON.stringify({ ...BASE, ...state })})`);
  await answer({ automatic: false });
  assert.equal(await page.js("document.querySelector('[data-update=automatic]').getAttribute('aria-checked')"), 'false');
  await answer({ phase: 'checking' });
  assert.match(await text(), /Checking GitHub/);
  assert.ok(await page.js("document.querySelector('[data-update=check]').disabled"));
  await answer({ phase: 'error', message: 'This phone is offline.' });
  assert.match(await text(), /offline/);
  assert.equal(await note(), '', 'errors of a check stay in About');
  await give();
  assert.match(await text(), /Version 0\.2\.0 is available/);
  await press('download', '#about-updates');
  assert.deepEqual(await calls(), ['download']);
  for (const [unsupported, words] of [['key', /different key/], ['off', /switched off/]]) {
    await answer({ unsupported });
    assert.match(await text(), words);
    assert.equal(await page.js("[...document.querySelectorAll('#about-updates button')].filter((b) => b.offsetWidth).length"), 0);
  }
  await check('about');
});

test('without the Android side there is no updater', async () => {
  await page.load();
  await openAbout();
  assert.ok(await page.js("document.querySelector('#about-updates').hidden"));
  assert.deepEqual(await page.problems(), []);
});
