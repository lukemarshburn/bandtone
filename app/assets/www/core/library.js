// The bundled song tones: grouping into songs, and a search that forgives
// accents, punctuation, "the" and small typing mistakes. No screen code.
import { cleanText } from './tones.js';

const LETTERS = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

/** Lower case, no accents, no punctuation, single spaces. */
export function plain(text) {
  return String(text).toLowerCase().replace(/[ßæœøłđðþı]/g, (c) => LETTERS[c]).normalize('NFKD').replace(/\p{M}+/gu, '')
    .replace(/['’‘`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const VERSION = /\s*[([]([^)\]]*\b(?:live|remaster(?:ed)?|remix|mix|edit|version|instrumental|gira|deluxe|session)\b[^)\]]*)[)\]]/gi;
/** "Lithium (Live In Amsterdam)" is a version of "Lithium". */
export function splitVersion(title) {
  const versions = [];
  const name = title.replace(VERSION, (_, text) => { versions.push(text.trim()); return ''; }).trim();
  return name ? { name, version: versions.join(', ') } : { name: title, version: '' };
}

/** The same song and artist give the same key, also when they are spelled a little differently. */
export function songKey(song, artist) {
  const who = plain(artist).replace(/^the /, '').replace(/ and (?:the|his) .*$| the revolution$| experience$| double trouble$/, '').replace(/^derek the dominos$/, 'derek');
  return `${plain(splitVersion(song).name)}|${who}`;
}

// Best first: made by hand or checked, then researched, then estimated.
const RANK = { hand: 0, ear: 0, imported: 1, researched: 2, estimated: 3 };
const PART_RANK = ['main', 'riff', 'rhythm', 'clean', 'heavy', 'solo', 'bass'];

const words = (text) => text.split(' ').filter(Boolean);
const SKIP = new Set(['the', 'a', 'an', 'and', 'n', 'of']);

/** Typing mistakes between two words (one swap of neighbours counts once), up to `limit`. */
export function typos(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > limit) return limit + 1;
    [before, last] = [last, row];
  }
  return last[b.length];
}

export class Library {
  constructor(tones) {
    this.songs = new Map();
    this.addAll(tones);
  }

  addAll(tones) {
    const touched = new Set();
    for (const tone of tones) {
      const key = songKey(tone.song, tone.artist);
      const { name, version } = splitVersion(tone.song);
      if (!this.songs.has(key)) this.songs.set(key, { key, song: name, artist: tone.artist, genre: tone.genre, tones: [] });
      this.songs.get(key).tones.push({ ...tone, key, version });
      touched.add(this.songs.get(key));
    }
    for (const song of touched) this.finish(song);
    this.artists = null;
  }

  /** Imported tones can be removed again. */
  remove(id) {
    for (const song of this.songs.values()) {
      const at = song.tones.findIndex((t) => t.id === id);
      if (at < 0) continue;
      song.tones.splice(at, 1);
      if (song.tones.length) this.finish(song); else this.songs.delete(song.key);
      this.artists = null;
      return;
    }
  }

  finish(song) {
    // Array.sort is stable, so the order never depends on anything but the data.
    song.tones.sort((a, b) => RANK[a.label] - RANK[b.label] || Number(!!a.version) - Number(!!b.version) || PART_RANK.indexOf(a.part) - PART_RANK.indexOf(b.part));
    Object.assign(song, { song: splitVersion(song.tones[0].song).name, artist: song.tones[0].artist });
    const title = plain(song.song);
    const artist = plain(song.artist);
    song.find = { title, artist, titleWords: words(title), artistWords: words(artist), joined: [title, artist].map((t) => t.replaceAll(' ', '')) };
  }

  get(key) { return this.songs.get(key); }
  /** The song with exactly this title, or null when there is none or more than one. */
  only(title) {
    const wanted = plain(splitVersion(String(title)).name);
    const found = wanted ? [...this.songs.values()].filter((s) => s.find.title === wanted) : [];
    return found.length === 1 ? found[0] : null;
  }
  tone(id) { for (const song of this.songs.values()) { const tone = song.tones.find((t) => t.id === id); if (tone) return tone; } return null; }

  search(text, limit = 40) {
    const query = plain(cleanText(text, 80));
    if (!query) return [];
    const wanted = words(query).filter((w) => !SKIP.has(w));
    if (!wanted.length) wanted.push(...words(query));
    const run = (fuzzy) => [...this.songs.values()].map((song) => ({ song, score: score(song, query, wanted, fuzzy) })).filter((r) => r.score > 0);
    let found = run(false);
    // Only look for typing mistakes when the text as typed finds little.
    if (found.length < 3) {
      const exact = new Set(found.map((r) => r.song));
      found = found.concat(run(true).filter((r) => !exact.has(r.song)).map((r) => ({ ...r, score: r.score - 100 })));
    }
    return found.sort((a, b) => b.score - a.score || (a.song.find.title < b.song.find.title ? -1 : 1)).slice(0, limit).map((r) => r.song);
  }

  byArtist() {
    if (!this.artists) {
      const groups = new Map();
      for (const song of this.songs.values()) {
        const key = song.key.split('|')[1];
        if (!groups.has(key)) groups.set(key, { key, name: song.artist, songs: [] });
        groups.get(key).songs.push(song);
      }
      for (const group of groups.values()) group.songs.sort(byTitle);
      this.artists = [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
    }
    return this.artists;
  }

  genres() {
    const counts = new Map();
    for (const { genre } of this.songs.values()) counts.set(genre, (counts.get(genre) ?? 0) + 1);
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => Number(a.name === 'Other') - Number(b.name === 'Other') || b.count - a.count);
  }

  inGenre(name) { return [...this.songs.values()].filter((s) => s.genre === name).sort(byTitle); }
}

const byTitle = (a, b) => (a.find.title < b.find.title ? -1 : a.find.title > b.find.title ? 1 : 0);

/** 0 when any word of the search is missing. */
function score({ find }, query, wanted, fuzzy) {
  const joined = query.replaceAll(' ', '');
  let total = 0;
  if (find.title === query || find.joined[0] === joined) total += 60;
  else if (find.artist === query || find.joined[1] === joined) total += 50;
  else if (joined.length >= 3 && (find.joined[0].startsWith(joined) || find.joined[1].startsWith(joined))) total += 30;
  const all = [...find.titleWords, ...find.artistWords];
  for (const word of wanted) {
    let best = 0;
    for (const other of all) {
      if (other === word) best = Math.max(best, 10);
      else if (other.startsWith(word)) best = Math.max(best, 7);
      else if (word.length >= 4 && other.includes(word)) best = Math.max(best, 3);
      else if (fuzzy && word.length >= (wanted.length > 1 ? 3 : 4)) {
        const limit = word.length >= 8 ? 2 : 1;
        // Compare with the start of the word too, so it works before typing ends.
        if (Math.min(typos(word, other, limit), typos(word, other.slice(0, word.length), limit)) <= limit) best = Math.max(best, 2);
      }
    }
    if (!best) return total >= 30 ? total : 0;
    total += best;
  }
  return total;
}

/** Choices inside a song need different names, such as "Riff" and "Riff (live)". */
export function toneNames(song, parts) {
  const seen = new Map();
  return song.tones.map((tone) => {
    const plainPart = tone.kind === 'clean' && tone.part === 'riff' && song.tones.some((t) => t.part === 'riff' && t.kind !== 'clean') ? 'Clean riff' : parts[tone.part];
    const live = /live/i.test(tone.version) ? ' (live)' : tone.version ? ' (other version)' : '';
    const name = tone.label === 'imported' ? `${plainPart} (imported)` : song.tones[0].label === 'hand' && tone.label !== 'hand' ? `${plainPart} (converted)` : `${plainPart}${live}`;
    seen.set(name, (seen.get(name) ?? 0) + 1);
    return seen.get(name) > 1 ? `${name} ${seen.get(name)}` : name;
  });
}
