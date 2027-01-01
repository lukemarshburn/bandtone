// Which recordings belong to a song, and what their measurements say about its
// tempo. No network here. docs/song-tempos.md explains the reasons.
import { KEYS, cleanKey, keyName } from '../app/assets/www/core/keys.js';
import { plain } from '../app/assets/www/core/library.js';

// ---- Names ----

const UNWANTED = /\b(live|remix|mix|mixed|acoustic|acoustically|unplugged|demo|demos|karaoke|cover|covers|tribute|instrumental|rehearsal|session|sessions|take|outtake|alternate|alternative|rough|edit|backing|style|made famous|originally|version|versión|orchestral|symphony|symphonic|medley|reprise|dub|a cappella|acappella|acapella|re recorded|rerecorded|re recording|rerecording|taylors|commentary|interview|excerpt|snippet|preview|intro|isolated|stem|stems|multitrack|guitar|drum|drums|bass|piano|vocal|vocals|early|bootleg|concert|tour|festival|bbc|peel|mtv|radio|sped|slowed|nightcore|8 bit|lullaby|jam|en vivo|en directo|ao vivo|vivo|canli|akustik|rock band|guitar hero)\b/;
const HARMLESS = /\b(remaster|remastered|remasterizado|album version|lp version|original version|single version|mono|stereo|explicit|clean|feat|featuring|ft|with|digital|deluxe|anniversary|bonus track|from|19\d\d|20\d\d|ost|theme)\b/;
const short = (text) => plain(text).replace(/\b(?:pts?|parts|pt)\b/g, 'part').replace(/^the /, '');

/** A title without notes in brackets. `unwanted` is true for live, remix, demo and other versions. */
export function readTitle(text) {
  let unwanted = false;
  const drop = (note, keep) => {
    const p = plain(note);
    if (UNWANTED.test(p) && !/^(?:album|lp|original|single|mono|stereo|remastered|explicit) version$/.test(p)) { unwanted = true; return ''; }
    return HARMLESS.test(p) ? '' : keep;
  };
  const full = String(text)
    .replace(/\s+[-–—/]\s+([^-–—/]*)$/u, (all, note) => drop(note, all))
    .replace(/\s*[([]([^)\]]*)[)\]]/gu, (all, note) => drop(note, all));
  return { full: short(full), bare: short(full.replace(/[([][^)\]]*[)\]]/gu, ' ')) || short(full), unwanted };
}
/** What to search for: the library's title without notes about the version. */
export const searchTitle = (song) => String(song).replace(/\s*[([](?:[^)\]]*\b(?:mono|stereo|feat|from|demo|live|boombox|radio|band|figure|metal|gmm)\b[^)\]]*)[)\]]/gi, '').trim() || song;

const artistName = (name) => plain(name.replace(/&|\+/g, ' and ')).replace(/^the /, '').replace(/ and (?:the|his|her) .*$| experience$/, '').replace(/\bchile\b/, 'chili');
function sameArtist(song, recording) {
  const wanted = new Set([song.artist, song.artist.split(/,| & | feat/)[0]].map(artistName));
  const credit = recording['artist-credit'] ?? [];
  const first = credit[0];
  if (!first) return false;
  const whole = credit.map((c) => `${c.name}${c.joinphrase ?? ''}`).join('');
  const names = [whole, first.name, first.artist?.name, ...(first.artist?.aliases ?? []).filter((a) => a.type !== 'Search hint' || /[a-z]/i.test(a.name)).map((a) => a.name)];
  return names.some((n) => n && wanted.has(artistName(n)));
}

// ---- Choosing recordings ----

const BAD_KIND = new Set(['Live', 'Remix', 'DJ-mix', 'Mixtape/Street', 'Demo', 'Interview', 'Audiobook', 'Spokenword', 'Audio drama', 'Field recording']);
const UNWANTED_ALBUM = /\b(live|unplugged|karaoke|tribute|remixes|in concert)\b/;
const close = (a, b) => Math.abs(a - b) <= Math.max(5000, b * 0.025);

