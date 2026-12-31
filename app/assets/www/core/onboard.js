// Drum, metronome, tuner and looper settings, plus the channel input report.
// Pages, recording, discard and firmware features are not available here.
import { fromHex, integer, le16, toHex, u16 } from './bytes.js';
import { CHANNEL } from './presets.js';

const DRUM_PATTERNS = {
  blues_1: 4, blues_2: 5, country: 6, funk: 7, metal: 8, pop: 9, punk: 10, rnb: 11, reggae: 12, rock_1: 13, rock_2: 14, jazz: 15,
};
const METRONOME_METERS = { '2/4': 0, '3/4': 1, '4/4': 2, '6/8': 3 };
const TUNER_MODES = { auto: 0, string_1: 1, string_2: 2, string_3: 3, string_4: 4, string_5: 5, string_6: 6 };
const TUNER_INSTRUMENTS = { guitar_3_plus_3: 0, guitar_6_in_line: 1, bass_4_string: 2, ukulele: 3 };
const TUNER_TUNINGS = {
  standard: 0, drop_d: 1, full_step_down: 2, half_step_up: 3, open_c: 4, open_d: 5, open_e: 6, open_f: 7, open_g: 8,
  open_a: 9, drop_c_sharp: 10, drop_c_sharp_alt_1: 11, drop_c: 13, drop_b: 14, drop_a: 15, dadgad: 16,
  half_step_down: 17, bass_standard: 18, bass_drop_d: 19, bass_drop_c: 20, bass_bead: 32, bass_full_step_down: 33,
  bass_half_step_down: 34, ukulele_standard: 25, ukulele_low_g: 26, ukulele_traditional: 35, ukulele_english: 36,
  ukulele_canadian: 28, ukulele_baritone: 37, ukulele_slide: 38, ukulele_slack_key: 39,
};
const LOOPER_PLAYBACK = { stop: 0, play: 1, pause: 2, resume: 3 };
const LOOPER_RECORDING = { stop: 0, start_first: 1, start_second: 2, start_third: 3, undo: 4, discard: 5, cancel: 6 };
export const INPUT_TYPES = { unknown: 0, mic: 1, guitar: 2, line_in: 3, aux_instrument: 4 };

export const READ_FEATURES = {
  drum_enabled: 0x3000, drum_bpm: 0x3001, drum_pattern: 0x3002,
  metronome_enabled: 0x3040, metronome_bpm: 0x3041, metronome_meter: 0x3042,
  tuner_enabled: 0x3100, tuner_mode: 0x3101, tuner_instrument: 0x3102,
  tuner_reference_hz: 0x3103, tuner_tuning: 0x3104, tuner_chromatic: 0x3107,
  looper_recording_state: 0x3140, looper_recorded_length: 0x3143, looper_playback: 0x3145,
  looper_position_ms: 0x3146, looper_bars: 0x3147, looper_layer_count: 0x3148,
  looper_estimated_duration_ms: 0x314A, looper_time_left_ms: 0x314B,
};
const CONTROL_BY_FEATURE = new Map(Object.entries(READ_FEATURES).map(([name, feature]) => [feature, name]));
const BOOLS = new Set(['drum_enabled', 'metronome_enabled', 'tuner_enabled', 'tuner_chromatic']);
const BPMS = new Set(['drum_bpm', 'metronome_bpm']);
const ENUMS = {
  drum_pattern: DRUM_PATTERNS, metronome_meter: METRONOME_METERS, tuner_mode: TUNER_MODES,
  tuner_instrument: TUNER_INSTRUMENTS, tuner_tuning: TUNER_TUNINGS, looper_playback: LOOPER_PLAYBACK,
};

/** What each setting accepts, for the screen. Null means read-only. */
export function settingSchema(control) {
  if (BOOLS.has(control)) return { type: 'boolean' };
  if (BPMS.has(control)) return { type: 'integer', min: 30, max: 240, step: 1, unit: 'BPM' };
  if (ENUMS[control]) return { type: 'choice', choices: Object.keys(ENUMS[control]) };
  if (control === 'tuner_reference_hz') return { type: 'number', min: 420, max: 460, step: 0.1, unit: 'Hz' };
  return null;
}

