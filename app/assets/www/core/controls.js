// The Solo's operations: read, load, save, edit, volume, practice tools.
// Port of BandBox Studio's Controls class for one persistent connection.
import { differences, nextStep, stepsLeft } from './apply.js';
import { fromHex } from './bytes.js';
import { EFFECT_FEATURE, mergeReport, modelIdOf, UNKNOWN } from './effects.js';
import * as looper from './looper.js';
import { buildVolume } from './mixer.js';
import * as onboard from './onboard.js';
import * as presets from './presets.js';

const SELECTION = 0x3442;
const TOOL_READ_MS = 3000;
const FOLLOW_MS = 900; // the longest that one step of a followed tempo can hold up the next song
const TEMPO_OF = { drum: 'drum_bpm', metronome: 'metronome_bpm' };

/** Something was sent but not confirmed, so the amp's state is now unknown. */
export class Uncertain extends Error {}

const decodes = (parse) => (valueHex) => { try { parse(fromHex(valueHex)); return true; } catch { return false; } };

function sameSettings(expected, saved) {
  if (expected.slots.length !== saved.slots.length) return false;
  return expected.slots.every((a) => {
    const b = saved.slots.find((s) => s.slot_id === a.slot_id);
    return b && a.algorithm_id === b.algorithm_id && a.config_id === b.config_id
      && (a.bypass_raw === UNKNOWN || a.bypass_raw === b.bypass_raw)
      && a.parameters.length === b.parameters.length
      && a.parameters.every((p) => b.parameters.some((q) => q.parameter_id === p.parameter_id && q.value_hex === p.value_hex));
  });
}

export class Controls {
  constructor(effects) {
    this.effects = effects;
    this.link = null;
    this.preview = null; // Verified live settings of the preset loaded in this session.
    this.reportedSelection = null; // Last preset ID that the amp itself reported.
    this.settingWrites = 0; // Attempted setting writes, for the safety tests and the panel.
    this.onOutsideChange = () => {};
  }

  attach(link) {
    this.link = link;
    this.preview = null;
    this.reportedSelection = null;
    link.onReport = (feature, valueHex) => this.unclaimedReport(feature, valueHex);
  }

  detach() {
    this.link = null;
    this.preview = null;
    this.reportedSelection = null;
  }

  // The amp may report something that nobody asked for just now, such as a
  // preset or effect changed on the amp. Show what it says.
  unclaimedReport(feature, valueHex) {
    if (feature === SELECTION) {
      const raw = fromHex(valueHex);
      if (raw.length !== 2 || raw[0] !== presets.CHANNEL) return;
      this.reportedSelection = raw[1];
      this.onOutsideChange('selection', raw[1]);
    } else if (feature === EFFECT_FEATURE) this.absorb(valueHex);
  }

  absorb(valueHex) {
    if (!this.preview) return;
    try {
      const raw = fromHex(valueHex);
      if (raw.length < 8 || raw[0] !== presets.CHANNEL || raw[1] !== this.preview.preset_id || raw[2] > 4) return;
      const [report, end] = presets.parseSlot(raw, 3);
      if (end !== raw.length) return;
      const at = this.preview.slots.findIndex((s) => s.slot_id === report.slot_id);
      if (at < 0) return;
      const merged = mergeReport(this.preview.slots[at], raw[2], report);
      if (JSON.stringify(merged) === JSON.stringify(this.preview.slots[at])) return;
      this.preview.slots[at] = merged;
      this.onOutsideChange('effect');
    } catch { /* An unreadable extra report changes nothing. */ }
  }

  async exchange(request, matcher, options) {
    if (!this.link) throw new Error('Connect to your amp first');
    const result = await this.link.exchange(request, matcher, options);
    this.settingWrites += result.setting_writes;
    if (request.setting_write && !result.verified) {
      this.preview = null;
      throw new Uncertain(result.errors.join('; '));
    }
    return result;
  }

  async query(request, matcher, what, options) {
    const result = await this.exchange(request, matcher, options);
    if (!result.verified) throw new Error(`Could not read ${what}: ${result.errors.join('; ')}.`);
    return result.matches.at(-1);
  }

  // ---- Reading ----

  async inventory() {
    const value = await this.query(presets.readInventory(), decodes(presets.parseInventory), 'the preset list');
    return presets.parseInventory(fromHex(value));
  }

  async details(presetId) {
    const value = await this.query(presets.readDetails(presetId),
      (raw) => presets.parsePresetInfo(fromHex(raw)).preset_id === presetId, 'the preset settings', { ackOptional: true });
    return presets.parsePresetInfo(fromHex(value));
  }

