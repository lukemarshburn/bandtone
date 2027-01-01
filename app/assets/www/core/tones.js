// The song tone format: checking, comparing, describing, sharing. The bundled
// library, imported text and quick changes all go through resolve(), so a value
// that the catalogue does not allow can never become a request.
import { floatBytes, integer, toHex } from './bytes.js';
import { modelIdOf } from './effects.js';
import { cleanKey } from './keys.js';
import { PICKUPS } from './pickups.js';
import { cleanBpm } from './tempo.js';

export const SLOTS = ['GAT', 'COM', 'WAH', 'AMP', 'CAB', 'MOD', 'DLY', 'RVB']; // index = slot ID
export const LABELS = { hand: 'Hand-made', ear: 'Checked by ear', researched: 'Researched', estimated: 'Estimated', imported: 'Imported' };
export const PARTS = { riff: 'Riff', rhythm: 'Rhythm', solo: 'Solo', clean: 'Clean part', heavy: 'Heavy part', main: 'Main', bass: 'Bass part' };

const SHARE = { format: 'bandtone-tone', version: 1 };
const MAX_SHARED = 20000;

/**
 * Turn {AMP: ['UK Crunch', {Drive: 40}]} into one target per block, using only
 * models, settings and ranges from the catalogue. Blocks that are not listed are
 * switched off, unless `partial` is set: then they are left alone.
 */
export function resolve(effects, blocks, { partial = false } = {}) {
  if (!blocks || typeof blocks !== 'object' || Array.isArray(blocks)) throw new Error('The tone has no settings');
  for (const key of Object.keys(blocks)) if (!SLOTS.includes(key)) throw new Error('The tone uses a block that the Solo does not have');
  if (!partial && !Object.hasOwn(blocks, 'AMP')) throw new Error('The tone has no amplifier');
  return SLOTS.flatMap((key, slot_id) => {
    if (!Object.hasOwn(blocks, key)) return partial ? [] : [{ key, slot_id, model: null, values: [] }];
    if (!Array.isArray(blocks[key])) throw new Error('A block in the tone cannot be read');
    const [name, settings = {}] = blocks[key];
    const model = effects.catalog.models.find((m) => m.slot_id === slot_id && m.name === name);
    if (!model) throw new Error('The tone uses an effect that the Solo does not have');
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('A block in the tone cannot be read');
    const values = Object.entries(settings).map(([label, value]) => {
      const definition = model.parameters.find((p) => p.name === label);
      if (!definition) throw new Error(`${model.name} does not have one of the settings in this tone`);
      integer(value, definition.ui_min, definition.ui_max, label);
      return { id: definition.parameter_id, name: label, value, hex: toHex(floatBytes(value * definition.wire_multiplier)) };
    });
    return [{ key, slot_id, model, values }];
  });
}

/** Read a block back from the amp's live settings, in the same form. Null when it is off or unknown. */
export function blockOf(effects, live, key) {
  const slot = live?.slots.find((s) => s.slot_id === SLOTS.indexOf(key));
  const model = slot && effects.models.get(modelIdOf(slot));
  if (!model || slot.bypass_raw !== 0) return null;
  const settings = {};
  for (const definition of model.parameters) {
    const parameter = slot.parameters.find((p) => p.parameter_id === definition.parameter_id);
    if (definition.name && parameter) settings[definition.name] = Math.round(parameter.value / definition.wire_multiplier);
  }
  return [model.name, settings];
}

export const blocksOf = (effects, live) => Object.fromEntries(SLOTS.map((key) => [key, blockOf(effects, live, key)]).filter(([, block]) => block));

// ---- Loudness ----

// The highest amp Volume that a library or imported tone may ask for. Checked on
// a Solo so far: clean at 72 was too quiet next to American Gain Stack at 40, and
// American Clean with Precision Drive at 72 was loud at 52. The rest are careful
// guesses: more gain, less Volume.
const VOLUME_LIMIT = { 'American Clean': 92, 'Jazz Sound': 90, 'Yellow Tweed': 68, 'UK Crunch': 56, 'British Lead': 46, 'Vintage Drive': 50,
  'American Gain Stack': 42, 'US Metal': 40, 'Bass Amp': 60, 'Acoustic Amp': 84, 'Studio Bass': 60 };
export function volumeLimit(blocks) {
  const drive = blocks.WAH?.[0] === 'Precision Drive' ? blocks.WAH[1].Drive ?? 50 : 0;
  const clean = ['American Clean', 'Jazz Sound'].includes(blocks.AMP[0]);
  return Math.min(86, Math.round((VOLUME_LIMIT[blocks.AMP[0]] ?? 40) - drive * (clean ? 0.6 : 0.25)));
}

// ---- Quick changes ----