const request = (action, command, feature, responseFeature, settingWrite, value = []) => ({
  action, command, feature, value_hex: toHex(value), setting_write: settingWrite, response_feature: responseFeature,
});

export function buildRead(control, inputType) {
  if (Object.hasOwn(READ_FEATURES, control)) return request(`read_${control}`, 1, READ_FEATURES[control], READ_FEATURES[control], false);
  if (control === 'channel_input') return request('read_channel_input', 2, 0x3400, 0x3401, false, [CHANNEL]);
  if (control === 'channel_volume') {
    if (!Object.hasOwn(INPUT_TYPES, inputType ?? '')) throw new Error('unknown input type');
    return request('read_channel_volume', 2, 0x3405, 0x3406, false, [CHANNEL, INPUT_TYPES[inputType]]);
  }
  throw new Error('unknown reading');
}

export function buildSet(control, value) {
  let encoded;
  if (BOOLS.has(control)) {
    if (typeof value !== 'boolean') throw new Error('Choose on or off');
    encoded = [Number(value)];
  } else if (BPMS.has(control)) {
    encoded = [integer(value, 30, 240, 'Tempo')];
  } else if (Object.hasOwn(ENUMS, control)) {
    if (typeof value !== 'string' || !Object.hasOwn(ENUMS[control], value)) throw new Error('Choose one of the listed values');
    encoded = [ENUMS[control][value]];
  } else if (control === 'tuner_reference_hz') {
    // Work from the decimal text so 440.1 is exact and 440.05 is refused.
    const match = typeof value === 'number' ? /^(\d{3})(?:\.(\d))?$/.exec(String(value)) : null;
    const tenths = match ? Number(match[1]) * 10 + Number(match[2] ?? 0) : 0;
    if (tenths < 4200 || tenths > 4600) throw new Error('Reference pitch must be 420 to 460 Hz, in steps of 0.1');
    encoded = le16(tenths);
  } else throw new Error('That setting is not available');
  return request(`set_${control}`, 2, READ_FEATURES[control], READ_FEATURES[control], true, encoded);
}

const nameOf = (choices, number) => Object.keys(choices).find((k) => choices[k] === number) ?? null;

function exact(value, length) {
  if (value.length !== length) throw new Error(`reply needs exactly ${length} value bytes`);
}
function bool(n) {
  if (n > 1) throw new Error('invalid on/off byte');
  return n === 1;
}

/** Decode one complete value. Unknown choices stay visible with name null. */
export function decodeResponse(feature, value) {
  const control = CONTROL_BY_FEATURE.get(feature);
  if (BOOLS.has(control)) { exact(value, 1); return { control, value: bool(value[0]) }; }
  if (BPMS.has(control)) { exact(value, 1); return { control, value: value[0], unit: 'bpm' }; }
  if (ENUMS[control] || feature === 0x3140) {
    exact(value, 1);
    return { control, value: value[0], name: nameOf(ENUMS[control] ?? LOOPER_RECORDING, value[0]) };
  }
  switch (feature) {
    case 0x3103: exact(value, 2); return { control, value: u16(value, 0) / 10, unit: 'Hz' };
    case 0x3147: case 0x3148: exact(value, 1); return { control, value: value[0] };
    case 0x3143: case 0x3146: exact(value, 2); return { control, value: u16(value, 0), unit: 'ms' };
    case 0x314A: case 0x314B: exact(value, 4); return { control, value: u16(value, 0) + u16(value, 2) * 65536, unit: 'ms' };
    case 0x3401:
      exact(value, 3);
      return { channel: value[0], plugged: bool(value[1]), input_type: value[2], input_type_name: nameOf(INPUT_TYPES, value[2]) };
    case 0x3406:
      exact(value, 3);
      return { channel: value[0], input_type: value[1], input_type_name: nameOf(INPUT_TYPES, value[1]), value: value[2] };
    default: throw new Error('unsupported reply');
  }
}

/** A setting needs the exact value back; a channel read needs its own channel. */
export function responseMatches(req, valueHex) {
  try {
    const value = fromHex(valueHex);
    decodeResponse(req.response_feature, value);
    if (req.setting_write) return valueHex.toUpperCase() === req.value_hex;
    return req.command === 1 || valueHex.toUpperCase().startsWith(req.value_hex);
  } catch { return false; }
}
