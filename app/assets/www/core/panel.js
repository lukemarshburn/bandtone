// What the screen shows, and the only way it can act on the amp. One action at
// a time; every failure says whether something may have been sent.
import { Controls, Uncertain } from './controls.js';
import { FIRST_USER_ID } from './presets.js';
import { resolve } from './tones.js';
import { Tuner } from './tuner.js';

const UNCERTAIN = 'The amp did not confirm this, so it may or may not have happened. It was not sent again. Read the amp, then load a preset to keep editing.';
export const TUNER_OPEN = 'The tuner is open. Close it first, then set the tempo.';
const TUNER_LOOK = 150; // ms between looks at an open tuner
const KEPT_EDITS = 'Your last changes are still shown, but the app can no longer be sure of them. Loading replaces changes that are not saved.';

const blank = () => ({
  connected: false, demo: false, presets: [], current: null, dirty: false, view: 'none', uncertain: false,
});

export class Panel {
  constructor(effects, pickups) {
    this.controls = new Controls(effects);
    this.controls.onOutsideChange = (kind, value) => this.outsideChange(kind, value);
    this.pickups = pickups;
    this.state = blank();
    this.jobs = 0; // more than one only while the tuner is closed on the way to something else
    this.tuner = new Tuner({ hold: (job) => this.hold(job), busy: () => this.busy });
    this.onChange = () => {};
    this.onNotice = () => {};
  }

  get busy() { return this.jobs > 0; }

  /** Keep other actions away during `job`. */
  async hold(job) {
    this.jobs += 1;
    this.onChange();
    try { return await job(); } finally {
      this.jobs -= 1;
      if (this.state.connected && !this.busy) this.checkSelection(this.controls.reportedSelection);
      this.onChange();
    }
  }

  attach(link, { demo, pickups }) {
    this.pickups = pickups;
    this.controls.attach(link);
    this.tuner.attach(link, demo);
    this.state = { ...blank(), connected: true, demo };
    this.onChange();
  }

  /** Returns true when live changes that were not saved can no longer be saved from here. */
  detach() {
    const lost = this.state.connected && this.state.dirty;
    this.controls.detach();
    this.tuner.detach();
    this.state = { ...blank(), demo: this.state.demo };
    this.onChange();
    return lost;
  }

  snapshot() {
    const { state, controls } = this;
    const editable = !!controls.preview && controls.preview.preset_id === state.current?.preset_id;
    return structuredClone({
      ...state, editable, busy: this.busy, pickups: this.pickups.positions,
      current: editable ? controls.preview : state.current,
    });
  }

  outsideChange(kind, presetId) {
    if (kind === 'effect') {
      this.state.dirty = true;
      if (!this.busy) this.onChange();
    } else if (!this.busy) this.checkSelection(presetId);
  }

  checkSelection(reported) {
    if (!this.state.current || reported === null || reported === this.state.current.preset_id) return;
    this.controls.preview = null;
    Object.assign(this.state, { current: null, dirty: false, view: 'moved' });
    this.onChange();
    this.onNotice('The preset was changed on the amp. Load a preset here to edit it.');
  }

  setPickup(presetId, position) {
    if (!this.state.presets.some((p) => p.preset_id === presetId)) throw new Error('Read the amp first');
    this.pickups.set(presetId, position);
    this.onChange();
  }

  /** Run one named action. Rejects with an Error whose message can be shown. */
  async act(name, ...args) {
    if (!Object.hasOwn(ACTIONS, name)) throw new Error('Unknown action');
    if (this.busy) throw new Error('Wait for the amp to finish');
    if (!this.state.connected) throw new Error('Connect to your amp first');
    return this.hold(() => this.perform(name, args));
  }

  async perform(name, args) {
    try {
      // The amp is muted while the app holds its tuner. Nothing else happens before that has ended.
      if (this.tuner.holding && !await this.tuner.close()) throw new Error(this.tuner.problem.message);
      return await ACTIONS[name].call(this, ...args);
    } catch (error) {
      if (!(error instanceof Uncertain)) throw error;
      this.controls.preview = null;
      this.state.uncertain = true;
      if (this.state.current) this.state.view = 'stale';
      const wrapped = new Error((error.prefix ?? '') + UNCERTAIN);
      wrapped.uncertain = true;
      wrapped.partial = error.partial;
      wrapped.detail = error.message;
      throw wrapped;
    }
  }

  /**
   * Let the metronome follow a setlist. Not an action: it runs beside them, so
   * `busy` stays off and the next song is never refused. Returns 'set', 'loop',
   * 'failed' or 'cancelled', and never throws.
   */
  async followTempo(bpm, { cancelled = () => false } = {}) {
    const { link } = this.controls;
    const over = () => cancelled() || !this.state.connected || this.controls.link !== link || link.closed;
    const tuning = () => this.tuner.phase !== 'closed';
    try {
      // Nothing may end the tuning or hold up the unmuting, so an open tuner makes the tempo wait.
      while (!over()) {
        if (tuning()) { await new Promise((done) => { setTimeout(done, TUNER_LOOK); }); continue; }
        const result = await this.controls.followTempo(bpm, { cancelled: () => over() || tuning() });
        if (result !== 'cancelled') return result;
      }
      return 'cancelled';
    } catch { return 'failed'; }
  }

