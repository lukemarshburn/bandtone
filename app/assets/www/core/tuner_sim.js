// What a guitar sounds like to the simulated amp's tuner: each string is plucked
// three times and comes closer to its note, with the sharp attack, the drift, the
// noise and the wrong octave now and then that a real one has. Always the same,
// so tests can rely on it.
import { concat, floatBytes } from './bytes.js';
import { hzOf, TUNINGS } from './pitch.js';

const PLUCK = 3600; // ms from one pluck to the next
const SOUND = [300, 3100]; // ms in which the string is heard
const OFF = [-21, 9, 1]; // cents, pluck by pluck
const noise = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
export const SILENCE = { frequency: 0, string: 0, result: 0, signal: 0 };

/** The measurement `t` ms after the tuner was turned on. */
export function pluck(t, reference) {
  const count = Math.floor(t / PLUCK);
  const at = t - count * PLUCK;
  if (at < SOUND[0] || at > SOUND[1]) return SILENCE;
  const string = Math.floor(count / OFF.length) % 6;
  const ringing = at - SOUND[0];
  const fading = at > SOUND[1] - 400;
  const cents = OFF[count % OFF.length] + 9 * Math.exp(-ringing / 200) - ringing / 2000 + noise(Math.round(t)) * (fading ? 5 : 1.2);
  const octave = ringing > 1500 && ringing < 1700 && count % 2 === 0 ? 2 : 1;
  return { frequency: hzOf(TUNINGS.standard.strings[string] + cents / 100, reference) * octave, string: 6 - string, result: cents, signal: 1 };
}

/** The ten bytes that the amp streams. */
export const measurementBytes = ({ frequency, string, result, signal }) => concat([floatBytes(frequency), [string], floatBytes(result), [signal]]);
