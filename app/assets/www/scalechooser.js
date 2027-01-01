// Scale chooser for a song key. Given the key shown on a song page, offers the
// pentatonic minor and major scales in that root and opens the matching page on
// guitarscale.org in the phone's browser. The WebView itself stays offline.

// guitarscale.org names every root in words; the sharp/flat links are spelled
// out on the live site (e.g. e-flat-pentatonic-major.html, f-sharp-...-minor.html),
// and the usual guitar spellings map to them. Keys listed under their enharmonic
// spelling (C# vs Db) both work; the chooser uses the spelling the key is shown in.
export const URL_ROOT = {
  C: 'c', 'C#': 'c-sharp', Db: 'd-flat', D: 'd', 'D#': 'd-sharp', Eb: 'e-flat',
  E: 'e', F: 'f', 'F#': 'f-sharp', Gb: 'g-flat', G: 'g', 'G#': 'g-sharp',
  Ab: 'a-flat', A: 'a', 'A#': 'a-sharp', Bb: 'b-flat', B: 'b',
};

const ROOTS = ['C', 'C#', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
const SEMITONE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
// Preferred spelling for a semitone index (edger of the two, guitar-friendly).
const SEMITONE_NAMES = { 0: 'C', 1: 'C#', 2: 'D', 3: 'Eb', 4: 'E', 5: 'F', 6: 'F#',
  7: 'G', 8: 'Ab', 9: 'A', 10: 'Bb', 11: 'B' };

// The relative major of a minor key, and the relative minor of a major key,
// i.e. the key sharing the same notes (a third away).
export function relativeKey(key) {
  const m = /^([A-G][#b]?)(m)?$/.exec(key || '');
  if (!m) return null;
  const half = SEMITONE[m[1]];
  if (!half && m[1] !== 'C') return null;
  const index = (m[2] ? half + 3 : half - 3 + 12) % 12;
  return SEMITONE_NAMES[index] + (m[2] ? '' : 'm');
}

/** The chooser menu for a key, or [] when the key can't be used. Each option is
 *  { scale, label, url, ok }. `relative` marks the relative major/minor option. */
export function scaleChoices(key) {
  const m = /^([A-G][#b]?)(m)?$/.exec(key || '');
  if (!m) return [];
  const minor = !!m[2];
  const root = m[1];
  const rel = relativeKey(root + (minor ? 'm' : ''));
  const options = [
    { scale: 'minor', root: root + (minor ? 'm' : 'm'), labelRoot: root },
    { scale: 'major', root: root + (minor ? '' : ''), labelRoot: root },
  ];
  if (rel) options.push({ scale: minor ? 'major' : 'minor', root: rel, labelRoot: rel.replace('m', ''), relative: true });
  return options.map((o) => {
    const r = /^([A-G][#b]?)/.exec(o.root)[1];
    const urlRoot = URL_ROOT[r];
    const label = `${o.labelRoot} pentatonic ${o.scale}${o.relative ? ' (relative)' : ''}`;
    return { ...o, label, ok: !!urlRoot, url: urlRoot ? `https://guitarscale.org/${urlRoot}-pentatonic-${o.scale}.html` : '' };
  });
}

/** True when this key can offer a working pentatonic link. */
export function keyScalable(key) { return scaleChoices(key).some((o) => o.ok); }