// Turns one entry of the Guitar Tone Dataset into settings for the Solo.
// Pure and deterministic. The rules are judgements, not measurements; they are
// explained in docs/tone-conversion.md. The dataset is treated as untrusted text.
import { cleanText, volumeLimit } from '../app/assets/www/core/tones.js';

const clamp = (value, low, high) => Math.round(Math.min(high, Math.max(low, value)));
const has = (text, pattern) => pattern.test(text);

// ---- Amp and cabinet ----

// Families of amps by the words in the gear text.
const FAMILIES = [
  ['jazz', /roland|jazz chorus|\bjc-?\s?\d+|polytone|jazz amp/],
  ['tweed', /tweed|(?<!silverface )bassman(?! \(silverface| \(blackface)|harvard|fender champ(?!ion)/],
  ['small', /supro|silvertone|airline|\bkay\b|ampeg v[- ]?\w|ampeg vt|elpico|small (cranked )?amp|vintage tube|cranked (tube )?amp|cranked combo|fuzz-driven|fuzz into|vintage-style combo|valco|gibson ga/],
  ['fender', /fender|twin reverb|deluxe reverb|princeton|vibrolux|vibroverb|super reverb|showman|dumble|two-rock|music man|kustom|peavey (mace|classic)|hot rod|quilter|victoria|dr\.? z\b|baldwin|budda/],
  ['vox', /\bvox\b|\bac-?\s?(4|10|15|20|30)\b|matchless|bad cat|morgan|watkins|\bjangly amp|chimey amp/],
  ['hiwatt', /hiwatt|sound city|selmer/],
  ['orange', /\borange\b/],
  ['laney', /laney/],
  ['marshall', /marshall|\bjcm|\bjmp|plexi|super lead|\bjtm|\bjvm|\bdsl\d|friedman|\bada mp|a\/da|brown sound|british|carvin legacy|hughes|wylde audio|satellite|rockman|sovtek/],
  ['mesa', /mesa|boogie|rectifier|recto\b|soldano|bogner(?! ?[uü]ber)|\bprs mt|carvin|budda superdrive/],
  ['metal', /5150|6505|6534|3120|\bevh|peavey(?! (mace|classic|roadmaster|4x12))|engl\b|diezel|revv|randall|[uü]berschall|high-gain|high gain|axe-?fx|kemper|quad cortex|toneforge|blackstar|profiler|sunn|rivera|victory|\bheavy modern metal|solid-state head/],
  ['bass', /ampeg svt|ampeg \/ gk|\bsvt|gallien|bass amp|acoustic 360|\bampeg\b(?! v)|d.180|basis m-/],
  ['clean', /clean|\bdi\b|direct|sparkling/],
  ['crunch', /crunch|overdrive|overdriven|distortion|driving|gritty/],
];
const DRIVEN = ['marshall', 'mesa', 'metal', 'orange', 'laney', 'hiwatt', 'small'];
const CLEAN = ['jazz', 'fender', 'vox', 'tweed'];

/** The head and the cabinet, when the text says "X into Y". */
function split(text) {
  const [head, ...rest] = text.split(/\binto\b|\bthrough\b|\bpaired with\b|\bwith (?=[^,]*(?:4x12|2x12|cab\b|cabinet))|\batop\b/);
  return { head: head.trim() || text, cab: rest.join(' ') };
}

function familiesIn(text) {
  return FAMILIES.map(([name, pattern]) => [name, text.search(pattern)]).filter(([, at]) => at >= 0).sort((a, b) => a[1] - b[1]).map(([name]) => name);
}

function pickFamily(text, gain, clean) {
  const found = familiesIn(text).filter((f) => f !== 'bass');
  const named = found.filter((f) => !['clean', 'crunch'].includes(f));
  const first = (list) => named.find((f) => list.includes(f));
  if (/tweed/.test(text) && named[0] === 'fender') return 'tweed';
  if (clean) return first(CLEAN) ?? named[0] ?? 'clean';
  // A clean amp named next to a high-gain one is rarely the source of a heavy sound.
  if (gain >= 5.5) return first(DRIVEN) ?? named[0] ?? 'crunch';
  return named[0] ?? 'crunch';
}

const CABS = { jazz: 'JC120 2x12', tweed: 'BM59 4x10', small: 'BM59 4x10', fender: 'TR65 2x12', vox: 'Voks 2x12', hiwatt: 'UK 1960 4x12', orange: 'Tanger 4x12',
  laney: 'UK 1960 4x12', marshall: 'UK 1960 4x12', mesa: 'Mebo 4x12', metal: '6505 4x12', clean: 'TR65 2x12', crunch: 'UK 2550 2x12' };

function pickCab(family, text, cabText, clean) {
  if (clean) return CABS[['jazz', 'vox', 'tweed'].includes(family) ? family : 'fender'];
  const maker = /(marshall|mesa|boogie|orange)[^,;]*(?:4x12|cab)/.exec(cabText)?.[1];
  if (maker) return CABS[maker === 'boogie' ? 'mesa' : maker];
  if (family === 'tweed' && has(text, /champ|harvard/)) return 'Champion 1x8';
  if (family === 'marshall' && has(text, /jubilee|2555|2550|1962|bluesbreaker|18-watt|combo/)) return 'UK 2550 2x12';
  return CABS[family];
}

/** The amp model for a family at a gain of 0 to 10. */
function pickAmp(family, gain, clean, genre) {
  if (clean) return family === 'jazz' || genre === 'Jazz' ? 'Jazz Sound' : family === 'tweed' && gain >= 2.5 ? 'Yellow Tweed' : 'American Clean';
  const british = gain < 6.5 ? 'UK Crunch' : 'British Lead';
  switch (family) {
    case 'jazz': return gain < 5 ? 'Jazz Sound' : british;
    case 'fender': case 'clean': return gain < 6.5 ? 'American Clean' : 'Vintage Drive';
    case 'tweed': return gain < 6.5 ? 'Yellow Tweed' : 'Vintage Drive';
    case 'small': return gain < 4.5 ? 'Yellow Tweed' : 'Vintage Drive';
    case 'vox': return gain < 5 ? 'Yellow Tweed' : gain < 7.5 ? 'UK Crunch' : 'British Lead';
    case 'mesa': return gain < 4.5 ? 'UK Crunch' : 'American Gain Stack';
    case 'metal': return gain < 4.5 ? 'UK Crunch' : gain < 7 ? 'American Gain Stack' : 'US Metal';
    case 'crunch':
      if (genre === 'Metal' && gain >= 8) return 'US Metal';
      if (genre === 'Blues' && gain < 6.5) return 'Yellow Tweed';
      return british;
    default: return british;
  }
}

// Amp Drive as start + slope x (gain - from). High-gain models already add a lot.
const DRIVE = { 'American Clean': [18, 5, 0], 'Jazz Sound': [12, 5, 0], 'Yellow Tweed': [20, 7, 1.5], 'UK Crunch': [30, 8, 3.5], 'British Lead': [44, 7, 6.5],
  'Vintage Drive': [32, 7, 4.5], 'American Gain Stack': [36, 6, 4.5], 'US Metal': [40, 6, 7], 'Bass Amp': [18, 6, 0] };
// Amp Volume at that starting Drive. Less for models with more gain. Balanced after
// the first listening test on a Solo: clean tones were too quiet next to driven ones.
const VOLUME = { 'American Clean': 90, 'Jazz Sound': 88, 'Yellow Tweed': 65, 'UK Crunch': 52, 'British Lead': 42, 'Vintage Drive': 46,
  'American Gain Stack': 38, 'US Metal': 35, 'Bass Amp': 55, 'Acoustic Amp': 78 };

// ---- Effects ----

// Things the Solo has no block for. They are listed on the tone, never imitated silently.
const CANNOT = [
  [/fuzz|big muff/, 'Fuzz pedal'], [/octav|octafuzz/, 'Octave effect'], [/pitch|whammy|detune|harmoni[sz]er/, 'Pitch shifting'],
  [/talk[- ]?box/, 'Talk box'], [/rotary|rotating|leslie/, 'Rotary speaker'], [/ebow|e-bow|sustainer|sustainiac/, 'Sustainer'],
  [/looper/, 'Loop pedal'], [/sidechain/, 'Side-chain pumping'], [/modulated filter/, 'Moving filter'], [/volume pedal/, 'Volume pedal swells'],
  [/treble booster/, 'Treble booster'], [/\beq\b|equali[sz]er/, 'Separate EQ pedal'], [/synth/, 'Synth layers'],
];
// "distortion" alone usually means the amp's own, so it does not switch the drive block on.
const DRIVES = /overdrive|boost|tube screamer|\bts-?9|\bts-?808|od808|\bsd-1|klon|\brat\b|precision drive/;
// Descriptions of the amp or the recording, not separate effects.
const COVERED = /^(high-gain amp|mesa dual rectifier-style|marshall|mesa\/boogie|fender hot rod|clean amp model|cranked volume|mids dialed|lo-fi|middle-eastern|eq$)|\bslide\b/;
const MODULATION = [
  [/chorus/, ['Chorus', { Speed: 22, Depth: 45, Mix: 34 }]],
  [/flang/, ['Jetter Flanger', { Speed: 20, Depth: 45, Fdbk: 35 }]],
  [/phase/, ['Green Phaser', { Speed: 25, Depth: 50, Fdbk: 25 }]],
  [/tremolo/, ['Tremolo', { Mix: 70, Speed: 45, Depth: 45 }]],
  [/\bvibe|uni-?vibe/, ['Minivibe', { Speed: 30, Depth: 50, Fdbk: 20 }]],
];
const MOD_NAMES = { Chorus: 'Chorus', 'Jetter Flanger': 'Flanger', 'Green Phaser': 'Phaser', Tremolo: 'Tremolo', Minivibe: 'Vibe' };

/** Sort the effect names into what can be set, what cannot, and what is not understood. */
export function readEffects(entry) {
  const found = { cannot: [], unmapped: [], modulation: [], delay: null, reverb: false, gate: false, compressor: false, touchWah: false, drive: false, fuzz: false };
  const add = (list, value) => { if (!list.includes(value)) list.push(value); };
  // These two names are in the amp column of some entries.
  const amp = String(entry.original_gear?.amp ?? '').toLowerCase().replace(/jazz chorus/g, '').replace(/onboard effects off|effects off/g, '');
  for (const [pattern, name] of CANNOT) if (/fuzz|talk|rotary|treble booster/i.test(name) && has(amp, pattern) && !/proto-fuzz|(vibrato|\+) ?\+? ?fuzz circuit/.test(amp)) add(found.cannot, name);
  if (has(amp, /amp tremolo|subtle tremolo|vox tremolo|^tremolo amp/)) add(found.modulation, MODULATION[3][1]);
  if (has(amp, /built-in (stereo )?chorus|heavy chorus/)) add(found.modulation, MODULATION[0][1]);
  if (has(amp, /electric mistress|slow flanger/)) add(found.modulation, MODULATION[1][1]);

  for (const raw of entry.effects ?? []) {
    const text = cleanText(raw, 160).toLowerCase().replaceAll('_', ' ');
    if (!text) continue;
    if (/^optional|fuzz \(for the dirtier/.test(text)) { add(found.cannot, `Left out: ${cleanText(raw, 60).replace(/^optional /i, '').replace(/ for .*$/i, '')}, which is optional`); continue; }
    let known = false;
    const when = (pattern, action) => { if (has(text, pattern)) { known = true; action(); } };
    if (has(text, COVERED)) { known = true; }
    for (const [pattern, name] of CANNOT) when(pattern, () => add(found.cannot, name));
    when(/fuzz/, () => { found.fuzz = true; });
    if (!/^high-gain amp|^marshall .*amp|natural overdrive|the saturation is amp gain|amp breakup|not a|no distortion/.test(text)) when(DRIVES, () => { found.drive = true; });
    if (/distortion/.test(text)) known = true;
    when(/gate/, () => { found.gate = true; });
    when(/compress/, () => { found.compressor = true; });
    when(/envelope|auto-?wah|touch-?wah/, () => { found.touchWah = true; });
    if (!found.touchWah) when(/\bwah\b/, () => add(found.cannot, 'Wah pedal'));
    for (const [pattern, block] of MODULATION) when(pattern, () => add(found.modulation, block));
    if (/^(modulation|.*\+ modulation|reverb \+ delay \+ modulation)/.test(text) && !found.modulation.length) { known = true; add(found.cannot, 'Modulation of an unnamed kind'); }
    when(/delay|echo/, () => { found.delay = /digital|stereo|dd-3/.test(text) ? 'Pure Echo' : 'Analog Echo'; });
    when(/reverb|room/, () => { found.reverb = true; });
    if (!known) add(found.unmapped, cleanText(raw, 60));
  }
  return found;
}

// ---- Pickup ----

const HUMBUCKERS = /humbucker|les paul|gibson|\bsg\b|\bemg|fluence|active|duncan jb|dimarzio|ibanez|jackson|schecter|\besp\b|\bprs\b|explorer|flying v|es-3\d5|paf|7-string|8-string|dean/i;

/** Nearest position on a Strat's 5-way switch, with a tip when something is lost. */
export function readPickup(entry, { clean = false, acoustic = false, bass = false } = {}) {
  const text = cleanText(entry.pickup, 200).toLowerCase();
  const all = `${text} ${cleanText(entry.original_gear?.guitar, 200)}`;
  if (bass) return { pickup: 5, tip: 'This part is played on a bass. Position 5 is the fullest on a guitar, but it will sound thinner.' };
  if (acoustic) return { pickup: 4, tip: 'This part is played on an acoustic guitar. Position 4 comes closest.' };
  const tips = [];
  let pickup;
  const explicit = /position ([1-5])/.exec(text.replace(/possibly.*/, ''));
  const b = text.search(/bridge/);
  const m = text.search(/middle(?! position \(both)/);
  const n = text.search(/neck/);
  const only = /^(?:middle position|both)|\bboth pickups\b|^neck \+ bridge|telecaster middle|\bneck\/both|bridge\/both|blend/;
  if (explicit) pickup = Number(explicit[1]);
  else if (has(text, only)) {
    pickup = clean ? 4 : 2;
    tips.push(`The original uses both pickups of a two-pickup guitar. Position ${pickup} comes closest.`);
  } else if (/bridge ?[+/] ?middle|bridge or middle/.test(text)) pickup = 2;
  else if (/(neck ?(\+|\/|or) ?middle|middle ?[+/] ?neck)/.test(text) && !/^neck pickup/.test(text)) pickup = 4;
  else if (b >= 0 && n >= 0) {
    pickup = b < n ? 1 : 5;
    if (/bridge ?\/ ?neck|neck ?\/ ?bridge/.test(text)) tips.push(`Both neck and bridge pickups are mentioned. Try position ${pickup === 1 ? 5 : 1} as well.`);
  } else if (b >= 0) pickup = 1;
  else if (n >= 0) pickup = 5;
  else if (m >= 0) pickup = 3;
  else {
    pickup = clean ? 4 : entry.part === 'solo' && /single-coil/.test(text) ? 5 : 1;
    tips.push(`The pickup is not known, so position ${pickup} is a guess.`);
  }
  if (has(all, HUMBUCKERS) && !/single-coil/.test(text)) {
    tips.push(pickup === 5 ? 'The original uses a humbucker, which is thicker. If yours sounds thin, turn the Treble down a little.'
      : pickup === 1 && !clean ? 'The original uses a humbucker, which is thicker than a Strat’s bridge pickup. If it sounds thin, tap Darker or try position 2.' : '');
  }
  if (/down-?tuned|drop[- ]?[a-g]\b|drop-tuned|baritone|7-string|8-string|low-tuned/i.test(all)) tips.push('The original guitar is tuned lower.');
  return { pickup, tip: tips.filter(Boolean).join(' ') };
}

// ---- Labels and names ----

/** Real web addresses only. The dataset also has leftovers such as "source: turn0search1". */
export function readSources(entry) {
  const list = Array.isArray(entry.sources) ? entry.sources : [];
  return [...new Set(list.map((s) => cleanText(s, 300).replace(/^https?:\/\//i, '')).filter((s) => /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?$/i.test(s)))];
}

const GENRES = [
  ['Metal', /metal|core\b|djent|deathcore/], ['Punk', /punk|emo\b|hardcore|ska/], ['Blues', /blues/], ['Jazz', /jazz|bossa|swing|bebop|fusion/],
  ['Funk, soul and reggae', /funk|soul|r&b|reggae|disco|ska/], ['Country and folk', /country|folk|americana|bluegrass|flamenco|acoustic/],
  ['Indie and alternative', /alternative|indie|grunge|shoegaze|britpop|post-|new wave|dream|garage|gothic|slacker|math/], ['Hard rock', /hard[ -]rock|glam|arena/],
  ['Rock', /rock|surf|psychedelic|progressive/], ['Pop', /pop|worship|gospel|electronic|dance/],
];
export const readGenre = (text) => GENRES.find(([, pattern]) => pattern.test(String(text).toLowerCase()))?.[0] ?? 'Other';

const num = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(10, Math.max(0, value)) : fallback);

/** Convert one entry. Throws when the entry cannot be used at all. */
export function convert(entry) {
  const song = cleanText(entry.song, 120);
  const artist = cleanText(entry.artist, 120);
  if (!song || !artist) throw new Error('entry has no song or artist');
  const gear = entry.original_gear ?? {};
  // Some amp texts also name the guitar, which must not count as an amp.
  const ampText = cleanText(gear.amp, 400).toLowerCase()
    .replace(/(fender|gibson)( \w+)? (acoustasonic|strat\w*|tele\w*|jazzmaster|jaguar|mustang|les paul|sg|es-\d+|explorer|rd artist)[^,;/]*/g, 'guitar');
  const guitar = cleanText(gear.guitar, 300);
  const set = entry.amp_settings ?? {};
  const type = ['clean', 'overdriven', 'distorted', 'bass'].includes(entry.tone_type) ? entry.tone_type : 'distorted';
  const gain = num(set.gain, type === 'clean' ? 2 : 6);
  // 19 bass parts are filed as clean or distorted. They are the entries without a reverb value.
  const bass = type === 'bass' || !Object.hasOwn(set, 'reverb');
  // A few "clean" entries have some gain; keep that as amp drive.
  const clean = type === 'clean' || (gain < 3 && !bass);
  const genre = readGenre(entry.genre);
  const pickupText = cleanText(entry.pickup, 200).toLowerCase();
  const acoustic = clean && (has(pickupText, /acoustic(?!-electric)|piezo|only option on martin/) && !/acoustasonic/.test(pickupText)
    || (has(ampText, /^(acoustic(?! 360)|none \(acoustic|unknown acoustic|likely direct-in or acoustic)/) && !/neck pickup|bridge pickup|single-coil|humbucker/.test(pickupText))
    || (!pickupText && has(guitar.toLowerCase(), /acoustic|nylon|classical|martin d/)));
  const solo = entry.part === 'solo';
  const effects = readEffects(entry);
  const cannot = effects.cannot.map((name) => (name === 'Fuzz pedal' ? clean ? 'Fuzz pedal. Nothing replaces it here, because this is the clean part.' : 'Fuzz pedal. The amp’s own drive or Precision Drive is used instead, so it is smoother.'
    : name === 'Wah pedal' ? 'Wah pedal. The Solo only has automatic wahs, so none is switched on.' : name === 'Separate EQ pedal' ? 'Separate EQ pedal. Only the amp’s own tone settings are used.' : name));
  effects.unmapped.forEach((name) => cannot.push(`“${name}” in the source was not understood`));

  // Amp and cabinet
  const { head, cab } = split(ampText);
  let family = bass ? 'bass' : pickFamily(head, gain, clean);
  if (!bass && ['clean', 'crunch'].includes(family) && familiesIn(ampText).length) family = pickFamily(ampText, gain, clean);
  const amp = bass ? 'Bass Amp' : acoustic ? 'Acoustic Amp' : pickAmp(family, gain, clean, genre);
  const blocks = {};
  const [start = 0, slope = 0, from = 0] = DRIVE[amp] ?? [];
  let drive = clamp(start + slope * (gain - from), 10, 72);

  // The drive block: needed on a clean amp, only a light push on a driven one.
  let pedal = null;
  if (!clean && !bass) {
    if (['American Clean', 'Jazz Sound'].includes(amp)) {
      pedal = { Drive: clamp(24 + (gain - 3) * 13, 20, 72), Bright: effects.fuzz ? 34 : 42, Level: 42 };
      drive = clamp(drive, 30, 46);
    } else if (effects.fuzz) pedal = { Drive: 45, Bright: 34, Level: 42 };
    else if (effects.drive && ['Yellow Tweed', 'UK Crunch', 'Vintage Drive'].includes(amp)) pedal = { Drive: 28, Bright: 42, Level: 44 };
    else if (effects.drive) pedal = { Drive: 12, Bright: 50, Level: 50 };
    // The drive block adds gain of its own, so take some off the amp.
    if (pedal && !['American Clean', 'Jazz Sound'].includes(amp)) drive = clamp(drive - pedal.Drive * 0.2, 10, 72);
  }
  if (clean && !bass && (effects.drive || effects.fuzz)) {
    if (gain >= 3 && !acoustic) pedal = { Drive: 16, Bright: 42, Level: 42 };
    else if (effects.drive) cannot.push('Left out: overdrive, because this is the clean part');
  }
  if (effects.touchWah) {
    if (pedal) cannot.push('Automatic wah together with drive. They share one block, and the drive matters more here.');
    else blocks.WAH = ['Touch-Wah', { Mix: 60, Sense: 55, Freq: 45, Res: 40 }];
  }
  if (pedal) blocks.WAH = ['Precision Drive', pedal];

  // Tone. The dataset's usual Treble is 6 to 7, which should land near the middle.
  const heavy = ['British Lead', 'American Gain Stack', 'US Metal'].includes(amp);
  const tone = {
    Bass: clamp(50 + (num(set.bass, 5) - 5) * 8, 28, 70),
    Mid: clamp(50 + (num(set.mid, 6) - 5) * 8, 28, 74),
    Treble: clamp(50 + (num(set.treble, 6.5) - 6) * 8 + (num(set.presence, 5.5) - 5.5) * 3, 28, heavy ? 60 : 68),
  };
  // On a clean amp the drive block makes the loudness, not the amp's own Drive.
  const volume = ['American Clean', 'Jazz Sound'].includes(amp) ? VOLUME[amp] - (pedal?.Drive ?? 0) * 0.6
    : VOLUME[amp] - Math.max(0, drive - start) * 0.25 - (pedal?.Drive ?? 0) * 0.14;
  if (amp === 'Acoustic Amp') blocks.AMP = [amp, { Notch: 8, Bass: tone.Bass, Mid: tone.Mid, Treble: clamp(tone.Treble - 26, 12, 40), Volume: VOLUME[amp] }];
  else blocks.AMP = [amp, { Drive: drive, ...tone, Volume: clamp(volume, 28, 84) }];
  blocks.AMP[1].Volume = Math.min(blocks.AMP[1].Volume, volumeLimit(blocks));
  if (bass) blocks.CAB = [has(ampText, /svt|8x10|ampeg/) ? 'A Bass 8x10' : 'M Bass 2x10', {}];
  else if (!acoustic) blocks.CAB = [amp === 'Jazz Sound' && !['vox', 'tweed'].includes(family) ? 'JC120 2x12' : pickCab(family, ampText, cab, clean), {}];

  // The rest of the chain
  if (effects.gate || (amp === 'US Metal' && gain >= 8)) blocks.GAT = ['Noise Gate', { Thresh: solo ? 22 : gain >= 8 ? 36 : 28 }];
  if (effects.compressor) blocks.COM = ['Compressor', { Thresh: 55, Ratio: 300, Attack: 65, Output: 48 }];
  if (effects.modulation.length) {
    const [name, values] = effects.modulation[0];
    blocks.MOD = [name, { ...values }];
    effects.modulation.slice(1).forEach(([other]) => cannot.push(`${MOD_NAMES[other]}. The Solo runs one modulation effect at a time.`));
  }
  if (effects.delay) {
    const spacious = /worship|ambient|dotted|long delay|delay & reverb/.test(`${entry.genre} ${ampText} ${(entry.effects ?? []).join(' ')}`.toLowerCase());
    blocks.DLY = [effects.delay, spacious ? { Time: 450, Fdbk: 34, Mix: 30 } : solo ? { Time: 420, Fdbk: 28, Mix: 22 } : { Time: 380, Fdbk: 20, Mix: 15 }];
  } else if (/slapback/.test(`${ampText} ${gear.notes}`.toLowerCase())) blocks.DLY = ['Analog Echo', { Time: 110, Fdbk: 8, Mix: 22 }];
  const reverb = Math.max(num(set.reverb, 0), effects.reverb ? 2 : 0);
  if (reverb >= 1) blocks.RVB = ['Reverb', { PreDelay: 24, Decay: clamp(26 + reverb * 5, 26, 66), Mix: clamp(6 + reverb * 5, 8, heavy ? 28 : 46) }];

  const sources = readSources(entry);
  const { pickup, tip } = readPickup(entry, { clean, acoustic, bass });
  const doubt = /unknown|not (?:well )?documented|not confirmed|undocumented|no direct|estimat|educated|likely|inferred/i.test(`${gear.amp} ${gear.notes}`);
  return {
    song, artist, genre, part: bass ? 'bass' : { riff: 'riff', solo: 'solo', clean: 'clean', distorted: 'heavy' }[entry.part] ?? 'main',
    kind: type === 'clean' ? 'clean' : 'driven', label: sources.length ? 'researched' : 'estimated', pickup, tip, cannot,
    gear: cleanText(gear.amp, 160), guitar: cleanText(guitar, 120), doubt, sources,
    page: /^https:\/\/guitartoneadapt\.com\/tone\/([\w%.-]+)\/$/.exec(String(entry.url))?.[1] ?? '',
    blocks: Object.fromEntries(['GAT', 'COM', 'WAH', 'AMP', 'CAB', 'MOD', 'DLY', 'RVB'].filter((k) => blocks[k]).map((k) => [k, blocks[k]])),
  };
}
