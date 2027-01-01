// The screen. Sliders and lists only change a draft; every change to the amp
// starts at a labelled button.
import * as android from './android.js';
import { Effects, modelIdOf, UNKNOWN } from './core/effects.js';
import { Link } from './core/link.js';
import { DRUM_BARS, METRONOME_BARS } from './core/looper.js';
import { MAX_VOLUME } from './core/mixer.js';
import { settingSchema } from './core/onboard.js';
import { Panel } from './core/panel.js';
import { PICKUPS, PickupNotes } from './core/pickups.js';
import { FIRST_USER_ID } from './core/presets.js';
import { SimulatedAmp } from './core/sim.js';
import { guitar } from './guitar.js';
import { mark } from './logo.js';
import { isOff, tick } from './press.js';
import { createSongs } from './songs.js';
import { createTuner } from './tuner.js';
import { startUpdates } from './update.js';
import { $, $$, dots, esc, fillField, icon, plural, put, typed, where } from './view.js';

$$('[data-icon]').forEach((e) => { e.innerHTML = icon(e.dataset.icon); });
$$('[data-mark]').forEach((e) => { e.innerHTML = mark(`mark-${e.dataset.mark}`); });
$('#connect-guitar').innerHTML = guitar({ id: 'connect-' });

const BLOCKS = { GAT: ['Gate', 'Noise gate'], COM: ['Comp', 'Compressor'], WAH: ['Wah', 'Drive and wah'], AMP: ['Amp', 'Amplifier'],
  CAB: ['Cab', 'Cabinet'], MOD: ['Mod', 'Modulation'], DLY: ['Delay', 'Delay'], RVB: ['Reverb', 'Reverb'] };
const TOOLS = {
  drum: { about: 'A backing beat from the amp.', controls: ['drum_enabled', 'drum_bpm', 'drum_pattern'] },
  metronome: { about: 'A steady click from the amp.', controls: ['metronome_enabled', 'metronome_bpm', 'metronome_meter'] },
  tuner: { about: 'Settings for the amp’s own tuner. The Tuner button above shows it on this phone, with its own choice of notes.',
    controls: ['tuner_instrument', 'tuner_tuning', 'tuner_mode', 'tuner_reference_hz', 'tuner_chromatic'] },
  looper: { about: 'Record one new loop, or control the loop on the amp. This app never records over, clears or deletes a loop.',
    controls: ['looper_recording_state', 'looper_playback', 'looper_recorded_length', 'looper_layer_count', 'looper_bars'] },
};
const LABELS = {
  drum_enabled: 'Drums', drum_bpm: 'Tempo', drum_pattern: 'Pattern', metronome_enabled: 'Metronome', metronome_bpm: 'Tempo',
  metronome_meter: 'Time signature', tuner_mode: 'String', tuner_instrument: 'Instrument', tuner_reference_hz: 'Reference pitch',
  tuner_tuning: 'Tuning', tuner_chromatic: 'Chromatic', looper_playback: 'Playback', looper_recording_state: 'Recording',
  looper_recorded_length: 'Length', looper_layer_count: 'Layers', looper_bars: 'Bars',
};
const CHOICE_NAMES = { rnb: 'R&B', dadgad: 'DADGAD', drop_c_sharp: 'Drop C#', drop_c_sharp_alt_1: 'Drop C# (alternate)', bass_bead: 'Bass BEAD',
  guitar_3_plus_3: 'Guitar, 3 + 3 headstock', guitar_6_in_line: 'Guitar, 6 in line', bass_4_string: 'Bass, 4 strings', start_first: 'Recording',
  start_second: 'Recording', start_third: 'Recording', stop: 'Stopped', play: 'Playing', pause: 'Paused', resume: 'Playing' };
const choiceName = (value) => CHOICE_NAMES[value] ?? value.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())
  .replace(/\b(open|drop) ([a-g])$/i, (_, word, note) => `${word} ${note.toUpperCase()}`);

/**
 * Android's font size setting enlarges all text. Content grows with it in full;
 * labels in fixed places, such as the tabs, grow by a fifth at most (--fixed).
 */
function measureText() {
  const scale = $('#text-probe').offsetHeight / 100 || 1;
  document.documentElement.style.setProperty('--fixed', String(Math.min(1, 1.2 / scale)));
  document.body.classList.toggle('big-text', scale > 1.35);
}
measureText();
window.addEventListener('resize', measureText);

let effects;
let panel;
let songs;
let tuner;
let session = null; // { link, stop } while connected
let connecting = null; // null, or { text, devices }
const ui = { tab: 'songs', group: 'drum', slotId: 3, filter: 'all', pickups: false, problem: null };
let working = 0; // operations that run() has started, which may take several steps
const AMP_TEMPO = ['drum_bpm', 'metronome_bpm'];
const drafts = { values: new Map(), models: new Map(), tools: new Map(), volume: null };
const readings = { tools: new Map(), volume: null };

// ---- Small helpers ----

const snapshot = () => panel.snapshot();
const slotOf = (state, id = ui.slotId) => state.current?.slots.find((s) => s.slot_id === id);
const numberOf = (state, id) => state.presets.findIndex((p) => p.preset_id === id) + 1;
const displayName = (preset) => preset.name.trim() || 'Unnamed preset';
const draftKey = (presetId, slotId, parameterId) => `${presetId}:${slotId}:${parameterId}`;
const isUser = (id) => id >= FIRST_USER_ID;

function uiValue(slot, definition) {
  const parameter = slot.parameters.find((p) => p.parameter_id === definition.parameter_id);
  return parameter ? Number((parameter.value / definition.wire_multiplier).toFixed(4)) : null;
}
function slotDrafts(state) {
  const prefix = `${state.current?.preset_id}:${ui.slotId}:`;
  return [...drafts.values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ id: Number(key.slice(prefix.length)), value, key }));
}
const draftCount = () => drafts.values.size + drafts.models.size;
function clearDrafts() { drafts.values.clear(); drafts.models.clear(); }

