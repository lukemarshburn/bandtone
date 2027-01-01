// Feedback for taps: every control changes as soon as a finger lands on it, and
// the phone ticks when the tap is accepted. This does not use :active, which a
// WebView can skip on a quick tap.
import * as android from './android.js';

const SHOWN = 120; // ms that a pressed control stays visible at least
const SLOP = 6; // px a finger may move before it is a scroll
const SETTLING = 80; // ms after scrolling in which a touch only stops the list

/** Disabled, or busy: a tap here does nothing, so it must not look accepted. */
export const isOff = (control) => control.disabled || control.getAttribute('aria-disabled') === 'true';
export const tick = () => android.haptic('tick');

let press = null; // { element, at, x, y, up }
let lastScroll = -Infinity;

function drop() {
  press?.element.classList.remove('pressed');
  clearTimeout(press?.timer);
  press = null;
  redraws.disconnect();
}

// A tap often redraws the screen. Its control is then a new element, which takes over the look.
const redraws = new MutationObserver(() => {
  if (!press || press.element.isConnected) return;
  const { id, dataset } = press.element;
  const next = id ? document.getElementById(id) : dataset.focus ? document.querySelector(`[data-focus="${CSS.escape(dataset.focus)}"]`) : null;
  if (!next) { drop(); return; }
  press.element = next;
  next.classList.add('pressed');
});

document.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button) return;
  drop();
  const element = event.target.closest?.('button, summary');
  if (!element || isOff(element) || performance.now() - lastScroll < SETTLING) return;
  press = { element, at: performance.now(), x: event.clientX, y: event.clientY, up: false };
  element.classList.add('pressed');
  redraws.observe(document.body, { childList: true, subtree: true });
}, true);

document.addEventListener('pointermove', (event) => {
  if (press && !press.up && event.isPrimary && Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLOP) drop();
}, true);
document.addEventListener('pointercancel', () => { if (press && !press.up) drop(); }, true);
document.addEventListener('scroll', () => {
  lastScroll = performance.now();
  if (press && !press.up) drop();
}, { capture: true, passive: true });
document.addEventListener('pointerup', () => {
  if (!press || press.up) return;
  press.up = true;
  press.timer = setTimeout(drop, Math.max(0, SHOWN - (performance.now() - press.at)));
}, true);
