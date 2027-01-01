// The pentatonic scales that fit a song's key, each with its page on
// guitarscale.org. The phone's browser opens the page; this app stays offline.
import { cleanKey, keyName, keyText, shapesFor } from './core/keys.js';

/** 'Bb' is 'b-flat' in the site's page names, and 'F#' is 'f-sharp'. */
const pageRoot = (root) => root[0].toLowerCase() + ({ b: '-flat', '#': '-sharp' }[root[1]] ?? '');

function scale(key, why) {
  const [root, kind] = keyText(key).split(' ');
  return { name: `${root} ${kind} pentatonic`, why, url: `https://guitarscale.org/${pageRoot(root)}-pentatonic-${kind}.html` };
}

/** The best fit first. [] for a key that is not known. */
export function scaleChoices(value) {
  const key = cleanKey(value);
  if (!key) return [];
  const minor = key.endsWith('m');
  const pitch = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].indexOf(shapesFor(key.replace(/m$/, ''), 0));
  const choices = [scale(key, 'Matches the key'), scale(keyName(pitch + (minor ? 3 : -3), !minor), 'Same notes, different home note')];
  // Minor over a major key is the blues sound. Major over a minor key clashes, so it is not offered.
  if (!minor) choices.push(scale(keyName(pitch, true), 'Bluesier sound'));
  return choices;
}
