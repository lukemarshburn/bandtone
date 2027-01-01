// From measured frequencies to a steady note on the screen. No DOM and no
// Bluetooth: give PitchReader one measurement at a time.

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const REFERENCE = { min: 420, max: 460, usual: 440 };

const LOWEST = 25; // Hz, just under the low A of a five-string bass
const HIGHEST = 1500; // above the highest fret of a guitar
const IN_TUNE = 3; // cents
const OUT_OF_TUNE = 5; // an in-tune note has to drift this far before it counts as off
const HOLD = 1200; // ms that the last note stays after the signal is gone
const AGREE = 0.5; // semitones between measurements of the same note
const LEAP = 0.8; // semitones; more than this is another note, or a wrong measurement
const WINDOW = 5; // measurements in the median, about half a second
const SMOOTH = 0.45;
const SETTLED = 3; // measurements in tune before the phone ticks

/** MIDI note number, with decimals. A4 is 69. */
export const midiOf = (hz, reference = REFERENCE.usual) => 69 + 12 * Math.log2(hz / reference);
export const hzOf = (midi, reference = REFERENCE.usual) => reference * 2 ** ((midi - 69) / 12);

export function noteName(midi, flats = false) {
  const [letter, accidental = ''] = (flats ? FLATS : SHARPS)[((midi % 12) + 12) % 12];
  return { letter, accidental, octave: Math.floor(midi / 12) - 1 };
}

/** The nearest note of the twelve, and how far away the pitch is in cents. */
export function nearestNote(hz, reference) {
  const exact = midiOf(hz, reference);
  const midi = Math.round(exact);
  return { midi, cents: (exact - midi) * 100 };
}

/** Guitar tunings, lowest string first. */
export const TUNINGS = {
  standard: { name: 'Standard', strings: [40, 45, 50, 55, 59, 64] },
  half_step_down: { name: 'Half step down', strings: [39, 44, 49, 54, 58, 63], flats: true },
  drop_d: { name: 'Drop D', strings: [38, 45, 50, 55, 59, 64] },
};

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};
/** Octaves and other overtones, the usual mistakes of a pitch detector. */
const isOvertone = (leap) => [12, 19, 24, 28, 31, 36].some((n) => Math.abs(Math.abs(leap) - n) < 0.6);

export class PitchReader {
  constructor() {
    this.reference = REFERENCE.usual;
    this.tuning = null; // a key of TUNINGS, or null for all twelve notes
    this.clear();
  }

  clear() {
    this.pitch = null; // smoothed, in semitones from 440 Hz, whatever the reference is
    this.recent = [];
    this.leaps = [];
    this.acceptedAt = -Infinity;
    this.forgetNote();
  }

  forgetNote() {
    this.target = null; // MIDI number of the note that is shown
    this.inTune = false;
    this.steady = 0;
    this.cents = null; // as shown
  }

  setReference(hz) { this.reference = hz; this.forgetNote(); }
  setTuning(key) { this.tuning = key; this.forgetNote(); }

  /**
   * One measurement. Returns what to show, or null for nothing. `settled` is
   * true once, when the note has come to rest in tune.
   */
  push({ frequency, signal }, at) {
    const usable = signal && Number.isFinite(frequency) && frequency >= LOWEST && frequency <= HIGHEST;
    const accepted = usable && this.accept(12 * Math.log2(frequency / 440));
    if (accepted) this.acceptedAt = at;
    else if (this.pitch !== null && at - this.acceptedAt > HOLD) this.clear();
    if (!usable) this.leaps = [];
    return this.pitch === null ? null : this.view(accepted, !usable);
  }

  /** True when the measurement belongs to the note, or has become the new one. */
  accept(value) {
    const leap = this.pitch === null ? Infinity : value - this.pitch;
    if (Math.abs(leap) <= LEAP) {
      this.leaps = [];
      this.recent = [...this.recent, value].slice(-WINDOW);
      this.pitch += (median(this.recent) - this.pitch) * SMOOTH;
      return true;
    }
    // One odd value means nothing. An octave has to insist for longer.
    this.leaps = this.leaps.length && Math.abs(value - this.leaps.at(-1)) <= AGREE ? [...this.leaps, value] : [value];
    if (this.leaps.length < (isOvertone(leap) ? 4 : 2)) return false;
    this.recent = this.leaps;
    this.leaps = [];
    this.pitch = median(this.recent);
    this.forgetNote();
    return true;
  }

  /** The note to compare with. It changes a little late, so it cannot flicker between two. */
  choose(exact) {
    const near = (list) => list.reduce((best, n) => (Math.abs(n - exact) < Math.abs(best - exact) ? n : best));
    const nearest = this.tuning ? near(TUNINGS[this.tuning].strings) : Math.round(exact);
    if (this.target === null) return nearest;
    return Math.abs(this.target - exact) - Math.abs(nearest - exact) > 0.1 ? nearest : this.target;
  }

  view(accepted, held) {
    const hz = 440 * 2 ** (this.pitch / 12);
    const exact = midiOf(hz, this.reference);
    const target = this.choose(exact);
    if (target !== this.target) { this.forgetNote(); this.target = target; }
    const cents = (exact - target) * 100;
    this.inTune = Math.abs(cents) <= (this.inTune ? OUT_OF_TUNE : IN_TUNE);
    if (!this.inTune) this.steady = 0; else if (accepted) this.steady += 1;
    if (this.cents === null || Math.abs(cents - this.cents) >= 0.8) this.cents = Math.round(cents) || 0;
    return {
      ...noteName(target, !!TUNINGS[this.tuning]?.flats), midi: target, cents: this.cents, exactCents: cents, frequency: hz, held,
      state: this.inTune ? 'tune' : cents < 0 ? 'flat' : 'sharp', settled: accepted && this.steady === SETTLED,
      string: this.tuning ? TUNINGS[this.tuning].strings.indexOf(target) : null,
    };
  }
}
