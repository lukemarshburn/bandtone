// The tuner screen: a backlit meter that shows the amp's own measurements. What
// is sent to the amp, and when, is decided in core/tuner.js. This file adds its
// own dialog and buttons, so that index.html stays as it is.
import * as android from './android.js';
import { PitchReader, REFERENCE, TUNINGS, noteName } from './core/pitch.js';
import { $, $$, icon, put, sleep } from './view.js';

const SPAN = 42; // degrees of the needle at 50 cents
const REST = -47; // the needle against its stop
const PATIENCE = 10000; // ms to wait for the amp to finish something else
const SAY_AFTER = 700; // ms that a result must stand before a screen reader says it
const WORDS = { flat: 'Flat', sharp: 'Sharp', tune: 'In tune' };
const TITLES = { recording: 'The tuner was not opened', busy: 'The tuner was not opened', stopped: 'The tuner stopped', left: 'The tuner stopped' };

// The meter's face, drawn around the needle's pivot below the window.
const PIVOT = [180, 250];
const at = (cents, radius) => { const a = cents / 50 * SPAN * Math.PI / 180; return `${(PIVOT[0] + radius * Math.sin(a)).toFixed(1)} ${(PIVOT[1] - radius * Math.cos(a)).toFixed(1)}`; };
const arc = (from, to, radius) => `M${at(from, radius)}A${radius} ${radius} 0 0 1 ${at(to, radius)}`;
function face() {
  const ticks = (list, inner, outer) => list.map((c) => `M${at(c, inner)}L${at(c, outer)}`).join('');
  const five = Array.from({ length: 21 }, (_, i) => i * 5 - 50);
  const label = (cents, text) => { const [x, y] = at(cents, 216).split(' '); return `<text x="${x}" y="${y}">${text}</text>`; };
  return `<svg viewBox="0 0 360 190" aria-hidden="true" focusable="false"><g fill="none" stroke="#2c2113"><path d="${arc(-50, 50, 190)}" stroke-width="2.5"/><path d="${ticks(five.filter((c) => c % 25), 190, 198)}" stroke-width="1.6"/><path d="${ticks([-50, -25, 25, 50], 184, 203)}" stroke-width="3"/><path class="vu-zone" d="${arc(-3.4, 3.4, 190)}" stroke-width="17"/></g>
    <g class="vu-print" text-anchor="middle">${label(-50, '50')}${label(-25, '25')}${label(0, '0')}${label(25, '25')}${label(50, '50')}<text class="vu-side" x="${at(-29, 150).split(' ')[0]}" y="128">Flat</text><text class="vu-side" x="${at(29, 150).split(' ')[0]}" y="128">Sharp</text></g></svg>`;
}

const noteText = ({ letter, accidental }) => `${letter}${accidental ? `<sup>${accidental}</sup>` : ''}`;
const spoken = ({ letter, accidental, octave }) => `${letter}${accidental === '#' ? ' sharp' : accidental ? ' flat' : ''} ${octave}`;