let noticeTimer;
function notify(text, kind = 'info') {
  clearTimeout(noticeTimer);
  $('#notice').hidden = !text;
  $('#notice').className = `notice ${kind}`;
  document.body.classList.toggle('has-notice', !!text);
  $('#notice-text').textContent = text ?? '';
  if (kind === 'done') noticeTimer = setTimeout(() => notify(''), 4000);
}

/** Run one amp operation with the busy strip. Returns undefined on failure. */
async function run(label, operation) {
  if (panel.busy) return undefined;
  notify('');
  $('#busy-label').textContent = label;
  working += 1;
  try {
    const result = await operation();
    if (result?.message) notify(result.message, 'done');
    return result ?? true;
  } catch (error) {
    notify(error.message, 'error');
    return undefined;
  } finally { working -= 1; render(); }
}

function ask(title, text, yes) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-yes').textContent = yes;
  const dialog = $('#confirm-dialog');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((done) => { dialog.addEventListener('close', () => done(dialog.returnValue === 'yes'), { once: true }); });
}

// ---- Connection ----

function startSession(transport, demo, stop) {
  const link = new Link(transport);
  session = { link, stop };
  connecting = null;
  ui.problem = null;
  readings.tools.clear();
  readings.volume = null;
  drafts.tools.clear();
  drafts.volume = null;
  clearDrafts();
  songs.connected(demo);
  panel.attach(link, { demo, pickups: new PickupNotes(demo ? undefined : android.notes) });
  void run('Reading your amp', () => panel.act('refresh')).then((read) => { if (read && session?.link === link) songs.resume(); });
  return link;
}

function endSession(reason, problem = null) {
  connecting = null;
  if (session) {
    session.link.close(reason);
    session.stop();
    session = null;
    const { demo } = panel.state;
    if (panel.detach() && problem && !demo) {
      problem = { ...problem, message: `${problem.message} Your unsaved changes may still be on the amp until another preset is loaded or it is turned off, but this app can no longer save them.` };
    }
    clearDrafts();
    songs.disconnected(!!problem);
    if (problem && !demo && panel.tuner.leftOpen) problem = { ...problem, message: `${problem.message} The tuner was open, so the amp may still be muted. Connect again and the app closes it, or leave the tuner on the amp itself.` };
    if (songs.resuming()) problem = { ...problem, message: `${problem.message} Your place in “${songs.resuming()}” is kept.` };
  }
  ui.problem = problem;
  $$('dialog[open]').forEach((d) => d.close());
  render();
}

function startDemo() {
  const amp = new SimulatedAmp(effects, { latency: 90 });
  const link = startSession(amp, true, () => amp.stop());
  amp.deliver = (hex) => link.receive(hex);
}

function connect() {
  if (!android.available) {
    ui.problem = { message: 'Connecting needs the Android app. You can try the demo here.' };
    render();
    return;
  }
  ui.problem = null;
  connecting = { text: 'Starting Bluetooth' };
  notify('');
  render();
  android.connect();
}

// Called by the Android side. Every event is plain data.
window.ampApp = {
  event(event) {
    switch (event.type) {
      case 'progress': connecting = { text: event.text, devices: event.devices }; render(); break;
      case 'ready': startSession(android.transport(event.mtu), false, () => {}); break;
      case 'packet': session?.link.receive(event.hex); break;
      case 'write': android.writeFinished(event); break;
      case 'closed':
        if (session && panel.state.demo) break; // a late answer about the real amp
        // Tell the link first, so a change in progress is reported as uncertain.
        endSession(event.message, event.quiet ? null : { message: event.message, fix: event.fix });
        android.failPendingWrites();
        break;
      case 'background': tuner?.background(); break;
      case 'file': songs.fileOpened(event); break;
      default:
    }
  },
  /** Back gesture: true when something here was closed. */
  back() {
    if (tuner?.back()) return true;
    const open = $$('dialog[open]').at(-1);
    if (open) { open.close(); return true; }
    if (connecting) { android.disconnect(); return true; }
    if (session && !['songs', 'setlists'].includes(ui.tab)) { showTab('songs'); return true; }
    return !!session && songs.up();
  },
};

// ---- Drawing ----

