// Small helpers that the screens share.
import { icon } from './icons.js';

export { icon };
export const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
export const $ = (selector) => document.querySelector(selector);
export const $$ = (selector) => [...document.querySelectorAll(selector)];
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Replace content only when it differs, so focus and scrolling survive. */
const drawn = new WeakMap();
export function put(element, html) {
  if (drawn.get(element) === html) return;
  drawn.set(element, html);
  element.innerHTML = html;
}
/** Add to the end, and remember the result as if put() had drawn it. */
export function extend(element, list, added, html) {
  list.insertAdjacentHTML('beforeend', added);
  drawn.set(element, html);
}

/** Fill a text field and remember what it held, so unsaved typing can be noticed. */
export function fillField(field, value) {
  field.value = value;
  field.dataset.was = field.value;
}
export const typed = () => $$('dialog[open] [data-was]').some((field) => field.value !== field.dataset.was);

const FIVE = [1, 2, 3, 4, 5];
/** The pickup switch in a list: five dots, bridge on the left, the chosen one lit. Put the number beside it. */
export const dots = (position) => `<svg class="dots" viewBox="0 0 44 12" aria-hidden="true" focusable="false">${FIVE.map((n) => (n === position ? `<circle class="lit" cx="${n * 9 - 5}" cy="6" r="4.5"/>` : `<circle cx="${n * 9 - 5}" cy="6" r="2"/>`)).join('')}</svg>`;
/** The same switch with its numbers, to be read from further away. */
export const switchRow = (position) => `<span class="switch-row" aria-hidden="true">${FIVE.map((n) => `<i${n === position ? ' class="lit"' : ''}>${n}</i>`).join('')}</span>`;
export const where = (position) => (position ? `<span class="where" role="img" aria-label="Pickup position ${position}">${dots(position)}${position}</span>` : '');

export const backButton = `<button class="icon-button" data-songs="up" aria-label="Back">${icon('back')}</button>`;
/** The head of a page inside Songs or Setlists: back and title. */
export const pageHead = (title, text = '') => `<div class="page-head">${backButton}<div class="head-text"><h1>${esc(title)}</h1>${text ? `<p>${esc(text)}</p>` : ''}</div></div>`;