document.body.insertAdjacentHTML('beforeend', `<dialog id="tuner-dialog" class="sheet full tuner" aria-labelledby="tuner-title"><div class="tuner-page">
  <div class="sheet-head"><button class="icon-button" data-tuner="close" aria-label="Close the tuner" data-icon="close"></button><h2 id="tuner-title">Tuner</h2></div>
  <div id="tuner-view" class="tuner-view">
    <p id="tuner-muted" class="tuner-muted">Your amp is muted while tuning</p>
    <div class="tuner-reading">
      <div id="tuner-note" class="tuner-note" aria-hidden="true"><span id="tuner-letter"></span><small id="tuner-octave"></small></div>
      <p id="tuner-word" class="tuner-word" aria-hidden="true"></p>
    </div>
    <div class="vu" aria-hidden="true">${face()}<i id="tuner-needle" class="vu-needle"></i><div class="vu-cover"><span id="tuner-cents"></span><span id="tuner-hz" class="vu-hz"></span></div></div>
    <p id="tuner-say" class="unseen" role="status"></p>
    <div class="tuner-tools">
      <div class="segments" role="group" aria-label="Tuning"><button data-tuner="mode" data-mode="">Chromatic</button>${Object.entries(TUNINGS).map(([key, { name }]) => `<button data-tuner="mode" data-mode="${key}">${name}</button>`).join('')}</div>
      <p id="tuner-strings" class="tuner-strings" aria-label="Strings"></p>
      <div class="tuner-reference" role="group" aria-label="Reference pitch"><button class="step" data-tuner="reference" data-by="-1" aria-label="Lower reference pitch">−</button><output id="tuner-reference"></output><button class="step" data-tuner="reference" data-by="1" aria-label="Higher reference pitch">+</button></div>
    </div>
    <button id="tuner-close" class="button primary big" data-tuner="close">Close and unmute</button>
  </div>
  <div id="tuner-problem" class="tuner-problem" role="alert" hidden><h2 id="tuner-problem-title"></h2><p id="tuner-problem-text"></p>
    <button id="tuner-again" class="button primary big" data-tuner="again"></button><button id="tuner-copy" class="button big" data-tuner="copy">Copy tuner details</button><button class="button big" data-tuner="close">Close</button><p class="tuner-copied fine" role="status"></p></div>
</div></dialog>`);

const opener = (text = '') => `<button class="${text ? 'button tuner-open' : 'icon-button'}" data-tuner="open"${text ? '' : ' aria-label="Tuner"'}>${icon('tuner')}${text}</button>`;
$('#menu-button').insertAdjacentHTML('beforebegin', `<span class="top-tuner">${opener()}</span>`); // shown on the Sound screen
$('#stage-count').insertAdjacentHTML('afterend', opener());
{
  const title = $('#view-practice h1');
  const head = document.createElement('div');
  head.className = 'practice-head';
  title.replaceWith(head);
  head.append(title);
  head.insertAdjacentHTML('beforeend', opener('Tuner'));
}
$('#about-updates').insertAdjacentHTML('afterend', '<h3>Tuner</h3><p>If the tuner does not work with your amp, copy the technical details of the last try and send them along with your report. They hold no names or addresses.</p><button id="about-tuner" class="button" data-tuner="copy">Copy tuner details</button><p class="tuner-copied fine" role="status"></p>');