function render() {
  const state = snapshot();
  const online = state.connected;
  document.body.classList.toggle('offline', !online);
  document.body.classList.toggle('is-demo', online && state.demo);
  $('#status-dot').className = `dot${online ? state.demo ? ' demo' : ' on' : ''}`;
  $('#status-label').textContent = online ? state.demo ? 'Demo amp' : 'Connected' : connecting ? 'Connecting' : 'Not connected';
  $('#demo-bar').hidden = !(online && state.demo);
  $('#view-connect').hidden = online;
  const view = ui.tab === 'setlists' ? 'songs' : ui.tab; // both are drawn by songs.js
  for (const name of ['songs', 'sound', 'volume', 'practice']) $(`#view-${name}`).hidden = !online || view !== name;
  $$('[data-tab]').forEach((b) => { if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  $('#busy').hidden = !state.busy;

  // Redrawing replaces the focused control, so give focus back to its successor.
  const focus = document.activeElement?.dataset?.focus;
  if (!online) renderConnect();
  else {
    const page = ui.tab === 'songs' && songs.onPage();
    document.body.classList.toggle('on-song', page);
    $('#tone-actions').hidden = !page;
    // Songs shows what is on the amp in its own way.
    $('#now').hidden = ui.tab === 'songs' && (page || !!state.current);
    if (view === 'songs') songs.render(state);
    renderDock(state);
    if (ui.tab === 'sound') renderSound(state);
    if (ui.tab === 'volume') renderVolume();
    if (ui.tab === 'practice') renderPractice();
  }
  if ($('#presets-dialog').open) renderPresets(state);
  songs.stage();
  if (focus && document.activeElement === document.body) $(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  applyBusy(state);
}

function applyBusy(state) {
  $$('[data-request]').forEach((b) => { b.disabled = state.busy || b.dataset.off === 'true'; });
  $$('[data-input]').forEach((i) => { i.disabled = state.busy || i.dataset.off === 'true'; });
  // These stay focusable, and a tap on them is ignored while the amp is busy.
  $$('[data-waits]').forEach((b) => b.setAttribute('aria-disabled', String(state.busy)));
  document.body.setAttribute('aria-busy', String(state.busy));
}

function renderConnect() {
  const busy = !!connecting;
  document.body.classList.remove('on-song');
  $('#tone-actions').hidden = true;
  $('#connect-guitar').hidden = !!connecting?.devices || !!ui.problem;
  $('#connect-title').textContent = busy ? connecting.devices ? 'Which amp is yours?' : 'Connecting' : 'Connect to your amp';
  $('#connect-text').textContent = busy ? connecting.text : 'Control your BandBox Solo from this phone.';
  $('#connect').hidden = busy;
  $('#demo').hidden = busy;
  $('#connect-cancel').hidden = !busy;
  $('#connect-problem').hidden = !ui.problem || busy;
  $('#connect-problem').textContent = ui.problem?.message ?? '';
  const fix = !busy && ui.problem?.fix;
  $('#connect-fix').hidden = !fix;
  $('#connect-fix').textContent = fix === 'settings' ? 'Open app settings' : 'Turn on Bluetooth';
  $('#connect-devices').hidden = !connecting?.devices;
  $('#connect-devices').innerHTML = (connecting?.devices ?? []).map((d) => `<button class="device" data-device="${esc(d.id)}"><span><strong>${esc(d.name)}</strong><small>${esc(d.note)}</small></span>${icon('next')}</button>`).join('');
}

function renderDock(state) {
  const preset = state.current;
  $('#now-number').textContent = preset ? numberOf(state, preset.preset_id) || '' : '';
  $('#now-name').textContent = preset ? displayName(preset) : 'Choose a preset';
  const pending = draftCount();
  const trial = songs.trial();
  const note = !preset ? `${plural(state.presets.length, 'preset')} on the amp`
    : pending ? `${plural(pending, 'change')} not applied` : trial ? `Trying ${trial.song}` : state.dirty ? 'Changes not saved' : state.editable ? 'Ready to edit' : 'Not loaded for editing';
  $('#now-note').textContent = note;
  $('#now-note').classList.toggle('warn', !!preset && (pending > 0 || state.dirty));
  const save = $('#save');
  // While a song is being tried, the only way to save is as a new preset.
  save.hidden = !(state.dirty && state.editable) || trial?.state === 'partial';
  save.textContent = trial ? 'Keep' : isUser(preset?.preset_id) ? 'Save' : 'Save as';
  $('#open-presets').disabled = !state.presets.length;
  $('#previous').dataset.off = $('#next').dataset.off = String(state.presets.length < 2);
}

function renderSound(state) {
  const { current } = state;
  let card = '';
  if (state.uncertain) card = ['The app is not sure what the amp has now.', 'Read the amp', 'refresh'];
  else if (!current && state.busy) card = '';
  else if (!current) card = [state.presets.length ? 'The preset was changed on the amp.' : 'Nothing has been read from the amp yet.', 'Read the amp', 'refresh'];
  else if (state.view === 'stale') card = ['Your last changes are shown, but they can no longer be edited or saved from here. Loading replaces them with the saved sound.', 'Load saved sound', 'load'];
  else if (!state.editable) card = ['These are the saved settings. Load the preset to edit it. That replaces any unsaved changes on the amp.', 'Load to edit', 'load'];
  $('#sound-state').innerHTML = card ? `<div class="state-card"><p>${card[0]}</p><button class="button primary" data-request data-focus="state" data-do="${card[2]}">${card[1]}</button></div>` : '';

  const listed = current && state.presets.some((p) => p.preset_id === current.preset_id);
  const choice = PICKUPS.find((p) => listed && p.position === state.pickups[current.preset_id]);
  const open = ui.pickups;
  put($('#pickups'), `<button class="pickup-top" data-pickups data-focus="pickups" aria-expanded="${open}">${choice ? dots(choice.position) : ''}<span class="pickup-text"><strong>${choice ? `${choice.position} ${choice.name}` : 'Not chosen'}</strong><small>${choice ? 'Pickup switch for this sound' : 'Pick the switch position that suits this preset'}</small></span>${icon(open ? 'up' : 'down')}</button>${open ? `<div class="pickup-chooser"><div class="guitar-stage">${guitar({ position: choice?.position, id: 'chooser-' })}</div><div class="pickup-switch" role="group" aria-label="Pickup switch position">${PICKUPS.map((p) => `<button data-pickup="${p.position}" data-focus="pickup-${p.position}" aria-pressed="${p === choice}"${listed ? '' : ' disabled'}><i>${p.position}</i><span>${p.name}</span></button>`).join('')}</div><p class="fine">A reminder on this phone only. ${choice ? 'Tap the chosen position again to clear it.' : 'You still move the switch by hand.'}</p></div>` : ''}`);

  $('#chain').innerHTML = effects.catalog.slots.map((definition) => {
    const slot = slotOf(state, definition.slot_id);
    const model = slot && effects.models.get(modelIdOf(slot));
    const on = slot?.bypass_raw === 0;
    const label = !slot ? '' : on ? 'On' : slot.bypass_raw === UNKNOWN ? 'Not known' : 'Off';
    return `<button class="block${on ? ' on' : ''}" data-slot="${definition.slot_id}" data-focus="slot-${definition.slot_id}" aria-pressed="${definition.slot_id === ui.slotId}"><span class="block-top"><strong>${BLOCKS[definition.key][0]}</strong><small>${label}</small></span><span class="block-name">${esc(slot ? model?.name ?? 'Unknown' : '')}</span></button>`;
  }).join('');
  renderEditor(state);
}

function renderEditor(state) {
  const root = $('#editor');
  const slot = slotOf(state);
  root.hidden = !slot;
  if (!slot) { root.innerHTML = ''; return; }
  const key = effects.catalog.slots.find((s) => s.slot_id === ui.slotId).key;
  const model = effects.models.get(modelIdOf(slot));
  const off = String(!state.editable);
  const on = slot.bypass_raw === 0;
  const unknown = slot.bypass_raw === UNKNOWN;
  const modelKey = `${state.current.preset_id}:${ui.slotId}`;
  const modelDraft = drafts.models.get(modelKey);
  const options = effects.catalog.models.filter((m) => m.slot_id === ui.slotId);
  const parameters = (model?.parameters ?? []).filter((p) => uiValue(slot, p) !== null);
  const changes = slotDrafts(state);

  const settings = modelDraft ? `<p class="fine">The new model starts with its own settings, and the amp may leave the block off.</p>`
    : parameters.map((p) => {
      const label = esc(p.name ?? `Setting ${p.parameter_id + 1}`);
      const value = drafts.values.get(draftKey(state.current.preset_id, ui.slotId, p.parameter_id)) ?? uiValue(slot, p);
      const lock = String(!state.editable || unknown);
      const shared = `data-input data-off="${lock}" data-parameter="${p.parameter_id}" min="${p.ui_min}" max="${p.ui_max}" step="${p.ui_step}" value="${value}"`;
      return `<div class="parameter" data-card="${p.parameter_id}"><label for="number-${p.parameter_id}">${label}</label><input id="number-${p.parameter_id}" class="number" type="number" inputmode="numeric" ${shared}><div class="slider-row"><button class="step" data-input data-off="${lock}" data-step="-1" data-for="${p.parameter_id}" aria-label="${label} down">−</button><input class="range" type="range" aria-label="${label}" ${shared}><button class="step" data-input data-off="${lock}" data-step="1" data-for="${p.parameter_id}" aria-label="${label} up">+</button></div></div>`;
    }).join('') || `<p class="fine">${model?.parameters.length ? 'The amp has not sent settings for this model. Save, then load the preset again to see them.' : 'This block has no settings to adjust.'}</p>`;

  root.innerHTML = `<div class="editor-head"><h2>${BLOCKS[key][1]}</h2><button id="power" class="switch" role="switch" aria-checked="${unknown ? 'mixed' : on}" data-focus="power" data-request data-off="${off}"><span>${unknown ? 'On or off?' : on ? 'On' : 'Off'}</span><i></i></button></div>
    ${unknown ? '<p class="fine warn">The amp did not say whether this block is on. Tap the switch to turn it on.</p>' : ''}
    <label for="model">Model</label><span class="select"><select id="model" class="field" data-input data-focus="model" data-off="${off}">${model ? '' : `<option value="">Unknown model</option>`}${options.map((m) => `<option value="${esc(m.model_id)}"${m.model_id === (modelDraft ?? model?.model_id) ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>${icon('down')}</span>
    <div class="parameters">${settings}</div>
    <div id="apply-bar" class="apply-bar"${modelDraft || changes.length ? '' : ' hidden'}><button id="undo" class="button" data-input>Undo</button><button id="apply" class="button primary" data-request data-focus="apply" data-off="${off}"></button></div>`;
  updateApply(state);
  $$('#editor .range').forEach(fill);
}

function updateApply(state) {
  const changes = slotDrafts(state);
  const model = drafts.models.get(`${state.current.preset_id}:${ui.slotId}`);
  $('#apply-bar').hidden = !model && !changes.length;
  $('#apply').textContent = model ? `Change to ${effects.models.get(model).name}` : changes.length === 1 ? 'Apply change' : `Apply ${changes.length} changes`;
}

const fill = (input) => input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);

function renderVolume() {
  const { input, level } = readings.volume ?? {};
  const value = drafts.volume ?? level?.value;
  const known = level && level.value <= MAX_VOLUME;
  const off = String(!known);
  const note = !readings.volume ? 'Not read yet' : !input.plugged ? 'Nothing is plugged into the amp' : input.input_type_name === 'mic' ? 'Microphone plugged in' : 'Guitar plugged in';
  $('#volume').innerHTML = `<p class="volume-note">${note}</p><p class="volume-level"><output id="volume-value">${value ?? '–'}</output><small> of ${MAX_VOLUME}</small></p>
    <div class="slider-row"><button class="step" data-input data-off="${off}" data-volume-step="-1" aria-label="Volume down">−</button><input id="volume-range" class="range" type="range" min="0" max="${MAX_VOLUME}" step="1" value="${value ?? 0}" data-input data-off="${off}" aria-label="Guitar volume"><button class="step" data-input data-off="${off}" data-volume-step="1" aria-label="Volume up">+</button></div>
    <div class="row-actions"><button class="button" data-request data-focus="read-volume" data-do="readVolume">Read again</button><button id="set-volume" class="button primary" data-request data-focus="set-volume" data-do="setVolume" data-off="${drafts.volume === null}">Set volume</button></div>`;
  fill($('#volume-range'));
}

function readingText(name) {
  const reading = readings.tools.get(name);
  if (!reading) return 'Not read yet';
  if (reading.missing) return 'No reply from the amp';
  if (typeof reading.value === 'boolean') return reading.value ? 'On' : 'Off';
  if (name in { looper_recording_state: 1, looper_playback: 1 } || reading.name) return reading.name ? choiceName(reading.name) : `Unknown (${reading.value})`;
  if (reading.unit === 'ms') return reading.value ? `${(reading.value / 1000).toFixed(1)} s` : 'Empty';
  return `${reading.value}${reading.unit ? ` ${reading.unit === 'bpm' ? 'BPM' : reading.unit}` : ''}`;
}

function toolRow(name) {
  const schema = settingSchema(name);
  const reading = readings.tools.get(name);
  const head = `<div class="tool-head"><label for="tool-${name}">${AMP_TEMPO.includes(name) ? 'Tempo on the amp' : LABELS[name]}</label><span>${esc(readingText(name))}</span></div>`;
  if (!schema) return `<div class="tool">${head}</div>`;
  const button = (value, text) => `<button data-request data-set="${name}" data-value="${value}" data-focus="${name}-${value}" aria-pressed="${reading?.value === value}">${text}</button>`;
  if (schema.type === 'boolean') return `<div class="tool">${head}<div class="segments state" role="group" aria-label="${LABELS[name]}">${button(false, 'Off')}${button(true, 'On')}</div></div>`;
  if (name === 'looper_playback') {
    return `<div class="tool">${head}<div class="segments" role="group" aria-label="Playback">${[['play', 'Play'], ['pause', 'Pause'], ['resume', 'Resume'], ['stop', 'Stop']].map(([value, text]) => `<button data-request data-set="${name}" data-value="${value}" data-focus="${name}-${value}">${text}</button>`).join('')}</div></div>`;
  }
  const draft = drafts.tools.get(name);
  const apply = `<button class="button" data-request data-apply="${name}" data-focus="apply-${name}" data-off="${draft === undefined}">Apply</button>`;
  if (schema.type === 'choice') {
    const value = draft ?? reading?.name;
    const option = (v) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(choiceName(v))}</option>`;
    const family = (v) => (v.startsWith('bass_') ? 'Bass' : v.startsWith('ukulele_') ? 'Ukulele' : 'Guitar');
    const list = name === 'tuner_tuning'
      ? ['Guitar', 'Bass', 'Ukulele'].map((f) => `<optgroup label="${f}">${schema.choices.filter((v) => family(v) === f).map(option).join('')}</optgroup>`).join('')
      : schema.choices.map(option).join('');
    return `<div class="tool">${head}<div class="tool-row"><span class="select"><select id="tool-${name}" class="field" data-input data-tool="${name}">${value ? '' : '<option value="">Choose</option>'}${list}</select>${icon('down')}</span>${apply}</div></div>`;
  }
  const value = draft ?? (reading?.missing ? '' : reading?.value ?? '');
  return `<div class="tool">${head}<div class="tool-row"><button class="step" data-input data-tool-step="-1" data-for="${name}" aria-label="${LABELS[name]} down">−</button><input id="tool-${name}" class="field number" type="number" inputmode="decimal" min="${schema.min}" max="${schema.max}" step="${schema.step}" placeholder="${schema.min}–${schema.max}" value="${value}" data-input data-tool="${name}"><button class="step" data-input data-tool-step="1" data-for="${name}" aria-label="${LABELS[name]} up">+</button>${apply}</div></div>`;
}

function renderPractice() {
  const { group } = ui;
  $$('[data-group]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.group === group)));
  songs.renderMatch(snapshot(), group);
  // On and off stay next to the Match button.
  const power = group === 'drum' || group === 'metronome' ? `${group}_enabled` : '';
  put($('#match-power'), power ? toolRow(power) : '');
  const recorder = group !== 'looper' ? '' : `<div class="row-actions"><button class="button record" data-request data-focus="record" data-looper="start_recording"><i></i>Record new loop</button><button class="button" data-request data-focus="stop" data-looper="stop_recording">Stop recording</button></div><p class="fine">Recording needs an empty, stopped looper, with the drums and metronome off. It continues until you stop it.</p>`;
  const bars = group !== 'looper' ? '' : `<div class="tool"><div class="tool-head"><span class="label">Loop length</span></div><div class="tool-row bars"><span class="select"><select id="bars" class="field" data-input aria-label="Bars">${METRONOME_BARS.map((n) => `<option value="${n}"${n === 4 ? ' selected' : ''}>${plural(n, 'bar')}</option>`).join('')}</select>${icon('down')}</span><span class="select"><select id="bars-mode" class="field" data-input aria-label="With"><option value="drum">with drums</option><option value="metronome">with metronome</option></select>${icon('down')}</span><button class="button" data-request data-focus="bars" data-looper="set_bars">Set</button></div><p class="fine">Start the drums or the metronome first. The looper must be empty. Drums need at least ${DRUM_BARS[0]} bars.</p></div>`;
  $('#practice').innerHTML = `${power ? '' : `<p class="about-tool">${TOOLS[group].about}</p>`}${recorder}${TOOLS[group].controls.filter((n) => n !== power).map(toolRow).join('')}${bars}<button class="button wide" data-request data-focus="read-group" data-do="readGroup">Read these settings again</button>`;
}

function renderPresets(state) {
  $$('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === ui.filter)));
  const query = $('#search').value.trim().toLowerCase();
  const items = state.presets.map((p, i) => ({ ...p, number: i + 1 }))
    .filter((p) => (ui.filter === 'all' || isUser(p.preset_id)) && `${p.number} ${p.name}`.toLowerCase().includes(query));
  $('#presets-title').textContent = `Presets (${state.presets.length})`;
  const row = (p) => {
    const pickup = PICKUPS.find((x) => x.position === state.pickups[p.preset_id]);
    const playing = p.preset_id === state.current?.preset_id;
    return `<button class="preset" data-waits data-focus="preset-${p.preset_id}" data-preset="${p.preset_id}"${playing ? ' aria-current="true"' : ''}><span class="preset-number">${p.number}</span><span class="preset-text"><strong>${esc(displayName(p))}</strong>${pickup ? `<small>${pickup.name} pickup</small>` : ''}</span>${playing ? '<small class="playing-now">On the amp</small>' : ''}${where(pickup?.position)}</button>`;
  };
  const part = (title, list) => (list.length ? `<h3>${title}</h3>${list.map(row).join('')}` : '');
  $('#preset-list').innerHTML = items.length
    ? part('Factory', items.filter((p) => !isUser(p.preset_id))) + part('My presets', items.filter((p) => isUser(p.preset_id)))
    : `<p class="fine">${query ? 'No presets match your search.' : 'You have no presets of your own yet.'}</p>`;
  applyBusy(state);
}

// ---- Actions ----

function showTab(tab) {
  ui.tab = tab;
  render();
  $('#main').scrollTop = 0;
  if (tab === 'volume' && !readings.volume) void readVolume();
  if (tab === 'practice') void readGroup(false);
}

function openPresets() {
  $('#search').value = '';
  $('#presets-dialog').showModal();
  renderPresets(snapshot());
  // Open the list at the preset that is playing, not in the search box.
  const row = $('.preset[aria-current]') ?? $('.preset');
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'center' });
}

/** Ask before unsaved changes are replaced. A tried song that was not adjusted is no loss. */
async function confirmLoss() {
  const state = snapshot();
  const pending = draftCount();
  if ((state.dirty && !songs.disposable()) || pending) {
    const what = state.dirty ? 'The changes you made to this sound are not saved.' : `${plural(pending, 'change')} not applied yet.`;
    return ask('Lose your changes?', `${what} Loading a preset replaces them.`, 'Load anyway');
  }
  return true;
}

async function load(presetId) {
  if (!await confirmLoss()) return;
  $('#presets-dialog').close();
  if (await run('Loading preset', () => panel.act('load', presetId))) { clearDrafts(); songs.ended(); }
  render();
  if (ui.tab !== 'songs') $('#main').scrollTop = 0;
}

function step(direction) {
  const { presets, current } = snapshot();
  const list = ui.filter === 'user' && presets.some((p) => isUser(p.preset_id)) ? presets.filter((p) => isUser(p.preset_id)) : presets;
  const at = list.findIndex((p) => p.preset_id === current?.preset_id);
  const next = at < 0 ? 0 : (at + direction + list.length) % list.length;
  if (list[next]) void load(list[next].preset_id);
}

let nameGiven = {}; // what the name dialog is open for

/** kind is 'rename' or 'saveAs'; anything else needs its own title, label and submit(name). */
function openName(kind, given = {}) {
  const { current } = snapshot();
  const rename = kind === 'rename';
  nameGiven = { kind, ...given };
  $('#name-label').textContent = given.label ?? 'Preset name';
  $('#name-title').textContent = given.title ?? (rename ? 'Rename preset' : 'Save as new preset');
  $('#name-text').textContent = given.text ?? (given.submit ? '' : rename ? 'The sound stays the same.' : `Saves the sound you hear now. The original stays as it was.${draftCount() ? ' Changes you have not applied are not included.' : ''}`);
  fillField($('#name-input'), given.value ?? (rename ? current.name.trim() : ''));
  $('#name-error').textContent = '';
  $('#name-submit').textContent = given.action ?? (rename ? 'Rename' : 'Save');
  $('#name-dialog').showModal();
  $('#name-input').focus();
}

async function submitName() {
  const name = $('#name-input').value.trim();
  if (!name) { $('#name-error').textContent = 'Type a name first.'; $('#name-input').focus(); return; }
  const { current } = snapshot();
  $('#name-dialog').close();
  const { kind, submit } = nameGiven;
  if (submit) { await submit(name); return; }
  if (kind === 'rename') {
    if (await run('Renaming', () => panel.act('rename', current.preset_id, name))) { songs.renamed(current.preset_id, current.name, name); render(); }
  } else if (await run('Saving new preset', () => panel.act('saveAs', current.preset_id, name, current.genre < 255 ? current.genre : 0))) {
    clearDrafts();
    songs.ended();
    render();
  }
}

async function save() {
  if (songs.trial()) { songs.askKeep(); return; }
  const { current } = snapshot();
  if (!isUser(current.preset_id)) { openName('saveAs'); return; }
  const left = draftCount();
  await run('Saving', async () => {
    await panel.act('save', current.preset_id);
    return { message: left ? `Saved. ${plural(left, 'change')} not applied yet.` : 'Saved on the amp' };
  });
}

async function applyEdits() {
  const state = snapshot();
  const { preset_id } = state.current;
  const slotId = ui.slotId;
  const modelKey = `${preset_id}:${slotId}`;
  const modelId = drafts.models.get(modelKey);
  if (modelId) {
    await run('Changing model', async () => {
      const { slot } = await panel.act('setModel', preset_id, slotId, modelId);
      songs.touched();
      drafts.models.delete(modelKey);
      for (const { key } of slotDrafts(state)) drafts.values.delete(key);
      return { message: slot.bypass_raw === 0 ? 'Model changed' : slot.bypass_raw === 1 ? 'Model changed. The amp left this block off.' : 'Model changed' };
    });
    return;
  }
  const changes = slotDrafts(state);
  await run(changes.length === 1 ? 'Applying change' : 'Applying changes', async () => {
    for (const [index, { id, value, key }] of changes.entries()) {
      try { await panel.act('setParameter', preset_id, slotId, id, value); } catch (error) {
        if (index) error.message = `${index} of ${changes.length} changes applied, then: ${error.message}`;
        throw error;
      }
      songs.touched();
      drafts.values.delete(key);
    }
    return { message: 'Applied' };
  });
}

async function readVolume() {
  const result = await run('Reading volume', () => panel.act('readVolume'));
  if (result) { readings.volume = result; drafts.volume = null; }
  render();
}

async function setVolume() {
  const result = await run('Setting volume', () => panel.act('setVolume', drafts.volume));
  if (result) { readings.volume = result; drafts.volume = null; notify(`Volume is ${result.level.value}`, 'done'); }
  render();
}

/** Read each setting in the open tool. Stops if the amp is not answering. */
async function readGroup(again) {
  const names = TOOLS[ui.group].controls;
  const wanted = again ? names : names.filter((n) => !readings.tools.has(n));
  if (!wanted.length) return;
  await run('Reading settings', async () => {
    let missed = 0;
    for (const name of wanted) {
      try { readings.tools.set(name, await panel.act('readTool', name)); missed = 0; } catch (error) {
        if (!panel.state.connected) throw error;
        readings.tools.set(name, { missing: true });
        missed += 1;
        if (missed === 2) throw new Error('The amp is not answering these settings. Try reading them again.');
      }
    }
  });
}

async function setTool(name, value) {
  const result = await run('Setting', () => panel.act('setTool', name, value));
  if (result) {
    readings.tools.set(name, result);
    drafts.tools.delete(name);
    notify(`${LABELS[name]}: ${readingText(name)}`, 'done');
  }
  render();
}

async function looper(action) {
  const labels = { start_recording: 'Checking the looper', stop_recording: 'Stopping', set_bars: 'Checking the looper' };
  const bars = action === 'set_bars' ? [Number($('#bars').value), $('#bars-mode').value] : [];
  const result = await run(labels[action], () => panel.act('looper', action, ...bars));
  if (!result) return;
  if (action === 'set_bars') { readings.tools.set('looper_bars', { value: result.value }); notify(`Loop length: ${plural(result.value, 'bar')}`, 'done'); }
  else if (action === 'start_recording') { readings.tools.set('looper_recording_state', { value: 1, name: 'start_first' }); notify('Recording. Tap Stop recording when you are done.', 'info'); }
  else {
    ['looper_recorded_length', 'looper_layer_count', 'looper_playback'].forEach((n) => readings.tools.delete(n));
    readings.tools.set('looper_recording_state', { value: 0, name: 'stop' });
    await readGroup(false);
    notify(result.length_ms ? `Recording stopped. The loop is ${(result.length_ms / 1000).toFixed(1)} s long.` : 'Recording stopped, but the amp did not report a loop.', 'done');
  }
  render();
}

function setValueDraft(parameterId, value) {
  const state = snapshot();
  const slot = slotOf(state);
  const definition = effects.models.get(modelIdOf(slot)).parameters.find((p) => p.parameter_id === parameterId);
  const clean = Math.min(definition.ui_max, Math.max(definition.ui_min, Math.round(value)));
  const key = draftKey(state.current.preset_id, ui.slotId, parameterId);
  if (clean === uiValue(slot, definition)) drafts.values.delete(key); else drafts.values.set(key, clean);
  updateApply(state);
  renderDock(state);
  applyBusy(state);
  return clean;
}

function setVolumeDraft(value) {
  const clean = Math.min(MAX_VOLUME, Math.max(0, value));
  drafts.volume = clean === readings.volume.level.value ? null : clean;
  $('#volume-value').textContent = clean;
  $('#volume-range').value = clean;
  fill($('#volume-range'));
  $('#set-volume').dataset.off = String(drafts.volume === null);
  applyBusy(snapshot());
}

function setToolDraft(name, input) {
  if (input.value === '' || !input.checkValidity()) drafts.tools.delete(name);
  else drafts.tools.set(name, input.tagName === 'SELECT' ? input.value : Number(input.value));
  $(`[data-apply="${name}"]`).dataset.off = String(!drafts.tools.has(name));
  applyBusy(snapshot());
}

const DO = {
  refresh: () => run('Reading your amp', () => panel.act('refresh')),
  load: () => load(snapshot().current.preset_id),
  readVolume, setVolume, readGroup: () => readGroup(true),
};

const BUTTONS = {
  'menu-button': () => {
    const state = snapshot();
    $$('#menu-dialog [data-request], #menu-disconnect').forEach((b) => { b.hidden = !state.connected; });
    $('#menu-reload').dataset.off = String(!state.current);
    $('#menu-save-as').dataset.off = String(!state.editable);
    $('#menu-rename').dataset.off = String(!state.current || !isUser(state.current.preset_id));
    applyBusy(state);
    $('#menu-dialog').showModal();
  },
  'menu-read': () => DO.refresh(),
  'menu-reload': () => DO.load(),
  'menu-save-as': () => (songs.trial()?.state === 'ok' ? songs.askKeep() : openName('saveAs')),
  'menu-rename': () => openName('rename'),
  'menu-disconnect': async () => {
    if (panel.state.dirty && !await ask('Disconnect now?', 'Changes that are not saved can no longer be saved from this app after you disconnect.', 'Disconnect')) return;
    await leave();
  },
  'menu-about': async () => {
    $('#version').textContent = android.version;
    $('#about-dialog').showModal();
    if (!$('#licences').textContent) $('#licences').textContent = await (await fetch('licences.txt')).text();
  },
  'notice-close': () => notify(''),
  connect, demo: startDemo, 'exit-demo': () => endSession('demo ended'), 'connect-cancel': () => android.disconnect(),
  'connect-fix': () => android.fix(ui.problem.fix),
  'open-presets': openPresets, previous: () => step(-1), next: () => step(1), save,
  power: () => { const s = snapshot(); const slot = slotOf(s); return run('Switching block', async () => { await panel.act('setActive', s.current.preset_id, slot.slot_id, slot.bypass_raw !== 0); songs.touched(); }); },
  apply: applyEdits,
  undo: () => { const s = snapshot(); drafts.models.delete(`${s.current.preset_id}:${ui.slotId}`); slotDrafts(s).forEach(({ key }) => drafts.values.delete(key)); render(); },
  'confirm-yes': () => $('#confirm-dialog').close('yes'),
};

async function leave() {
  await panel.tuner.close(); // the amp is muted until this is done
  const { demo } = panel.state;
  endSession('disconnected');
  if (!demo) android.disconnect();
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) { if (event.target.closest('summary')) tick(); return; }
  if (isOff(button)) return;
  const d = button.dataset;
  if (d.lists !== 'go' && d.tap === undefined) tick(); // play mode and the tap pad do this themselves
  if (button.classList.contains('menu-item')) $('#menu-dialog').close();
  if (d.close !== undefined) button.closest('dialog').close();
  else if (BUTTONS[button.id]) void BUTTONS[button.id]();
  else if (d.tuner) tuner.click(button);
  else if (songs.click(button)) return;
  else if (d.do) void DO[d.do]();
  else if (d.tab) showTab(d.tab);
  else if (d.device) android.choose(d.device);
  else if (d.preset) void load(Number(d.preset));
  else if (d.filter) { ui.filter = d.filter; renderPresets(snapshot()); }
  else if (d.group) { ui.group = d.group; render(); void readGroup(false); }
  else if (d.slot) { ui.slotId = Number(d.slot); render(); $('#editor').scrollIntoView({ block: 'nearest' }); }
  else if (d.pickups !== undefined) { ui.pickups = !ui.pickups; render(); }
  else if (d.pickup) {
    const { current, pickups } = snapshot();
    const position = Number(d.pickup);
    try { panel.setPickup(current.preset_id, pickups[current.preset_id] === position ? null : position); } catch (error) { notify(error.message, 'error'); }
  } else if (d.step) {
    const card = button.closest('.parameter');
    const clean = setValueDraft(Number(d.for), Number(card.querySelector('.range').value) + Number(d.step));
    card.querySelectorAll('[data-parameter]').forEach((i) => { i.value = clean; });
    fill(card.querySelector('.range'));
  } else if (d.volumeStep) setVolumeDraft(Number($('#volume-range').value) + Number(d.volumeStep));
  else if (d.toolStep) {
    const input = $(`#tool-${d.for}`);
    if (input.value === '') input.value = input.min; else if (Number(d.toolStep) > 0) input.stepUp(); else input.stepDown();
    setToolDraft(d.for, input);
  } else if (d.set) void setTool(d.set, d.value === 'true' ? true : d.value === 'false' ? false : d.value);
  else if (d.apply) void setTool(d.apply, drafts.tools.get(d.apply));
  else if (d.looper) void looper(d.looper);
});

document.addEventListener('input', (event) => {
  const input = event.target;
  if (input.id === 'search') renderPresets(snapshot());
  else if (input.id === 'song-search') songs.searched();
  else if (input.id === 'volume-range') setVolumeDraft(Number(input.value));
  else if (input.dataset.tool) setToolDraft(input.dataset.tool, input);
  else if (input.dataset.parameter && input.value !== '') {
    const clean = setValueDraft(Number(input.dataset.parameter), Number(input.value));
    // Leave the text field alone while typing: "1" may become "100".
    input.closest('.parameter').querySelectorAll('[data-parameter]').forEach((i) => { if (i !== input) i.value = clean; });
    fill(input.closest('.parameter').querySelector('.range'));
  }
});

document.addEventListener('change', (event) => {
  const input = event.target;
  if (input.id === 'model' && input.value) {
    const { current } = snapshot();
    const key = `${current.preset_id}:${ui.slotId}`;
    if (input.value === modelIdOf(slotOf(snapshot()))) drafts.models.delete(key); else drafts.models.set(key, input.value);
    render();
  } else if (input.dataset.parameter) {
    input.value = input.closest('.parameter').querySelector('.range').value;
  }
});

$('#name-form').addEventListener('submit', (event) => { event.preventDefault(); void submitName(); });
// Tapping outside a dialog closes it.
$$('dialog').forEach((dialog) => dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); }));