  keepLive() { if (this.controls.preview) this.state.current = structuredClone(this.controls.preview); }
}

const ACTIONS = {
  async refresh() {
    const { current, inventory } = await this.controls.refresh();
    const old = this.state.current;
    const same = old?.preset_id === current.preset_id;
    const live = this.controls.preview;
    if (live && live.preset_id !== current.preset_id) this.controls.preview = null;
    const keepEdits = this.state.dirty && same;
    Object.assign(this.state, {
      presets: inventory, uncertain: false, dirty: keepEdits, current: keepEdits ? old : current,
      view: this.controls.preview ? 'live' : keepEdits ? 'stale' : 'saved',
    });
    await this.tuner.recover();
    return { message: this.controls.preview ? 'Amp read. Ready to edit.' : keepEdits ? KEPT_EDITS : '' };
  },
  async load(presetId, name) {
    const { preset, inventory } = await this.controls.selectPreset(presetId, name).catch((error) => {
      if (error.inventory) this.state.presets = error.inventory;
      throw error;
    });
    Object.assign(this.state, { presets: inventory, current: preset, dirty: false, view: 'live', uncertain: false });
    return { message: `${preset.name.trim() || 'Preset'} loaded` };
  },
  async save(presetId) {
    const { preset, inventory } = await this.controls.savePreset(presetId);
    Object.assign(this.state, { presets: inventory, current: preset, dirty: false });
    return { message: 'Saved on the amp' };
  },
  /** `pickup` is the new preset's own choice; without it the source's is copied. */
  async saveAs(presetId, name, genre, { pickup, onCreated = () => {} } = {}) {
    const { new_preset_id, inventory } = await this.controls.saveAs(presetId, name, genre);
    this.state.presets = inventory;
    onCreated(new_preset_id);
    let note = '';
    try { if (pickup) this.pickups.set(new_preset_id, pickup); else this.pickups.copy(presetId, new_preset_id); } catch { note = ' Its pickup choice could not be stored.'; }
    // The new preset exists now. If loading it fails, never create it again.
    try {
      await ACTIONS.load.call(this, new_preset_id);
    } catch (error) {
      if (error instanceof Uncertain) { error.prefix = 'The new preset was saved, so do not save it again. Loading it was not confirmed. '; throw error; }
      throw new Error(`The new preset was saved, but not loaded: ${error.message} Do not save it again; pick it from the list.`);
    }
    return { message: `New preset saved and loaded.${note}` };
  },
  async rename(presetId, name) {
    if (presetId < FIRST_USER_ID) throw new Error('Factory presets cannot be renamed');
    const { inventory } = await this.controls.renamePreset(presetId, name);
    this.state.presets = inventory;
    if (this.state.current?.preset_id === presetId) this.state.current.name = name;
    return { message: 'Preset renamed' };
  },
  async setParameter(presetId, slotId, parameterId, value) { return edited.call(this, await this.controls.setParameter(presetId, slotId, parameterId, value)); },
  async setModel(presetId, slotId, modelId) { return edited.call(this, await this.controls.setModel(presetId, slotId, modelId)); },
  async setActive(presetId, slotId, active) { return edited.call(this, await this.controls.setActive(presetId, slotId, active)); },
  /**
   * Put a tone (see tones.js) on the amp as unsaved changes. With `partial` only
   * the listed blocks change. When it stops early, error.partial says that the
   * sound on the amp is now a mixture.
   */
  async applyTone(presetId, blocks, { partial = false, onStep = () => {}, cancelled } = {}) {
    const targets = resolve(this.controls.effects, blocks, { partial });
    let sent = 0;
    try {
      return await this.controls.apply(presetId, targets, {
        cancelled,
        onStep: (progress) => { sent = progress.done; edited.call(this); onStep(progress); },
      });
    } catch (error) {
      const uncertain = error instanceof Uncertain;
      if (!sent && !uncertain) throw error;
      error.partial = true;
      const text = 'Only part of the tone may be on the amp. ';
      if (uncertain) error.prefix ??= text; else error.message = text + error.message;
      throw error;
    }
  },
  async readVolume() { return this.controls.readVolume(); },
  async setVolume(level) { return this.controls.setVolume(level); },
  async readTool(control) { return this.controls.readTool(control); },
  async setTool(control, value) {
    // Writing this alone is acknowledged but does nothing on the amp; its tuner
    // page has to be open. That is what openTuner does, and it also closes it.
    if (control === 'tuner_enabled') throw new Error('Open the tuner on the amp itself');
    return this.controls.setTool(control, value);
  },
  async matchTempo(tool, bpm, options) {
    // act() has closed the app's own tuner by now. This one was opened on the amp.
    if (this.tuner.phase !== 'closed') throw new Error(TUNER_OPEN);
    return this.controls.matchTempo(tool, bpm, options);
  },
  /** Resolves when the tuner runs or has been closed again. See `tuner.phase` and `tuner.problem`. */
  async openTuner() { await this.tuner.open(); },
  async looper(action, bars, mode) {
    if (!['start_recording', 'stop_recording', 'set_bars'].includes(action)) throw new Error('Unknown looper action');
    return this.controls.looper(action, bars, mode);
  },
};

function edited(result) {
  this.keepLive();
  Object.assign(this.state, { dirty: true, view: 'live' });
  return result;
}
