// A simulated BandBox Solo that speaks real packets. Used by the demo and tests,
// so both run the same protocol code as the real amp. It is not a sound engine
// and its preset names, values and timing are made up.
import { concat, floatBytes, fromHex, le16, toHex, u16, utf8Decode, utf8Encode } from './bytes.js';
import { modelIdOf } from './effects.js';
import { READ_FEATURES } from './onboard.js';
import { measurementBytes, pluck } from './tuner_sim.js';

const FRAGMENT = 240;
const FACTORY = ['Glass Clean', 'Sunday Clean', 'Warm Jazz', 'Soft Chorus', 'Tweed Edge', 'Blues Club', 'Slow Blues', 'Country Snap',
  'Surf Spring', 'Funk Quack', 'Indie Jangle', 'Pop Rhythm', 'Classic Crunch', 'Stadium Lead', 'Seventies Fuzz', 'Garage Drive',
  'British Stack', 'Hot Lead', 'Tight Metal', 'Drop Tune', 'Wide Ambient', 'Tape Echo', 'Slow Phase', 'Tremolo Amp',
  'Acoustic Room', 'Bass Clean', 'Bass Grit'];
const USER = ['Bedroom Clean', 'Neck Blues', 'Bridge Crunch', 'Twin ', 'Twin ', 'Night Practice', 'Lead with Delay'];

export class SimulatedAmp {
  constructor(effects, { latency = 60, heartbeat = 4000, plugged = true } = {}) {
    this.effects = effects;
    this.latency = latency;
    this.maxWrite = 509;
    this.received = []; // every packet, as hex, in order
    this.deliver = () => {};
    this.intercept = (request, frames) => frames; // tests can change, drop or add replies
    this.selected = 52;
    this.plugged = plugged;
    this.volume = 12;
    this.afterModelChange = 1; // on/off state of a block after a model change: 1 is off
    this.presets = [...FACTORY, ...USER].map((name, i) => ({
      preset_id: i < FACTORY.length ? i + 1 : 51 + i - FACTORY.length, genre: i % 5, name, slots: this.makeSlots(i),
    }));
    this.tools = new Map(Object.values(READ_FEATURES).map((f) => [f, [0]]));
    const set = (name, value) => this.tools.set(READ_FEATURES[name], value);
    set('drum_bpm', [100]); set('drum_pattern', [13]); set('metronome_bpm', [90]); set('metronome_meter', [2]);
    set('tuner_reference_hz', le16(4400)); set('looper_recorded_length', [0, 0]); set('looper_position_ms', [0, 0]);
    set('looper_bars', [4]); set('looper_estimated_duration_ms', [0x80, 0x25, 0, 0]); set('looper_time_left_ms', [0x60, 0xEA, 0, 0]);
    this.live = structuredClone(this.find(this.selected).slots);
    this.tunerPage = 0;
    this.sound = pluck; // what the tuner hears: (ms, reference) => measurement
    this.measureEvery = 100;
    if (heartbeat) this.beat = setInterval(() => this.heartbeat(), heartbeat);
  }

  // ---- Tuner page (1). 0 nobody, 1 opened on the amp, 2 used by the app. ----

  tell(feature, bytes) { this.push(concat([le16(feature), le16(bytes.length), bytes])); }

  /** Like the real amp, leave the tuner when the app does not answer. */
  heartbeat() {
    if (this.tunerPage === 2 && this.unanswered) this.setTunerPage(0);
    this.unanswered = true;
    this.push([0x02, 0x00, 0, 0]);
  }

  setTunerPage(user) {
    this.tunerPage = user;
    if (user !== 2) this.runTuner(user);
    this.tell(0x3804, [1, user]);
  }

  runTuner(on) {
    this.tools.set(READ_FEATURES.tuner_enabled, [Number(!!on)]);
    clearInterval(this.measuring);
    if (!on) return;
    const from = performance.now();
    this.measuring = setInterval(() => this.tell(0x3106, measurementBytes(this.sound(performance.now() - from, u16(this.tools.get(READ_FEATURES.tuner_reference_hz), 0) / 10))), this.measureEvery);
    this.measuring.unref?.();
  }

  stop() { clearInterval(this.beat); clearInterval(this.measuring); this.deliver = () => {}; }

  find(id) { return this.presets.find((p) => p.preset_id === id); }

  makeSlots(seed) {
    return this.effects.catalog.slots.map(({ slot_id }) => {
      const models = this.effects.catalog.models.filter((m) => m.slot_id === slot_id);
      const slot = this.freshSlot(models[(seed * 7 + slot_id) % models.length], seed * 13);
      slot.bypass_raw = slot_id === 3 || slot_id === 4 || (seed + slot_id) % 3 === 0 ? 0 : 1;
      return slot;
    });
  }

  freshSlot(model, seed = 0) {
    const parameters = model.parameters.map((p, i) => {
      const span = Math.min(p.ui_max, p.ui_min + 100) - p.ui_min;
      const ui = p.ui_min + (seed ? (seed + i * 17) % (span + 1) : Math.floor(span / 2));
      const raw = floatBytes(ui * p.wire_multiplier);
      return { parameter_id: p.parameter_id, value_hex: toHex(raw) };
    });
    return { slot_id: model.slot_id, algorithm_id: model.algorithm_id, config_id: model.config_id, bypass_raw: 0, parameters };
  }

  // ---- Wire format ----

  frames(command, payload) {
    const count = Math.max(1, Math.ceil(payload.length / FRAGMENT));
    return Array.from({ length: count }, (_, i) => {
      const part = payload.slice(i * FRAGMENT, (i + 1) * FRAGMENT);
      return toHex(concat([[0x00, 0xDD, ...le16(command), count, i, ...le16(part.length)], part]));
    });
  }

