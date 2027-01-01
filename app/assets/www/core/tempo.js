// Song tempos: what is known about a song, the player's own corrections, tapping
// a tempo, and turning a tempo into one that the amp accepts. No screen code.
import { cleanKey } from './keys.js';

export const AMP_RANGE = { min: 30, max: 240 }; // whole BPM, see settingSchema in onboard.js
export const SPEEDS = [70, 80, 90, 100];
const SONG_RANGE = { min: 20, max: 400 }; // a song may be outside the amp's range
const LIMIT = 1500; // corrected songs on this phone

/** A song tempo with at most one decimal, or null. Used for everything that comes from outside. */
export function cleanBpm(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const bpm = Math.round(value * 10) / 10;
  return bpm >= SONG_RANGE.min && bpm <= SONG_RANGE.max ? bpm : null;
}
/** What someone typed, also with a comma. */
export const typedBpm = (text) => (/^\s*\d{2,3}(?:[.,]\d)?\s*$/.test(text) ? cleanBpm(Number(text.trim().replace(',', '.'))) : null);

/** The whole BPM to send for a song at a practice speed. `problem` says why the amp cannot do it. */
export function forAmp(bpm, percent = 100) {
  const wanted = Math.round((bpm * percent) / 100);
  const { min, max } = AMP_RANGE;
  if (wanted >= min && wanted <= max) return { bpm: wanted, problem: '' };
  const where = `The amp can play ${min} to ${max} BPM, and this is ${wanted}.`;
  return { bpm: wanted, problem: wanted > max ? `${where} Use half the tempo or a lower speed.` : `${where} Use double the tempo or a higher speed.` };
}

// ---- Tapping ----

const PAUSE = 2600; // ms without a tap after which the next one starts again
const KEEP = 16; // taps
const median = (list) => { const s = [...list].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2; };

/** Tap tempo. Uneven taps, double touches and a missed beat do not spoil the result. */
export class TapTempo {
  constructor() { this.taps = []; }

  reset() { this.taps = []; }

  /** `at` in ms. Returns { count, bpm }; bpm is null until there are four taps. */
  add(at) {
    const last = this.taps.at(-1);
    if (last !== undefined && (at - last > PAUSE || at < last)) this.taps = [];
    else if (last !== undefined && at - last < 120) return this.result(); // the same touch, counted twice
    this.taps.push(at);
    // Three even beats at a clearly different speed: the player has started on another tempo.
    const gaps = this.gaps();
    if (gaps.length > 5) {
      const fresh = gaps.slice(-3);
      const now = median(fresh);
      const before = median(gaps.slice(0, -3));
      const double = Math.abs(now / before - 2) < 0.15;
      if (!double && fresh.every((g) => Math.abs(g / now - 1) < 0.1) && Math.abs(now / before - 1) > 0.2) this.taps = this.taps.slice(-4);
    }
    this.taps = this.taps.slice(-KEEP);
    return this.result();
  }

  gaps() { return this.taps.slice(1).map((t, i) => t - this.taps[i]); }

  result() {
    const count = this.taps.length;
    if (count < 4) return { count, bpm: null };
    const gaps = this.gaps();
    const middle = median(gaps);
    let time = 0;
    let beats = 0;
    for (const gap of gaps) {
      const n = Math.abs(gap / middle - 2) < 0.3 ? 2 : 1; // one beat was missed
      if (Math.abs(gap / n / middle - 1) > 0.2) continue;
      time += gap;
      beats += n;
    }
    return { count, bpm: beats >= 2 ? cleanBpm(Math.round((60000 * beats) / time)) : null };
  }
}

// ---- What is known about a song ----

export const TEMPO_LABELS = { estimated: 'Estimated from recordings', checked: 'Checked', yours: 'Your tempo', shared: 'From a shared tone', setlist: 'Set in this setlist' };
export const KEY_LABELS = { ...TEMPO_LABELS, yours: 'Your key' };
const KINDS = { e: 'estimated', c: 'checked' };