  /** The ID of the amp's selected preset. */
  async selection() {
    const value = await this.query(presets.readSelection(),
      (raw) => presets.parseSelection(fromHex(raw)).channel === presets.CHANNEL, 'the selected preset', { ackOptional: true });
    const { preset_id } = presets.parseSelection(fromHex(value));
    this.reportedSelection = preset_id;
    return preset_id;
  }

  /** The amp's selected preset, with its saved (not live) settings. */
  async current() {
    const preset_id = await this.selection();
    const info = await this.details(preset_id);
    if (this.reportedSelection !== preset_id) throw new Error('The preset changed while it was being read. Read the amp again.');
    return info;
  }

  async refresh() {
    return { current: await this.current(), inventory: await this.inventory() };
  }

  // ---- Presets ----

  /** After a confirmed write, a failed read-back still leaves the result unknown. */
  async readBack(read) {
    try { return await read(); } catch (error) { this.preview = null; throw new Uncertain(error.message); }
  }

  /** With `name`, nothing is sent unless the amp still has the preset under that name. */
  async selectPreset(presetId, name) {
    const list = await this.inventory();
    if (!list.some((p) => p.preset_id === presetId)) throw new Error('That preset is no longer on the amp. Read the amp again.');
    if (name !== undefined && list.find((p) => p.preset_id === presetId).name.trim() !== name.trim()) {
      const error = new Error('That preset has another name now, so it was not loaded.');
      error.inventory = list;
      throw error;
    }
    const request = presets.select(presetId);
    await this.exchange(request, (raw) => raw === request.value_hex);
    this.preview = null; // The old preset's live settings are gone.
    const info = await this.readBack(() => this.current());
    if (info.preset_id !== presetId) { this.preview = null; throw new Uncertain('the amp changed to another preset'); }
    this.preview = structuredClone(info);
    return { preset: info, inventory: list };
  }

  async operation(request, sourceId) {
    const selected = await this.current();
    if (selected.preset_id !== sourceId) throw new Error('The amp is on a different preset now. Nothing was sent.');
    const before = (await this.inventory()).map((p) => p.preset_id);
    if (!before.includes(sourceId)) throw new Error('That preset is no longer on the amp');
    const result = await this.exchange(request, (raw) => !!presets.parseOperationResponse(raw, request, before));
    const report = presets.parseOperationResponse(result.matches.at(-1), request, before);
    const inventory = await this.readBack(() => this.inventory());
    const found = inventory.find((p) => p.preset_id === (report.new_preset_id ?? sourceId));
    const named = request.action === 'save_user_preset' || found?.name === report.name;
    const genre = request.action !== 'save_as' || found?.genre === report.genre;
    if (!found || !named || !genre) { this.preview = null; throw new Uncertain('the preset list does not show the change'); }
    return { report, inventory };
  }

  async savePreset(presetId) {
    const request = presets.saveUserPreset(presetId);
    const expected = this.requirePreview(presetId);
    const { inventory } = await this.operation(request, presetId);
    const saved = await this.readBack(() => this.current());
    if (saved.preset_id !== presetId || !sameSettings(expected, saved)) {
      this.preview = null;
      throw new Uncertain('the saved preset does not match what was sent');
    }
    this.preview = structuredClone(saved);
    return { preset: saved, inventory };
  }

  async saveAs(presetId, name, genre = 0) {
    this.requirePreview(presetId);
    const { report, inventory } = await this.operation(presets.saveAs(presetId, name, genre), presetId);
    const info = await this.readBack(() => this.details(report.new_preset_id));
    if (info.name !== name || info.genre !== genre) { this.preview = null; throw new Uncertain('the new preset has a different name'); }
    return { new_preset_id: report.new_preset_id, inventory };
  }

  async renamePreset(presetId, name) {
    const { inventory } = await this.operation(presets.rename(presetId, name), presetId);
    if (this.preview?.preset_id === presetId) this.preview.name = name;
    return { inventory };
  }

  // ---- Effects ----

  requirePreview(presetId) {
    if (this.preview?.preset_id !== presetId) throw new Error('Load this preset before changing it');
    return structuredClone(this.preview);
  }

  async editableSlot(presetId, slotId) {
    this.requirePreview(presetId);
    const selected = await this.current();
    if (selected.preset_id !== presetId) {
      this.preview = null;
      throw new Error('The amp is on a different preset now. Nothing was sent.');
    }
    const slot = this.requirePreview(presetId).slots.find((s) => s.slot_id === slotId);
    if (!slot) throw new Error('This preset does not have that block');
    return slot;
  }

  async setParameter(presetId, slotId, parameterId, value) {
    const slot = await this.editableSlot(presetId, slotId);
    if (slot.bypass_raw === UNKNOWN) throw new Error('The amp did not say whether this block is on. Turn it on or off first.');
    return this.effect(this.effects.setParameter(presetId, slot, parameterId, value));
  }