// ---- Updates: when a note may appear, and when the app may close ----

const recording = () => [1, 2, 3].includes(readings.tools.get('looper_recording_state')?.value) && panel.state.connected;
const updateHooks = {
  canInterrupt: () => !panel.busy && !working && !connecting && !panel.state.dirty && !draftCount() && !drafts.tools.size && drafts.volume === null
    && !recording() && !songs.trial() && !songs.trying() && !songs.playing() && !$('dialog[open]'),
  installBlock: () => {
    if (panel.busy || working || connecting || songs.trying()) return 'The app is talking to the amp. Wait until it has finished, then tap Install again.';
    if (recording()) return 'The looper is recording. Stop it first, then tap Install again.';
    if ($('#stage-dialog').open) return 'Play mode is open. Leave it first, then tap Install again.';
    return (panel.state.dirty && !panel.state.demo) || draftCount() || songs.trial() || typed() ? 'unsaved' : '';
  },
};

async function start() {
  effects = new Effects(await (await fetch('core/effect_catalog.json')).json());
  panel = new Panel(effects, new PickupNotes());
  songs = createSongs({ effects, panel, snapshot, run, ask, notify, render, load, openName, clearDrafts, draftCount, confirmLoss, displayName, isUser, showTab, tab: () => ui.tab,
    /** The open practice tool, and with a name: open that one. */
    practice: (group) => { if (group) ui.group = group; return { group: ui.group }; },
    reading: (name) => readings.tools.get(name),
    /** What the amp confirmed for a tool, or null when that is no longer known. */
    toolRead: (name, reading) => { if (reading) readings.tools.set(name, reading); else readings.tools.delete(name); drafts.tools.delete(name); },
    blockNames: Object.fromEntries(Object.entries(BLOCKS).map(([key, [, name]]) => [key, name])) });
  tuner = createTuner({ panel, notify, recording, working: () => working > 0, trying: () => songs.trying(), referenceSet: (hz) => readings.tools.set('tuner_reference_hz', { value: hz, unit: 'Hz' }) });
  await songs.start();
  panel.onChange = render;
  panel.onNotice = (text) => notify(text, 'error');
  render();
  startUpdates(updateHooks);
}
void start();