  value(feature, bytes) { return concat([[0, 0, ...le16(feature), ...le16(bytes.length)], bytes]); }
  push(tlv) { this.frames(3, concat([[0, 0], tlv])).forEach((hex) => this.deliver(hex)); }

  slotBytes(slot) {
    return concat([[slot.slot_id, slot.algorithm_id, slot.config_id, slot.bypass_raw, slot.parameters.length],
      ...slot.parameters.map((p) => concat([[p.parameter_id], fromHex(p.value_hex)]))]);
  }

  detail(preset) {
    const name = utf8Encode(preset.name);
    return concat([[preset.preset_id, preset.genre, name.length], name, [preset.slots.length], ...preset.slots.map((s) => this.slotBytes(s))]);
  }

  // ---- Transport interface ----

  async send(hex) {
    this.received.push(hex);
    const raw = fromHex(hex);
    const command = u16(raw, 2);
    if (command === 4) { this.unanswered = false; return; }
    const feature = u16(raw, 8);
    const value = command === 1 ? null : raw.subarray(12);
    let frames;
    if (command === 1) {
      const bytes = feature === 0x3440
        ? concat(this.presets.map((p) => { const n = utf8Encode(p.name); return concat([[p.preset_id, p.genre, n.length], n]); }))
        : this.tools.get(feature);
      // The amp answers these four at once.
      const tuner = feature === READ_FEATURES.tuner_instrument && this.tunerPage ? ['tuner_mode', 'tuner_tuning', 'tuner_reference_hz'].map((n) => READ_FEATURES[n]) : [];
      const rest = tuner.map((f) => this.value(f, this.tools.get(f)).slice(2));
      frames = bytes ? this.frames(1, concat([this.value(feature, bytes), ...rest])) : this.frames(1, [1, 0]);
    } else {
      const reply = this.apply(feature, value);
      // The Solo really does send unrelated frames like the last one.
      frames = reply === null ? this.frames(2, [1, 0])
        : [...this.frames(2, [0, 0]), ...reply.flatMap(([f, bytes]) => this.frames(3, this.value(f, bytes))), '00DD0300010008000000010002000000'];
    }
    frames = this.intercept({ command, feature, value: value && toHex(value) }, frames);
    setTimeout(() => frames.forEach((frame) => this.deliver(frame)), this.latency);
  }

  apply(feature, v) {
    switch (feature) {
      case 0x3441: return [[0x3442, [1, this.selected]]];
      case 0x3443: return this.find(v[0]) ? [[0x3444, this.detail(this.find(v[0]))]] : null;
      case 0x3400: return [[0x3401, [1, Number(this.plugged), this.plugged ? 2 : 0]]];
      case 0x3405: return [[0x3406, [1, v[1], this.volume]]];
      case 0x3406: this.volume = v[2]; return [[0x3406, v]];
      case 0x3442:
        if (!this.find(v[1])) return null;
        this.selected = v[1];
        this.live = structuredClone(this.find(v[1]).slots);
        return [[0x3442, v]];
      case 0x3445: return this.effect(v);
      case 0x3446: return this.operation(v);
      case 0x3803: return [[0x3804, [v[0], v[0] === 1 ? this.tunerPage : 0]]];
      case 0x3804:
        this.tunerPage = v[1];
        this.unanswered = false;
        if (!v[1]) this.runTuner(false);
        return [[0x3804, v]];
      case 0x3100: // without its page, the tuner acknowledges and stays off
        if (v[0] && !this.tunerPage) return [];
        this.runTuner(v[0]);
        return [[0x3100, v]];
      default: return this.tool(feature, v);
    }
  }

  effect(v) {
    if (v[1] !== this.selected) return null;
    const index = this.live.findIndex((s) => s.slot_id === v[3]);
    const report = (change) => [[0x3445, concat([[1, this.selected, change], this.slotBytes(this.live[index])])]];
    if (v[2] === 4) {
      const parameter = this.live[index].parameters.find((p) => p.parameter_id === v[8]);
      if (!parameter) return null;
      parameter.value_hex = toHex(v.subarray(9, 13));
      return [[0x3445, v]];
    }
    if (v[2] === 1) { this.live[index].bypass_raw = v[6]; return report(1); }
    // Seen on the real amp: a new model starts with its own values and may be off.
    const model = this.effects.models.get(modelIdOf({ algorithm_id: v[4], config_id: v[5] }));
    this.live[index] = { ...this.freshSlot(model), bypass_raw: this.afterModelChange };
    return report(0);
  }

  operation(v) {
    const [, operation, source, , genre] = v;
    const preset = this.find(source);
    if (!preset || source !== this.selected) return null;
    const reply = v.slice();
    if (operation === 9) {
      const id = Math.max(50, ...this.presets.map((p) => p.preset_id)) + 1;
      this.presets.push({ preset_id: id, genre, name: utf8Decode(v.subarray(6)), slots: structuredClone(this.live) });
      reply[2] = 255; // The amp leaves the source out of this report.
      reply[3] = id;
    } else if (operation === 3) preset.name = utf8Decode(v.subarray(6));
    else preset.slots = structuredClone(this.live);
    return [[0x3446, reply]];
  }

  tool(feature, v) {
    if (!this.tools.has(feature)) return null;
    this.tools.set(feature, [...v]);
    if (feature === READ_FEATURES.looper_recording_state && v[0] === 0) {
      this.tools.set(READ_FEATURES.looper_recorded_length, le16(4200));
      this.tools.set(READ_FEATURES.looper_layer_count, [1]);
      this.tools.set(READ_FEATURES.looper_playback, [1]);
    }
    return [[feature, v]];
  }
}
