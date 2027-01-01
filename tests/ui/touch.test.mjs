// What a tap looks and feels like: the pressed state, play mode while it
// switches, taps that are ignored, and the touch signals sent to the phone.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { open, sleep } from './chrome.mjs';

let page;
const shot = async (name) => { if (process.env.SHOTS) await page.shot(`${process.env.SHOTS}/${name}.png`, { settle: false }); };
const haptics = () => page.js('__haptics.splice(0)');
const touch = (type, x, y) => page.cdp('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const middle = (selector) => page.js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
const isPressed = (selector) => page.js(`document.querySelector(${JSON.stringify(selector)}).classList.contains('pressed')`);
const look = (selector) => page.js(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)})); return { background: s.backgroundColor, transform: s.transform, opacity: s.opacity }; })()`);
const fastTap = async (selector) => { const [x, y] = await middle(selector); await touch('touchStart', x, y); await touch('touchEnd'); };
const shownSong = () => page.js("document.querySelector('#stage-now h2').textContent");
/** Every time something starts or stops looking pressed. */
const watch = () => page.js(`(() => { window.__presses = []; const on = new Map(); window.__watch?.disconnect();
  window.__watch = new MutationObserver((list) => { for (const { target } of list) { const pressed = target.classList.contains('pressed');
    if (pressed && !on.has(target)) on.set(target, performance.now()); else if (!pressed && on.has(target)) { window.__ended = performance.now(); __presses.push({ id: target.id || target.dataset.focus || target.dataset.tab, ms: performance.now() - on.get(target) }); on.delete(target); } } });
  __watch.observe(document.body, { attributes: true, attributeFilter: ['class'], subtree: true }); })()`);
const demo = async () => {
  await page.tap('#demo');
  await page.until("document.querySelector('#now-name').textContent !== 'Choose a preset'");
  await page.idle();
};
const settled = () => page.until("!document.querySelector('.pressed, .confirmed, #stage-status.pending')");
/** A slower amp, so that there is time to look at a switch. */
const slowAmp = (ms) => page.js(`import('./core/sim.js').then(({ SimulatedAmp: { prototype: amp } }) => { window.__send ??= amp.send; const real = __send;
  amp.send = ${ms} ? async function (hex) { await new Promise((done) => { setTimeout(done, ${ms}); }); return real.call(this, hex); } : real; })`);
async function playMode() {
  await demo();
  await page.tap('[data-tab="setlists"]');
  await page.tap('[data-lists="new"]');
  await page.type('Friday at the pub');
  await page.tap('#name-submit');
  await page.tap('[data-lists="add"]');
  for (const id of [52, 53, 54, 57]) await page.tap(`#picker-list [data-id="${id}"]`);
  await page.tap('#picker-dialog [data-close]');
  await page.tap('[data-lists="play"]');
  await page.tap('#stage-next');
  await settled();
  await sleep(400);
  await haptics();
}

before(async () => {
  page = await open();
  await page.preload(`window.__haptics = []; window.__stored = {};
    window.AmpNative = { version: () => '0.2.0', connect() {}, disconnect() {}, choose() {}, fix() {}, share() {}, openFile() {}, keepAwake() {}, write() {},
      loadNotes: () => null, saveNotes: () => true, loadNote: (k) => __stored[k] ?? null, saveNote: (k, t) => { __stored[k] = t; return true; }, haptic: (kind) => { __haptics.push(kind); } };`);
  await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
});
after(() => page.close());
beforeEach(async () => { await page.cdp('Emulation.setEmulatedMedia', { features: [] }); await page.size(412, 915); await page.load(); });