  async setModel(presetId, slotId, modelId) {
    const slot = await this.editableSlot(presetId, slotId);
    return this.effect(this.effects.setModel(presetId, slotId, modelIdOf(slot), modelId));
  }

  async setActive(presetId, slotId, active) {
    const slot = await this.editableSlot(presetId, slotId);
    return this.effect(this.switchRequest(presetId, slot, active));
  }

  /**
   * Bring the live sound to `targets` (see tones.js) as one guarded sequence.
   * Nothing is stored and no write is repeated. It stops at the first problem.
   *
   * Single edits read the selected preset before every write. Here that is done
   * once before the first write and once after the last. In between, every write
   * names its preset and every reply must name the same one, and a selection
   * report from the amp stops the sequence before the next write. If the amp
   * changed presets without any report, the last check finds it. The worst case
   * is then unsaved changes to a live sound; no stored preset can be touched.
   */
  async apply(presetId, targets, { onStep = () => {}, cancelled = () => false } = {}) {
    const checkSelected = (selected) => {
      if (selected === presetId) return;
      this.preview = null;
      throw new Error('The preset was changed on the amp, so nothing more was sent.');
    };
    this.requirePreview(presetId);
    checkSelected(await this.selection());
    const sent = new Set();
    for (;;) {
      checkSelected(this.reportedSelection);
      const live = this.requirePreview(presetId);
      const step = nextStep(live, targets);
      if (!step) break;
      if (cancelled()) { const stop = new Error('Stopped.'); stop.cancelled = true; throw stop; }
      // Being asked for the same write again means that something undid it.
      if (sent.has(step.key)) throw new Error('A setting was changed on the amp at the same time.');
      sent.add(step.key);
      await this.effect(this.requestFor(presetId, live, step));
      onStep({ done: sent.size, left: stepsLeft(this.requirePreview(presetId), targets) });
    }
    if (sent.size) {
      try { checkSelected(await this.readBack(() => this.selection())); } catch (error) {
        if (error instanceof Uncertain) error.prefix = 'All settings were sent, but the last check failed. ';
        throw error;
      }
    }
    return { writes: sent.size, differences: differences(this.requirePreview(presetId), targets) };
  }

  requestFor(presetId, live, step) {
    const slot = live.slots.find((s) => s.slot_id === step.slot_id);
    if (step.kind === 'model') return this.effects.setModel(presetId, step.slot_id, modelIdOf(slot), step.model_id);
    if (step.kind === 'set') return this.effects.setParameter(presetId, slot, step.parameter_id, step.value);
    return this.switchRequest(presetId, slot, step.active);
  }

  switchRequest(presetId, slot, active) {
    // With an unknown state both choices are a real change.
    if (slot.bypass_raw === UNKNOWN) slot.bypass_raw = active ? 1 : 0;
    return this.effects.setBypass(presetId, slot, active);
  }

  async effect(request) {
    const result = await this.exchange(request, (raw) => this.effects.matchReply(request, raw));
    const { expected } = request;
    const model = this.effects.models.get(expected.model_id);
    const index = this.preview.slots.findIndex((s) => s.slot_id === expected.slot_id);
    let slot = this.preview.slots[index];
    let matched = false;
    const others = [];
    try {
      for (const valueHex of result.reports) {
        const raw = fromHex(valueHex);
        if (raw.length < 4 || raw[0] !== expected.channel || raw[1] !== expected.preset_id || raw[3] !== expected.slot_id) {
          others.push(valueHex);
          continue;
        }
        const [report, end] = presets.parseSlot(raw, 3);
        const change = raw[2];
        if (end !== raw.length || change > 4) throw new Error('the amp sent an unreadable report');
        if (!matched && !this.effects.matchReply(request, valueHex)) continue;
        matched = true;
        for (const field of ['algorithm_id', 'config_id']) {
          if (report[field] !== model[field] && (report[field] !== UNKNOWN || change === 0)) throw new Error('the block changed again');
        }
        if (expected.bypass !== undefined && report.bypass_raw !== UNKNOWN && report.bypass_raw !== expected.bypass) {
          throw new Error('the block switched on or off again');
        }
        if (expected.parameter_id !== undefined) {
          const value = report.parameters.find((p) => p.parameter_id === expected.parameter_id)?.value_hex;
          if (value === undefined ? change === 0 : value !== expected.value_hex) throw new Error('the setting changed again');
        }
        slot = mergeReport(slot, change, report);
      }
    } catch (error) {
      this.preview = null;
      throw new Uncertain(error.message);
    }
    this.preview.slots[index] = slot;
    others.forEach((valueHex) => this.absorb(valueHex));
    return { slot: structuredClone(slot) };
  }