/** `app`: panel, notify, working(), trying(), recording(), referenceSet(hz). */
export function createTuner(app) {
  const { panel } = app;
  const { tuner } = panel;
  const dialog = $('#tuner-dialog');
  const reader = new PitchReader();
  let asked = null; // a token while the screen waits for the amp to be free
  let problem = null; // { kind, message, muted }, shown instead of the meter
  let following = false; // the tuner was opened on the amp
  let wanted = null; // a reference pitch that has not been sent yet
  let sending;
  let heard = { key: '', since: 0, said: '' };

  // ---- Drawing. A measurement touches only these few elements. ----

  const shown = new Map();
  function write(id, text) { if (shown.get(id) !== text) { shown.set(id, text); $(id).innerHTML = text; } }
  function turn(degrees) {
    const move = `rotate(${degrees.toFixed(1)}deg)`;
    if (shown.get('turn') !== move) { shown.set('turn', move); $('#tuner-needle').style.transform = move; }
  }

  function drawReading(view) {
    dialog.dataset.state = view?.state ?? '';
    dialog.toggleAttribute('data-held', !!view?.held);
    write('#tuner-letter', view ? noteText(view) : '');
    write('#tuner-octave', view ? String(view.octave) : '');
    write('#tuner-word', view ? WORDS[view.state] : idleText());
    write('#tuner-cents', view ? `${view.cents > 0 ? '+' : view.cents < 0 ? '−' : ''}${Math.abs(view.cents)} cent${Math.abs(view.cents) === 1 ? '' : 's'}` : '');
    write('#tuner-hz', view ? `${view.frequency.toFixed(1)} Hz` : '');
    turn(view ? Math.max(-55, Math.min(55, view.exactCents)) / 50 * SPAN : REST);
    const string = view?.string ?? -1;
    if (shown.get('string') !== string) { shown.set('string', string); $$('#tuner-strings span').forEach((e, i) => e.classList.toggle('lit', i === string)); }
    say(view ? `${spoken(view)}, ${WORDS[view.state].toLowerCase()}` : '');
  }

  /** For screen readers: a result that stands still, not every measurement. */
  function say(key) {
    const now = performance.now();
    if (key !== heard.key) heard = { ...heard, key, since: now };
    else if (key && key !== heard.said && now - heard.since > SAY_AFTER) { heard.said = key; $('#tuner-say').textContent = key; }
  }

  const idleText = () => ({ closing: 'Turning the sound back on', waiting: 'Waiting for the amp', live: 'Play a string' })[tuner.phase] ?? 'Opening the tuner';

  function drawReference() { write('#tuner-reference', `A4 = ${wanted ?? tuner.reference} Hz`); }

  function drawMode() {
    const tuning = TUNINGS[reader.tuning];
    $$('[data-tuner="mode"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === (reader.tuning ?? ''))));
    put($('#tuner-strings'), (tuning?.strings ?? []).map((n) => `<span>${noteText(noteName(n, !!tuning.flats))}</span>`).join(''));
    shown.delete('string');
    $('#tuner-strings').hidden = !tuning;
  }

  /** Everything but the measurements. */
  function draw() {
    const on = tuner.phase === 'live' || tuner.phase === 'waiting';
    $('#tuner-view').hidden = !!problem;
    $('#tuner-problem').hidden = !problem;
    dialog.toggleAttribute('data-on', on);
    $('#tuner-close').setAttribute('aria-disabled', String(tuner.phase === 'closing'));
    $('#tuner-muted').textContent = following ? 'Opened on the amp. Your amp is muted while tuning' : 'Your amp is muted while tuning';
    $$('[data-tuner="reference"]').forEach((b) => b.setAttribute('aria-disabled', String(!on)));
    drawReference();
    if (tuner.phase !== 'live') { reader.clear(); drawReading(null); }
    if (problem) {
      $('#tuner-problem-title').textContent = problem.muted ? 'The amp may still be muted' : TITLES[problem.kind] ?? 'The tuner did not open';
      $('#tuner-problem-text').textContent = problem.message;
      $('#tuner-again').textContent = problem.muted ? 'Try to close it again' : 'Try again';
      $('#tuner-copy').hidden = ['recording', 'busy'].includes(problem.kind) && !problem.muted;
    }
    $('#about-tuner').disabled = tuner.log.started === null;
  }

  // ---- Opening and closing ----

  function show() {
    if (dialog.open) return;
    $$('.tuner-copied').forEach((e) => { e.textContent = ''; });
    dialog.showModal();
    android.keepAwake(true);
  }

  function fail(next) { problem = next; show(); draw(); }

  async function open() {
    if (asked || tuner.phase !== 'closed') return;
    const mine = {};
    asked = mine;
    problem = null;
    following = false;
    app.notify('');
    show();
    draw();
    const refuse = (kind, message) => { asked = null; fail({ kind, message }); };
    if (app.trying()) { refuse('busy', 'A tone is being sent to the amp. Wait until it has finished, then open the tuner.'); return; }
    if (app.recording()) { refuse('recording', 'A loop is being recorded. Stop the recording first, then open the tuner.'); return; }
    const until = performance.now() + PATIENCE;
    while (panel.busy || app.working()) {
      await sleep(30);
      if (asked !== mine) return;
      if (performance.now() > until) { refuse('busy', 'The app is still waiting for the amp. Try again in a moment.'); return; }
    }
    asked = null;
    try { await panel.act('openTuner'); } catch (error) { if (dialog.open) fail({ kind: 'busy', message: error.message }); }
  }

  /** Close button and back gesture. The screen stays until the amp is confirmed to sound again. */
  function close() {
    if (tuner.phase === 'closed' || tuner.phase === 'closing') { dialog.close(); return; } // a second tap may hide it; a failure shows it again
    void tuner.close();
    draw();
    if (tuner.phase === 'opening') write('#tuner-word', 'Closing');
  }

  // The dialog can also be closed from elsewhere, for example when the connection ends.
  dialog.addEventListener('close', () => {
    asked = null;
    problem = null;
    clearTimeout(sending);
    wanted = null;
    if (!$('#stage-dialog').open) android.keepAwake(false);
    if (tuner.phase !== 'closed') void tuner.close();
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });

  /** The app is no longer on the screen, or the screen is off. */
  function background() {
    if (tuner.owner === 'amp') tuner.letGo(); // the player may go on tuning at the amp
    else if (tuner.phase !== 'closed') void tuner.close();
    else if (asked) dialog.close();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) background(); });

  tuner.mayFollow = () => !document.hidden && !panel.busy && !app.working() && !$$('dialog[open]').some((d) => d.id !== 'stage-dialog');
  tuner.onLostPage = (next) => fail(next);
  tuner.onChange = () => {
    if (tuner.phase === 'live' && tuner.owner === 'amp' && !dialog.open) { following = true; problem = null; show(); }
    if (tuner.phase !== 'closed') { if (tuner.phase !== 'closing') problem = null; if (reader.reference !== tuner.reference && wanted === null) reader.setReference(tuner.reference); draw(); return; }
    draw();
    if (asked) return;
    if (tuner.problem) { fail(tuner.problem); return; }
    if (!dialog.open || problem) return;
    dialog.close();
    if (following && !document.hidden) app.notify('The tuner is closed.', 'done');
  };
  tuner.onMeasurement = (measurement) => {
    if (!dialog.open) return;
    const view = reader.push(measurement, performance.now());
    drawReading(view);
    if (view?.settled) android.haptic('tick');
  };

  // ---- Settings ----

  function changeReference(by) {
    const from = wanted ?? tuner.reference;
    wanted = Math.min(REFERENCE.max, Math.max(REFERENCE.min, by > 0 ? Math.floor(from) + 1 : Math.ceil(from) - 1));
    reader.setReference(wanted);
    drawReference();
    // The amp gets the value once the tapping has stopped.
    clearTimeout(sending);
    sending = setTimeout(async () => {
      const hz = wanted;
      const taken = tuner.phase === 'live' || tuner.phase === 'waiting' ? await tuner.setReference(hz).catch(() => false) : false;
      if (wanted !== hz) return; // tapped again meanwhile
      wanted = null;
      reader.setReference(tuner.reference);
      drawReference();
      if (taken) app.referenceSet(hz);
      else if (tuner.phase === 'live') $('#tuner-muted').textContent = 'The amp did not take the new reference pitch';
    }, 500);
  }

  async function copy(button) {
    const text = tuner.log.text(`${document.title} ${android.version}, ${panel.state.demo ? 'demo amp' : 'tuner of the amp'}`);
    let done = true;
    try { await android.copy(text); } catch { done = false; }
    button.parentElement.querySelector('.tuner-copied').textContent = done ? 'Copied. Paste it into a message.' : 'The details could not be copied.';
  }

  const DO = {
    open, close,
    mode: ({ mode }) => { reader.setTuning(mode || null); drawMode(); drawReading(null); },
    reference: ({ by }) => changeReference(Number(by)),
    again: () => { const { muted } = problem; problem = null; if (muted) void tuner.closeAgain(); else void open(); },
    copy: (_, button) => copy(button),
  };
  drawMode();
  draw();

  return {
    click: (button) => void DO[button.dataset.tuner](button.dataset, button),
    /** True when the back gesture was used here. */
    back: () => { if (!dialog.open) return false; close(); return true; },
    background,
  };
}
