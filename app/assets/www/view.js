// Small helpers that the screens share.
export const $ = (selector) => document.querySelector(selector);
export const $$ = (selector) => [...document.querySelectorAll(selector)];
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const PATHS = {
  back: 'm15 5-7 7 7 7', up: 'm5 15 7-7 7 7', down: 'm5 9 7 7 7-7',
  star: 'm12 4 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z',
};
export const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;

/** Replace content only when it differs, so focus and scrolling survive. */
const drawn = new WeakMap();
export function put(element, html) {
  if (drawn.get(element) === html) return;
  drawn.set(element, html);
  element.innerHTML = html;
}

/** The head of a page inside the Songs tab: back, title, and room for one more control. */
export const pageHead = (title, { text = '', extra = '' } = {}) => `<div class="list-head"><button class="icon-button" data-songs="up" aria-label="Back">${icon('back')}</button><div class="head-text"><h1>${esc(title)}</h1>${text ? `<p>${esc(text)}</p>` : ''}</div>${extra}</div>`;
