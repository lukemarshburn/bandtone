// Musical keys, written the way guitarists write them. A key is stored as its
// short name, such as 'E', 'Bb' or 'C#m'. It is the key that sounds.
const MAJOR = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
export const KEYS = [...MAJOR, ...MINOR];
const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const keyName = (pitch, minor) => (minor ? MINOR : MAJOR)[((pitch % 12) + 12) % 12];

/** Any usual spelling ('D#m', 'Gb', 'B♭ minor') as one of KEYS, or null. */
export function cleanKey(value) {
  if (typeof value !== 'string' || value.length > 12) return null;
  const match = /^\s*([A-G])([#b♯♭]?)\s*(m|min|minor|maj|major)?\s*$/.exec(value);
  if (!match) return null;
  const pitch = STEPS[match[1]] + ({ '#': 1, '♯': 1, b: -1, '♭': -1 }[match[2]] ?? 0);
  return keyName(pitch, /^m(?!aj)/.test(match[3] ?? ''));
}

const split = (key) => ({ minor: key.endsWith('m'), root: key.replace(/m$/, '') });
/** 'E minor'. The same words work for screen readers, except for the signs. */
export function keyText(key) { const { root, minor } = split(key); return `${root} ${minor ? 'minor' : 'major'}`; }
/** 'B flat minor' */
export const keySpoken = (key) => keyText(key).replace('b ', ' flat ').replace('#', ' sharp');

/** The key of the chord shapes when the guitar is tuned down by some semitones. */
export function shapesFor(key, down) {
  const { root, minor } = split(key);
  const pitch = STEPS[root[0]] + (root[1] === '#' ? 1 : root[1] === 'b' ? -1 : 0);
  return keyName(pitch + down, minor);
}
const STEPS_DOWN = { 1: 'a half step', 2: 'a whole step', 3: 'one and a half steps', 4: 'two whole steps', 5: 'two and a half steps' };
export const tuningNote = (key, down) => (down ? `Guitar tuned down ${STEPS_DOWN[down]}: play ${shapesFor(key, down)} shapes` : '');
