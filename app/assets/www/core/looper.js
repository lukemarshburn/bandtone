// Guarded looper requests. There is no overdub, undo, clear or discard here:
// recording starts only on an empty, stopped looper.
import { integer, toHex } from './bytes.js';

const MAX_STATE_AGE_SECONDS = 30;
export const DRUM_BARS = [4, 8, 12, 16, 24, 32];
export const METRONOME_BARS = [1, 2, 4, 8, 12, 16, 24, 32];

function fresh(state) {
  if (!state || state.verified !== true) throw new Error('Read the looper first');
  if (!Number.isFinite(state.age_seconds) || state.age_seconds < 0 || state.age_seconds > MAX_STATE_AGE_SECONDS) {
    throw new Error('The looper reading is too old. Try again.');
  }
}
const known = (state, name, low, high) => integer(state[name], low, high, name.replaceAll('_', ' '));

function empty(state) {
  const values = [['looper_recording_state', 6], ['looper_recorded_length', 65535], ['looper_layer_count', 255]]
    .map(([name, high]) => known(state, name, 0, high));
  if (values.some((v) => v !== 0)) throw new Error('The looper already has a loop or is recording. Clear it on the amp first.');
}
function generators(state) {
  const values = [state.drum_enabled, state.metronome_enabled];
  if (values.some((v) => typeof v !== 'boolean')) throw new Error('Drum and metronome state is unknown');
  return values;
}
const request = (action, feature, value) => ({
  action, command: 2, feature, value_hex: toHex([value]), setting_write: true, response_feature: feature,
});

export function buildRecordingStart(state) {
  fresh(state);
  empty(state);
  if (known(state, 'looper_playback', 0, 3) !== 0) throw new Error('Stop loop playback before recording');
  if (generators(state).some(Boolean)) throw new Error('Turn off the drums and metronome before recording');
  return request('looper_record_start', 0x3140, 1);
}

// A new tempo does not fit a loop that was recorded at the old one.
export const TEMPO_CHECKS = ['looper_recording_state', 'looper_playback', 'looper_recorded_length', 'looper_layer_count'];
/**
 * Why the drum or metronome tempo should not change now, or null. `firm` means
 * that the loop is in use; otherwise the player may decide.
 */
export function tempoBlock(state) {
  fresh(state);
  const recording = known(state, 'looper_recording_state', 0, 6);
  if ([1, 2, 3].includes(recording)) return { firm: true, text: 'The looper is recording. Stop it first, then set the tempo.' };
  if ([1, 3].includes(known(state, 'looper_playback', 0, 3))) return { firm: true, text: 'A loop is playing, and a new tempo would no longer fit it. Stop the loop first.' };
  if (known(state, 'looper_recorded_length', 0, 65535) || known(state, 'looper_layer_count', 0, 255)) return { firm: false, text: 'There is a loop on the amp. It keeps its own tempo, so the new one may not fit it.' };
  return null;
}

export function buildRecordingStop(state) {
  fresh(state);
  if (![1, 2, 3].includes(known(state, 'looper_recording_state', 0, 6))) throw new Error('The looper is not recording');
  return request('looper_record_stop', 0x3140, 0);
}

export function buildBars(bars, state) {
  fresh(state);
  empty(state);
  known(state, 'looper_playback', 0, 3);
  if (!['drum', 'metronome'].includes(state.mode)) throw new Error('Choose drums or metronome');
  const [drum, metronome] = generators(state);
  const wantDrum = state.mode === 'drum';
  if (drum !== wantDrum || metronome === wantDrum) {
    throw new Error(wantDrum ? 'Turn on the drums, and turn off the metronome, first' : 'Turn on the metronome, and turn off the drums, first');
  }
  const allowed = wantDrum ? DRUM_BARS : METRONOME_BARS;
  integer(bars, 1, 32, 'Bars');
  const current = known(state, 'looper_bars', 1, 32);
  if (!allowed.includes(bars) || !allowed.includes(current)) throw new Error(`${bars} bars is not available with ${wantDrum ? 'drums' : 'the metronome'}`);
  const perBar = Math.floor(known(state, 'looper_estimated_duration_ms', 1, 0xFFFFFFFF) / current);
  if (perBar === 0 || perBar * bars > 60000) throw new Error('That is longer than the 60 second limit');
  if (bars === current) throw new Error(`The loop is already ${bars} bars`);
  return request('looper_bars', 0x3147, bars);
}