const AMP_STEP = { treble: 6, drive: 6, volume: 6, reverb: 6 };
/** The one block to send for a quick change, or null when it is not possible. */
export function tweak(effects, live, what, direction) {
  const change = (key, name) => {
    const block = blockOf(effects, live, key);
    if (block?.[1][name] === undefined) return null;
    const value = Math.min(100, Math.max(0, block[1][name] + direction * AMP_STEP[what]));
    return value === block[1][name] ? null : { blocks: { [key]: [block[0], { [name]: value }] }, name, value };
  };
  switch (what) {
    case 'treble': return change('AMP', 'Treble');
    case 'volume': return change('AMP', 'Volume');
    // With the drive block on, it makes most of the drive on a clean amp.
    case 'drive': return blockOf(effects, live, 'WAH')?.[0] === 'Precision Drive' ? change('WAH', 'Drive') : change('AMP', 'Drive');
    case 'reverb':
      if (blockOf(effects, live, 'RVB')) return change('RVB', 'Mix');
      return direction > 0 ? { blocks: { RVB: ['Reverb', { PreDelay: 24, Decay: 38, Mix: 12 }] }, name: 'Reverb', value: 12 } : null;
    default: return null;
  }
}

// ---- Words ----

const HEAVY = ['American Gain Stack', 'US Metal', 'British Lead'];
/** One plain sentence about the settings. It says what is set, not how it sounds on the record. */
export function describe(blocks) {
  const [amp, { Drive: drive = 0 } = {}] = blocks.AMP;
  const pedal = blocks.WAH?.[0] === 'Precision Drive' ? blocks.WAH[1].Drive : 0;
  const level = HEAVY.includes(amp) ? (drive >= 48 ? 'A heavy' : 'A strongly driven')
    : amp === 'Acoustic Amp' ? 'An acoustic-style'
    : ['Bass Amp', 'Studio Bass'].includes(amp) ? 'A bass amp'
    : ['UK Crunch', 'Vintage Drive'].includes(amp) ? (drive >= 48 ? 'A driven' : 'A crunchy')
    : pedal >= 55 ? 'A driven' : pedal > 0 || (amp === 'Yellow Tweed' && drive >= 30) ? 'A lightly driven' : 'A clean';
  const extras = [];
  if (blocks.COM) extras.push('compression');
  if (blocks.WAH && !pedal) extras.push('automatic wah');
  if (blocks.MOD) extras.push({ Chorus: 'chorus', 'Jetter Flanger': 'flanger', Tremolo: 'tremolo', Minivibe: 'vibe', 'Grand Vibrato': 'vibrato' }[blocks.MOD[0]] ?? 'phaser');
  if (blocks.DLY) extras.push('echo');
  if (blocks.RVB) extras.push(blocks.RVB[1].Mix >= 30 ? 'a lot of reverb' : blocks.RVB[1].Mix <= 13 ? 'a touch of reverb' : 'reverb');
  const list = extras.length > 1 ? `${extras.slice(0, -1).join(', ')} and ${extras.at(-1)}` : extras[0];
  return `${level} sound${list ? ` with ${list}` : ', with no added effects'}.`;
}

// ---- Sharing ----

/** Text from outside: no control or direction-changing characters, and never long. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export function shareText(tone, blocks = tone.blocks) {
  const { song, artist, part, pickup, tip, cannot, label, tempo, key_name } = tone;
  const credit = ['researched', 'estimated'].includes(label)
    ? 'Adapted from the Guitar Tone Dataset by GuitarToneAdapt (https://guitartoneadapt.com), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)' : tone.credit;
  return `${song} by ${artist}: a BandBox Solo guitar tone for BandTone. Copy this whole message and import it in the app.\n\n${JSON.stringify({ ...SHARE, song, artist, part, pickup, tip, cannot, credit, tempo, key: key_name, blocks })}`;
}

/** Read shared text. Everything in it is untrusted; the result is rebuilt field by field. */
export function readShared(effects, text) {
  if (typeof text !== 'string' || text.length > MAX_SHARED) throw new Error('This is too long to be a tone');
  let data;
  try { data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw new Error('No tone was found in this text. Copy the whole message.'); }
  if (data?.format !== SHARE.format) throw new Error('No tone was found in this text. Copy the whole message.');
  if (data.version !== SHARE.version) throw new Error('This tone was made with a newer version of the app');
  const song = cleanText(data.song, 80);
  const artist = cleanText(data.artist, 80);
  if (!song || !artist) throw new Error('The tone has no song or artist');
  if (!PICKUPS.some((p) => p.position === data.pickup)) throw new Error('The tone has no valid pickup position');
  const blocks = Object.fromEntries(resolve(effects, data.blocks).filter((t) => t.model)
    .map((t) => [t.key, [t.model.name, Object.fromEntries(t.values.map((v) => [v.name, v.value]))]]));
  const limit = volumeLimit(blocks);
  const asked = blocks.AMP[1].Volume;
  blocks.AMP[1].Volume = Math.min(asked ?? limit, limit);
  const tone = {
    song, artist, part: Object.hasOwn(PARTS, data.part) ? data.part : 'main', label: 'imported', pickup: data.pickup,
    tip: cleanText(data.tip, 300), cannot: (Array.isArray(data.cannot) ? data.cannot : []).slice(0, 8).map((c) => cleanText(c, 160)).filter(Boolean),
    credit: cleanText(data.credit, 240), blocks,
  };
  // Optional. Anything odd is left out, without refusing the tone.
  const tempo = cleanBpm(data.tempo);
  const key_name = cleanKey(data.key); // tone.key is the library's name for the song
  if (tempo) tone.tempo = tempo;
  if (key_name) tone.key_name = key_name;
  return { tone, lowered: asked > limit };
}