/** Studio recordings of this song, best known first, all of about the same length (ms). */
function pick(song, recordings) {
  const title = readTitle(searchTitle(song.song));
  const fits = recordings.flatMap((r) => {
    const other = readTitle(r.title);
    if (r.video || !r.length || other.unwanted || UNWANTED.test(plain(r.disambiguation ?? '').replace(/\b(?:album|original|single) (?:version|mix)\b|\bradio\b(?= version)/g, ''))) return [];
    if (other.full !== title.full && other.bare !== title.bare) return [];
    if (!sameArtist(song, r)) return [];
    const groups = (r.releases ?? []).map((x) => ({ official: !x.status || x.status === 'Official', type: x['release-group']?.['primary-type'], kinds: x['release-group']?.['secondary-types'] ?? [] }));
    const good = groups.filter((g) => g.official && !g.kinds.some((k) => BAD_KIND.has(k)));
    if (!good.length) return [];
    const original = good.filter((g) => !g.kinds.length && ['Album', 'EP', 'Single'].includes(g.type)).length;
    return [{ id: r.id, length: r.length, year: Number((r['first-release-date'] ?? '').slice(0, 4)) || 9999, weight: good.length + 2 * original + (original ? 3 : 0) }];
  });
  if (!fits.length) return [];
  // The length that most releases share is the version that people know.
  const support = (l) => fits.filter((f) => close(f.length, l)).reduce((sum, f) => sum + f.weight, 0);
  const main = [...fits].sort((a, b) => support(b.length) - support(a.length) || b.weight - a.weight || (a.id < b.id ? -1 : 1))[0].length;
  return fits.filter((f) => close(f.length, main)).sort((a, b) => b.weight - a.weight || a.year - b.year || (a.id < b.id ? -1 : 1)).slice(0, 25);
}

// ---- Measurements ----