test('a control looks pressed at once, and long enough after a fast tap', async () => {
  await demo();
  for (const selector of ['[data-tab="volume"]', '#menu-button', '#menu-dialog [data-close]', '[data-tab="sound"]', '[data-slot="4"]', '.pickup-top', '#next']) {
    await settled();
    await watch();
    await haptics();
    const calm = await look(selector);
    const [x, y] = await middle(selector);
    // The class is set inside the touch event itself, so the very next frame shows it.
    await page.js(`document.querySelector(${JSON.stringify(selector)}).addEventListener('pointerdown', (e) => { window.__atOnce = e.currentTarget.classList.contains('pressed'); }, { once: true })`);
    await touch('touchStart', x, y);
    assert.ok(await page.js('__atOnce'), `${selector}: in the same event`);
    const pressed = await look(selector);
    assert.notEqual(pressed.background, calm.background, `${selector}: another surface`);
    assert.match(pressed.transform, /matrix\(0\.9[47]/, `${selector}: a little smaller`);
    assert.deepEqual(await haptics(), [], `${selector}: no tick before the finger lifts`);
    await touch('touchEnd');
    await page.until('!document.querySelector(".pressed")');
    await page.idle();
    assert.deepEqual(await haptics(), ['tick'], selector);
  }
  await watch();
  // Down and up inside the page, with no time in between: the quickest tap there can be.
  await page.js(`(() => { window.__began = performance.now(); const e = document.querySelector('[data-tab="practice"]'), b = e.getBoundingClientRect();
    for (const type of ['pointerdown', 'pointerup']) e.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX: b.x + 9, clientY: b.y + 9 })); e.click(); })()`);
  await page.until('__presses.length');
  assert.ok(await page.js("__ended - __began") >= 119, 'shown for 120 ms');
  assert.deepEqual(await page.problems(), []);
});

test('a redraw does not take the pressed look away', async () => {
  await demo();
  await page.tap('[data-tab="sound"]');
  await settled();
  await page.js("window.__old = document.querySelector('[data-slot=\"5\"]')");
  await page.js(`(() => { const e = __old; for (const type of ['pointerdown', 'pointerup']) e.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true })); e.click(); })()`);
  assert.ok(await page.js("!__old.isConnected && document.querySelector('[data-slot=\"5\"]').classList.contains('pressed')"));
  await settled();
});

test('reduced motion: the colour changes, the size does not', async () => {
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await playMode();
  const calm = await look('#stage-next');
  const [x, y] = await middle('#stage-next');
  await touch('touchStart', x, y);
  const pressed = await look('#stage-next');
  assert.equal(pressed.transform, 'none');
  assert.notEqual(pressed.background, calm.background);
  await touch('touchEnd');
  await page.until("document.querySelector('.confirmed')");
  assert.equal(await page.js("getComputedStyle(document.querySelector('.confirmed')).animationName"), 'none');
  await settled();
});

test('play mode: pressed, switching, confirmed', async () => {
  await playMode();
  assert.equal(await shownSong(), 'Neck Blues');
  await slowAmp(200);
  const [x, y] = await middle('#stage-next');
  await touch('touchStart', x, y);
  assert.ok(await isPressed('#stage-next'));
  await shot('412x915-play-pressed');
  await touch('touchEnd');
  await page.until("document.querySelector('#stage-status.pending')");
  assert.deepEqual(await haptics(), ['tick']);
  assert.equal(await page.text('#stage-status'), 'Switching to Bridge Crunch');
  assert.equal(await shownSong(), 'Neck Blues', 'the song changes only when the amp confirms it');
  assert.ok(!/not on the amp/.test(await page.text('#stage-now')));
  assert.match(await page.text('#stage-list [data-target]'), /Bridge Crunch[^]*Switching/);
  assert.ok(await page.js("document.querySelector('#stage-next').classList.contains('target') && !document.querySelector('#stage-previous').classList.contains('target')"));
  assert.match(await page.text('#stage-after'), /Bridge Crunch/, 'the button keeps the song it was tapped for');
  await sleep(150);
  await shot('412x915-play-switching');
  assert.deepEqual(await page.layout(), []);
  await page.until("!document.querySelector('#stage-status.pending')");
  assert.equal(await shownSong(), 'Bridge Crunch');
  assert.ok(await page.js("document.querySelector('#stage-now').classList.contains('confirmed')"));
  assert.equal(await page.js("getComputedStyle(document.querySelector('#stage-now')).animationIterationCount"), '1');
  await sleep(120);
  await shot('412x915-play-confirmed');
  assert.deepEqual(await haptics(), ['confirm']);
  assert.match(await page.text('#stage-status'), /On the amp/);
  await settled();
  // A quick amp: the switch is still shown long enough to notice.
  await slowAmp(0);
  await sleep(400);
  const shown = await page.js(`new Promise((done) => { const at = performance.now(); document.querySelector('#stage-previous').click();
    const look = () => (document.querySelector('#stage-status.pending') ? requestAnimationFrame(look) : done(performance.now() - at)); look(); })`);
  assert.ok(shown >= 390, `${shown} ms`);
  assert.equal(await shownSong(), 'Neck Blues');
  await settled();
  await haptics();
  await slowAmp(200);
  // From the list: the row is the target, and neither button claims the tap.
  await sleep(400);
  await fastTap('#stage-list li:nth-child(3) button');
  await page.until("document.querySelector('#stage-status.pending')");
  assert.match(await page.text('#stage-list [data-target]'), /Twin/);
  assert.equal(await page.js("document.querySelectorAll('.stage-buttons .target').length"), 0);
  await settled();
  assert.equal(await shownSong(), 'Twin');
  assert.deepEqual(await haptics(), ['tick', 'confirm']);
  assert.deepEqual(await page.problems(), []);
});

test('the screen does not slow the amp down', async () => {
  await playMode();
  // The load is sent in the same event as the tap.
  const sent = await page.js(`(async () => { const { Player } = await import('./core/setlists.js'); const real = Player.prototype.go; let at = 0;
    Player.prototype.go = function (id) { at = performance.now(); return real.call(this, id); }; const tapped = performance.now();
    document.querySelector('#stage-next').click(); Player.prototype.go = real; return at - tapped; })()`);
  assert.ok(sent >= 0 && sent < 50, `${sent} ms`);
  await settled();
});

test('taps that are ignored look and feel ignored', async () => {
  await playMode();
  await page.js("document.querySelector('#stage-next').click()");
  assert.deepEqual(await haptics(), ['tick']);
  await settledPress();
  const target = await page.text('#stage-list [data-target] strong');
  for (const selector of ['#stage-next', '#stage-previous', '#stage-list li:nth-child(4) button']) {
    assert.equal(await page.js(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-disabled')`), 'true', `${selector} is shown as busy`);
  }
  const [x, y] = await middle('#stage-list li:nth-child(4) button');
  await touch('touchStart', x, y);
  assert.ok(!(await page.js("!!document.querySelector('.pressed')")), 'not pressed');
  await touch('touchEnd');
  await settled();
  assert.equal(await shownSong(), target);
  assert.deepEqual(await haptics(), ['confirm'], 'no tick for the ignored tap');

  await page.js('window.ampApp.back()');
  await page.tap('[data-tab="sound"]');
  await page.tap('#open-presets');
  await haptics();
  await page.js("document.querySelector('[data-do=\"load\"]')?.click()"); // starts an operation behind the sheet
  await page.js("document.querySelector('#menu-read').click()");
  await haptics();
  assert.ok(await page.js("document.body.getAttribute('aria-busy') === 'true'"));
  const before = await page.text('#now-name');
  await page.js("document.querySelector('[data-preset=\"3\"]').click()");
  assert.deepEqual(await haptics(), []);
  assert.ok(Number((await look('[data-preset="3"]')).opacity) < 0.5);
  await page.idle();
  assert.equal(await page.text('#now-name'), before);
  assert.ok(await page.js("document.querySelector('#presets-dialog').open"), 'the list stays, so the tap can be repeated');
});
const settledPress = () => page.until("!document.querySelector('.pressed')");

test('a failed switch is rejected, not confirmed', async () => {
  await playMode();
  await page.js("import('./core/sim.js').then(({ SimulatedAmp }) => { SimulatedAmp.prototype.send = () => Promise.resolve(); })");
  await page.js("document.querySelector('#stage-next').click()");
  await page.until("document.querySelector('#stage-status.failed')", 20000);
  assert.equal(await shownSong(), 'Neck Blues');
  assert.deepEqual(await haptics(), ['tick', 'reject']);
  assert.ok(!(await page.js("document.querySelector('#stage-now').classList.contains('confirmed')")));
  assert.ok(await page.js("parseFloat(getComputedStyle(document.querySelector('#stage-now h2')).fontSize) >= 64"), 'the title stays large');
});

test('scrolling a list does not flash its rows or open one', async () => {
  await demo();
  await page.js("document.querySelector('[data-genre=\"Rock\"]').click()");
  await settled();
  await haptics();
  // How far a row gets towards the pressed colour, in every frame.
  await page.js(`(() => { window.__most = 0; const look = () => { for (const e of document.querySelectorAll('.song')) { const a = getComputedStyle(e).backgroundColor.match(/[\\d.]+/g).map(Number); __most = Math.max(__most, a[3] ?? 1); } window.__frame = requestAnimationFrame(look); }; look(); })()`);
  await touch('touchStart', 200, 700);
  for (let y = 690; y > 300; y -= 30) await touch('touchMove', 200, y);
  assert.ok(!(await page.js("!!document.querySelector('.pressed')")));
  await touch('touchEnd');
  await sleep(200);
  assert.ok(await page.js("document.querySelector('main').scrollTop > 200"), 'it did scroll');
  assert.ok(await page.js('__most') < 0.6, `no full flash: ${await page.js('__most')}`);
  assert.deepEqual(await haptics(), []);
  assert.ok(await page.js("document.querySelector('#song-page').hidden"));
  // A real tap on a row still shows, once the list has come to rest.
  for (let at = -1, now = 0; at !== now;) { at = now; await sleep(200); now = await page.js("document.querySelector('main').scrollTop"); }
  const row = await page.js("(() => { const e = document.elementFromPoint(200, 500).closest('.song'); return e.dataset.focus; })()");
  await touch('touchStart', 200, 500);
  await sleep(110);
  assert.equal(await page.js("document.querySelector('.pressed')?.dataset.focus"), row);
  assert.match((await look('.song.pressed')).background, /^rgb\(/);
  await touch('touchEnd');
  await page.until("!document.querySelector('#song-page').hidden");
  assert.deepEqual(await haptics(), ['tick']);
});

test('disabled does not look like pressed', async () => {
  await demo();
  await page.tap('[data-tab="volume"]');
  await settled();
  const off = await look('#set-volume');
  const [x, y] = await middle('#set-volume');
  await haptics();
  await touch('touchStart', x, y);
  assert.deepEqual(await look('#set-volume'), off, 'a disabled button does not react');
  await touch('touchEnd');
  await page.tap('[data-volume-step="1"]');
  await settled();
  const on = await look('#set-volume');
  await touch('touchStart', x, y);
  const pressed = await look('#set-volume');
  assert.equal(new Set([off.background, on.background, pressed.background]).size, 3);
  await touch('touchEnd');
  await page.idle();
});