const isSongKey = (key) => typeof key === 'string' && key.length > 0 && key.length < 400;

/**
 * The bundled facts (tones/facts.json) with the player's corrections on top.
 * `store` has load() -> text or null, and save(text), which throws on failure.
 */
export class SongFacts {
  constructor(bundled = {}, store = { load: () => null, save: () => {} }) {
    this.bundled = new Map(Object.entries(bundled?.songs ?? {}));
    this.store = store;
    this.own = new Map();
    let data = null;
    try { data = JSON.parse(store.load() ?? 'null'); } catch { /* Damaged text counts as empty. */ }
    // Never overwrite what a newer version of the app has stored.
    this.locked = Number.isInteger(data?.version) && data.version > 1;
    if (data?.version !== 1 || !data.songs || typeof data.songs !== 'object') return;
    for (const [key, entry] of Object.entries(data.songs).slice(0, LIMIT)) {
      const own = { bpm: cleanBpm(entry?.bpm), key: cleanKey(entry?.key) };
      if (isSongKey(key) && (own.bpm || own.key)) this.own.set(key, own);
    }
  }

  /** { bpm, label } or null. `shared` is what an imported tone of this song says. */
  tempo(song, shared) { return this.find(song, 'bpm', 0, cleanBpm, shared); }
  /** { key, label } or null. */
  key(song, shared) { return this.find(song, 'key', 2, cleanKey, shared); }
  /** Semitones that the guitar is tuned down on the recording, where a source clearly says so. */
  tunedDown(song) { const n = this.bundled.get(song)?.[4]; return Number.isInteger(n) && n > 0 && n < 6 ? n : 0; }

  find(song, name, at, clean, shared) {
    const own = this.own.get(song)?.[name];
    if (own) return { [name]: own, label: 'yours' };
    const entry = this.bundled.get(song);
    const value = clean(entry?.[at]);
    const found = value && { [name]: value, label: KINDS[entry[at + 1]] ?? 'estimated' };
    const theirs = clean(shared);
    return theirs && found?.label !== 'checked' ? { [name]: theirs, label: 'shared' } : found || null;
  }

  isOwn(song, name) { return !!this.own.get(song)?.[name]; }
  setTempo(song, bpm) { this.change(song, { bpm: cleanBpm(bpm) }); }
  setKey(song, key) { this.change(song, { key: cleanKey(key) }); }

  /** Store first, and only then use it. Null takes a correction back. */
  change(song, values) {
    if (this.locked) throw new Error('Your tempos were stored by a newer version of the app. Update the app to change them.');
    if (!isSongKey(song)) throw new Error('This song cannot be stored');
    const next = new Map(this.own);
    const own = { bpm: null, key: null, ...next.get(song), ...values };
    next.delete(song);
    if (own.bpm || own.key) {
      if (next.size >= LIMIT) throw new Error(`The phone can remember ${LIMIT} corrected songs.`);
      next.set(song, own);
    }
    this.store.save(JSON.stringify({ version: 1, songs: Object.fromEntries([...next].map(([k, v]) => [k, { ...(v.bpm && { bpm: v.bpm }), ...(v.key && { key: v.key }) }])) }));
    this.own = next;
  }
}

// ---- Which song Practice is about ----

/**
 * In this order: a song that the player picked here, the one being tried, the
 * one that the current preset was kept from, the setlist song on the amp.
 * Returns { song, entry } or null. `song` is a library key. `entry` is the
 * setlist song, which may have a tempo of its own.
 */
export function songInUse({ picked, tried, kept, entry, entrySong }) {
  if (picked) return { song: picked, entry: null };
  if (tried) return { song: tried, entry: null };
  const song = kept ?? entrySong ?? null;
  return song || entry ? { song, entry: entry ?? null } : null;
}