const median = (list) => { const s = [...list].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
const round = (n, digits = 1) => Number(n.toFixed(digits));

/** Tempo from the times of the beats. Groups of 8 beats hide the rounding of single ones. */
export function fromBeats(beats) {
  const spans = beats.slice(8).map((t, i) => t - beats[i]);
  if (spans.length < 24) return null;
  const middle = median(spans);
  return { bpm: 480 / middle, steady: spans.filter((s) => Math.abs(s / middle - 1) < 0.03).length / spans.length };
}

const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** AcousticBrainz key names as a number: 0 to 11 from C, and 12 more for minor. Null when it has none. */
const keyNumber = (note, scale) => { const at = NOTES.indexOf({ Db: 'C#', 'D#': 'Eb', Gb: 'F#', 'G#': 'Ab', 'A#': 'Bb' }[note] ?? note); return at < 0 || !scale ? null : at + (scale === 'minor' ? 12 : 0); };
/**
 * The 36 steps of the pitch profile, which begin at A, as 12 notes from C with
 * the sum 1000. One version of the analyser always took A for 434.19 Hz instead
 * of measuring it. Its profiles are read one step (33 cents) higher when the
 * notes stand out better there, as they do for music near concert pitch.
 */
const STUCK = -23; // cents, for 434.19 Hz
function pitchProfile(steps, tuning) {
  if (steps?.length !== 36) return null;
  const read = (shift) => {
    const notes = NOTES.map((_, n) => { const at = ((n + 3) % 12) * 3 + shift; return steps[at % 36] + 0.5 * (steps[(at + 35) % 36] + steps[(at + 1) % 36]); });
    const sum = notes.reduce((x, y) => x + y, 0);
    return sum > 0 ? { cents: tuning + Math.round((shift * 100) / 3), stuck: tuning === STUCK, notes: notes.map((v) => (1000 * v) / sum) } : null;
  };
  const plainly = read(0);
  if (!plainly || tuning !== STUCK) return plainly;
  const contrast = (p) => p.notes.reduce((x, v) => x + v * v, 0);
  const higher = read(1);
  return contrast(higher) > contrast(plainly) ? higher : plainly;
}

const isLive = (entry) => (entry.title && readTitle(entry.title).unwanted) || UNWANTED_ALBUM.test(plain(entry.album ?? ''));
/** The length (ms) of most of the audio files, for recordings that come without one. */
function usualLength(picked, measured) {
  const lengths = picked.flatMap(({ id }) => Object.values(measured[id] ?? {})).filter((e) => e.length && !isLive(e)).map((e) => e.length * 1000);
  return lengths.map((l) => [lengths.filter((x) => close(x, l)).length, l]).sort((a, b) => b[0] - a[0] || a[1] - b[1])[0]?.[1] ?? 0;
}

/** Is this name and credit from the list of recordings the song? It has no lengths and no kinds of release. */
function sameSong(song, name, credit, release) {
  const [title, other] = [readTitle(searchTitle(song.song)), readTitle(name)];
  return !other.unwanted && (other.full === title.full || other.bare === title.bare) && !UNWANTED_ALBUM.test(plain(release)) && sameArtist(song, { 'artist-credit': [{ name: credit }, { name: credit.split(/,| & | feat| featuring /)[0] }] });
}

/**
 * What the measurements of one song say:
 * tempo: one line for each submission that fits: [recording, length s, bpm, bpm from beats, steadiness %, strongest peak, its share %, second peak]
 * key: one line for each: [key, strength %, key from chords, cents away from concert pitch, then how much each note from C to B is heard, out of 1000]
 */
function summary(picked, measured) {
  const known = picked.some((r) => r.length);
  const common = known ? 0 : usualLength(picked, measured);
  const tempo = [];
  const key = [];
  const files = new Set();
  for (const { id, length = common } of picked) {
    for (const entry of Object.values(measured[id] ?? {})) {
      // People tag files wrongly: the audio must have the right length, and its own tags must not say "live".
      if (!entry.length || Math.abs(entry.length * 1000 - length) > Math.max(6000, length * 0.03)) continue;
      if (isLive(entry)) continue;
      if (entry.md5 && files.has(entry.md5)) continue; // the same file, sent twice
      files.add(entry.md5);
      const beats = fromBeats(entry.beats ?? []);
      if (!beats || !(entry.bpm > 0)) continue;
      tempo.push([id, Math.round(entry.length), round(entry.bpm), round(beats.bpm), Math.round(beats.steady * 100), entry.peak1, Math.round((entry.weight1 ?? 0) * 100), entry.peak2]);
      const profile = pitchProfile(entry.pitches, entry.tuning > 0 ? Math.round(1200 * Math.log2(entry.tuning / 440)) : 0);
      if (profile) key.push([profile.stuck ? null : keyNumber(entry.key, entry.scale), Math.round((entry.strength ?? 0) * 100), profile.stuck ? null : keyNumber(...(entry.chords ?? [])), profile.cents, ...profile.notes.map(Math.round)]);
    }
  }
  return { tempo, key };
}

export const evidenceFor = { pick, summary, sameSong };

// ---- From evidence to a tempo ----

const LIMITS = {
  group: 0.025, // submissions within 2.5% of each other agree
  share: 0.7, // of the submissions have to agree, after half and double are put together
  steady: 70, // % of the beat groups that have to be near the middle one
  lone: 90, // the same when there is only one submission
  apart: 0.015, // most that the two ways of measuring may differ
};
const fold = (bpm, to) => { let b = bpm; while (b / to > Math.SQRT2) b /= 2; while (b / to < Math.SQRT1_2) b *= 2; return b; };

/** { bpm, confidence } or null when the submissions do not agree well enough. */
export function estimateTempo({ tempo: rows }, limits = LIMITS) {
  const good = rows.map(([, , bpm, beats, steady]) => ({ bpm: beats, steady, same: Math.abs(fold(bpm, beats) / beats - 1) <= limits.apart }));
  if (!good.length) return null;
  const group = (at) => good.filter((r) => Math.abs(fold(r.bpm, at) / at - 1) <= limits.group);
  const best = good.map((r) => group(r.bpm)).sort((a, b) => b.length - a.length)[0];
  const steady = median(best.map((r) => r.steady));
  const same = best.filter((r) => r.same).length / best.length;
  if (best.length / good.length < limits.share || same < 0.5 || steady < (good.length > 1 ? limits.steady : limits.lone)) return null;
  // Half or double: what most of the submissions say. Of two equal groups, the one nearer to 110.
  const middle = median(best.map((r) => r.bpm));
  const octaves = [0.5, 1, 2].map((f) => best.filter((r) => Math.abs(r.bpm / (middle * f) - 1) < 0.1)).sort((a, b) => b.length - a.length || Math.abs(Math.log2(a[0]?.bpm / 110)) - Math.abs(Math.log2(b[0]?.bpm / 110)));
  let bpm = median(octaves[0].map((r) => r.bpm));
  if (bpm > MOST_PLAYABLE) bpm /= 2;
  if (bpm < LEAST_PLAYABLE) bpm *= 2;
  return { bpm: Math.round(bpm * 2) / 2, confidence: Math.round((best.length / good.length) * steady) / 100 };
}
const MOST_PLAYABLE = 200;
const LEAST_PLAYABLE = 50;

// ---- From evidence to a key ----

// How much each step above the tonic is heard, in major and minor rock songs.
const SHAPE = [[6.5, 1.5, 3.2, 2.6, 4.0, 4.2, 1.8, 4.9, 1.8, 3.4, 3.0, 2.4], [6.5, 1.6, 3.2, 4.6, 2.2, 4.0, 1.9, 5.0, 2.5, 2.2, 4.3, 1.9]];
const KEY_LIMIT = 0.1; // how far the best key has to be ahead of the next one
const KEY_BACKING = 0.5; // of the submissions, by AcousticBrainz's own methods
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
function likeness(a, b) {
  const [ma, mb] = [mean(a), mean(b)];
  const sum = (f) => a.reduce((t, _, i) => t + f(a[i] - ma, b[i] - mb), 0);
  return sum((x, y) => x * y) / Math.sqrt(sum((x) => x * x) * sum((_, y) => y * y) + 1e-9);
}
/** { key, lead } for the best of the 24 keys. `lead` says how far it is ahead. */
export function guessKey({ key: rows }) {
  // The version of the analyser that did not measure the tuning gives unusable notes.
  // Near a quarter tone off, it is not clear which notes are meant.
  const good = (rows ?? []).filter((r) => r[0] !== null && Math.abs(r[3]) <= 35);
  if (!good.length) return null;
  const notes = NOTES.map((_, i) => median(good.map((r) => r[4 + i])));
  const marks = Array.from({ length: 24 }, (_, k) => {
    const minor = k >= 12 ? 1 : 0;
    return { k, mark: likeness(NOTES.map((_n, i) => notes[(k + i) % 12]), SHAPE[minor]) };
  }).sort((a, b) => b.mark - a.mark);
  const { k } = marks[0];
  // How many submissions have the same key by one of AcousticBrainz's own two methods.
  const backed = good.filter((r) => r[0] === k || r[2] === k).length / good.length;
  return { key: keyName(k % 12, k >= 12), lead: marks[0].mark - marks[1].mark, backed };
}
export function estimateKey(evidence, limit = KEY_LIMIT, backing = KEY_BACKING) {
  const guess = guessKey(evidence);
  return guess && guess.lead >= limit && guess.backed >= backing ? guess : null;
}

// ---- How good is it? ----

const pitchOf = (key) => { const at = KEYS.indexOf(cleanKey(key)); return { at: at % 12, minor: at >= 12 }; };
/** Compare guesses with the references of one half. */
export function measure(guesses, references, what, half) {
  const all = Object.entries(references).filter(([, r]) => r[`${what}_half`] === half);
  const shown = all.map(([key, r]) => [key, r[what], guesses.get(key)?.[what === 'bpm' ? 'tempo' : 'key']?.[what]]).filter(([, , guess]) => guess !== undefined);
  const wrong = [];
  const count = { references: all.length, shown: shown.length, exact: 0 };
  if (what === 'bpm') {
    Object.assign(count, { octave: 0 });
    for (const [key, right, guess] of shown) {
      const near = (f) => Math.abs((guess * f) / right - 1) <= 0.02;
      if (near(1)) count.exact += 1;
      else wrong.push(`${key}: ${guess}, should be ${right}`);
      if (near(1) || near(2) || near(0.5)) count.octave += 1;
    }
  } else {
    Object.assign(count, { relative: 0, fifth: 0, parallel: 0 });
    for (const [key, right, guess] of shown) {
      const [a, b] = [pitchOf(right), pitchOf(guess)];
      const step = (b.at - a.at + 12) % 12;
      if (cleanKey(right) === guess) { count.exact += 1; continue; }
      wrong.push(`${key}: ${guess}, should be ${right}`);
      if (a.minor !== b.minor && step === (a.minor ? 3 : 9)) count.relative += 1;
      else if (a.minor === b.minor && (step === 5 || step === 7)) count.fifth += 1;
      else if (a.minor !== b.minor && step === 0) count.parallel += 1;
    }
  }
  return { ...count, wrong };
}