  // ---- Volume and practice tools ----

  async readTool(control, inputType) {
    const request = onboard.buildRead(control, inputType);
    const value = await this.query(request, (raw) => onboard.responseMatches(request, raw), 'this setting', { reply: TOOL_READ_MS });
    return { ...onboard.decodeResponse(request.response_feature, fromHex(value)), raw_hex: value };
  }

  async readVolume() {
    const input = await this.readTool('channel_input');
    if (!input.plugged) return { input, level: null };
    if (!input.input_type_name) throw new Error('The amp did not recognise what is plugged in');
    const level = await this.readTool('channel_volume', input.input_type_name);
    return { input, level };
  }

  async setVolume(value) {
    const started = performance.now();
    const { input, level } = await this.readVolume();
    // An unplugged input has no level; the builder explains that.
    const request = buildVolume(value, input.raw_hex, level?.raw_hex ?? '');
    if (performance.now() - started > 30000) throw new Error('The volume reading is too old. Try again.');
    const result = await this.exchange(request, (raw) => onboard.responseMatches(request, raw));
    return { input, level: onboard.decodeResponse(request.response_feature, fromHex(result.matches.at(-1))) };
  }

  async setTool(control, value) {
    const request = onboard.buildSet(control, value);
    const result = await this.exchange(request, (raw) => onboard.responseMatches(request, raw));
    return onboard.decodeResponse(request.response_feature, fromHex(result.matches.at(-1)));
  }

  /** Set the drum or metronome tempo, unless a loop is in the way. `loopOk`: the player has agreed to a stored loop. */
  async matchTempo(tool, bpm, { loopOk = false } = {}) {
    const request = onboard.buildSet(TEMPO_OF[tool], bpm);
    const started = performance.now();
    const state = {};
    for (const control of looper.TEMPO_CHECKS) {
      try { state[control] = (await this.readTool(control)).value; } catch (error) {
        throw new Error(`The app could not check the looper, so the tempo was not changed. ${error.message}`);
      }
    }
    const block = looper.tempoBlock({ ...state, verified: true, age_seconds: (performance.now() - started) / 1000 });
    if (block && (block.firm || !loopOk)) { const error = new Error(block.text); error.loop = block.firm ? 'busy' : 'stored'; throw error; }
    const result = await this.exchange(request, (raw) => onboard.responseMatches(request, raw));
    return onboard.decodeResponse(request.response_feature, fromHex(result.matches.at(-1)));
  }

  /**
   * The metronome tempo of a setlist song, after its preset was confirmed. It
   * must never get in the way of the next song: short waits, a look at
   * `cancelled` before every request, and a failure says nothing about the preset.
   */
  async followTempo(bpm, { cancelled = () => false } = {}) {
    const request = onboard.buildSet('metronome_bpm', bpm);
    const { link } = this;
    const short = { reply: FOLLOW_MS };
    const ready = () => link && this.link === link && !link.closed && !cancelled();
    const state = { verified: true, age_seconds: 0 };
    for (const control of looper.TEMPO_CHECKS) {
      if (!ready()) return 'cancelled';
      const read = onboard.buildRead(control);
      const answer = await link.exchange(read, (raw) => onboard.responseMatches(read, raw), short);
      if (!answer.verified) return 'failed';
      state[control] = onboard.decodeResponse(read.response_feature, fromHex(answer.matches.at(-1))).value;
    }
    if (looper.tempoBlock(state)) return 'loop';
    if (!ready()) return 'cancelled';
    const result = await link.exchange(request, (raw) => onboard.responseMatches(request, raw), short);
    this.settingWrites += result.setting_writes;
    return result.verified ? 'set' : 'failed';
  }

  async looper(action, bars, mode) {
    const controls = ['looper_recording_state'];
    if (action !== 'stop_recording') {
      controls.push('looper_recorded_length', 'looper_layer_count', 'looper_playback', 'drum_enabled', 'metronome_enabled');
    }
    if (action === 'set_bars') controls.push('looper_bars', 'looper_estimated_duration_ms');
    const started = performance.now();
    const state = { mode };
    for (const control of controls) state[control] = (await this.readTool(control)).value;
    state.verified = true;
    state.age_seconds = (performance.now() - started) / 1000;
    const request = action === 'start_recording' ? looper.buildRecordingStart(state)
      : action === 'stop_recording' ? looper.buildRecordingStop(state) : looper.buildBars(bars, state);
    await this.exchange(request, (raw) => raw === request.value_hex);
    if (action !== 'stop_recording') return { value: fromHex(request.value_hex)[0] };
    let length = null;
    try { length = (await this.readTool('looper_recorded_length')).value; } catch { /* Reported as unknown. */ }
    return { value: 0, length_ms: length };
  }
}
