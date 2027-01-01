#!/usr/bin/env node
// Step 1 of 2 for the song tempos: look every song of the library up in
// MusicBrainz, and collect what AcousticBrainz measured for its recordings.
// Only this step uses the network, and it is run by hand, never by a build:
//
//   TEMPO_CACHE=/some/folder node tools/fetch_tempo_evidence.mjs
//
// Every answer is cached in TEMPO_CACHE, so running it again is free and it can
// be interrupted at any time. It writes tools/data/tempo-evidence.json.
// Step 2 is tools/make_tempos.mjs. See docs/song-tempos.md.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { gunzipSync, gzipSync } from 'node:zlib';
import { Library } from '../app/assets/www/core/library.js';
import { evidenceFor, searchTitle } from './tempo_rules.mjs';

const CACHE = process.env.TEMPO_CACHE;
if (!CACHE) throw new Error('Set TEMPO_CACHE to a folder outside the repository');
mkdirSync(CACHE, { recursive: true });
const AGENT = 'BandTone-tempo/0.3.0 ( https://github.com/lukemarshburn/bandtone )';
const MUSICBRAINZ = 'https://musicbrainz.org/ws/2/recording';
const ACOUSTICBRAINZ = 'https://acousticbrainz.org/api/v1';
const OFFLINE = process.env.TEMPO_CACHED_ONLY; // 'search': no new searches, 'all': no requests at all
const SUBMISSIONS = 4; // read at most this many submissions of one recording
const MOST = 20; // and of one song
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

const turns = {}; // one request at a time for each host
function inTurn(host, pause, call) {
  const mine = (turns[host] ?? Promise.resolve()).then(call);
  turns[host] = mine.catch(() => {}).then(() => sleep(pause));
  return mine;
}
/** One polite request: a pause between calls, a longer one after "busy", and never the same request twice. */
async function get(base, params, pause, keep = (data) => data) {
  const url = `${base}?${new URLSearchParams(params)}`;
  const file = join(CACHE, `${createHash('sha256').update(url).digest('hex')}.json.gz`);
  if (existsSync(file)) return JSON.parse(gunzipSync(readFileSync(file)));
  if (OFFLINE === 'all' || (OFFLINE === 'search' && base === MUSICBRAINZ)) throw new Error('not in the cache');
  const { host } = new URL(base);
  for (let attempt = 0; attempt < 60; attempt++) {
    const answer = await inTurn(host, pause, async () => {
      let response;
      try { response = await fetch(url, { headers: { 'user-agent': AGENT, accept: 'application/json' }, signal: AbortSignal.timeout(60000) }); } catch { return null; }
      if (response.ok) { try { return { data: keep(await response.json()) }; } catch { return null; } } // null: cut off, try again
      if (![429, 500, 502, 503, 504].includes(response.status)) throw new Error(`${response.status} for ${url}`);
      // Busy. Wait as long as the server asks, and longer each time; the next song has to wait too.
      await sleep(Math.max(1000 * (Number(response.headers.get('retry-after')) || 0), Math.min(5000, 1000 * (attempt + 1))));
      return null;
    });
    if (!answer) continue;
    writeFileSync(`${file}.part`, gzipSync(JSON.stringify(answer.data)));
    renameSync(`${file}.part`, file);
    return answer.data;
  }
  throw new Error(`No answer from ${host}`);
}

const quote = (text) => `"${text.replace(/["\\]/g, ' ')}"`;
const artistOf = (song) => song.artist.split(/,| & | feat/)[0];
const exact = (song) => `(recording:${quote(searchTitle(song.song))} AND artist:${quote(artistOf(song))})`;
// For missing apostrophes and other spellings.
const loose = (text) => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase().split(' ').map((w) => (w.length > 3 ? `${w}~1` : w)).join(' AND ');
const fuzzy = (song) => `(recording:(${loose(searchTitle(song.song))}) AND artist:(${loose(artistOf(song))}))`;

/** Recordings whose title and artist might fit some of these songs. tempo_rules.mjs decides which of them do. */
async function search(songs, clause) {
  const query = `(${songs.map(clause).join(' OR ')}) AND status:official AND NOT comment:live`;
  const found = [];
  for (let offset = 0; offset < 400; offset += 100) {
    const answer = await get(MUSICBRAINZ, { query, fmt: 'json', limit: '100', offset: String(offset) }, 1100);
    found.push(...answer.recordings);
    if (answer.count <= offset + 100) break;
  }
  return found;
}

const middle = (v) => (typeof v === 'object' ? v?.median : v);
/** Only what the next step needs from the large answers, also in the cache. */
function slim(data) {
  return Object.fromEntries(Object.entries(data).filter(([id]) => id !== 'mbid_mapping').map(([id, entries]) => [id, Object.fromEntries(Object.entries(entries).map(([n, { rhythm, tonal, metadata }]) => [n, {
    length: metadata?.audio_properties?.length, title: [metadata?.tags?.title].flat()[0], album: [metadata?.tags?.album].flat()[0], md5: metadata?.audio_properties?.md5_encoded,
    bpm: rhythm?.bpm, beats: rhythm?.beats_position, peak1: middle(rhythm?.bpm_histogram_first_peak_bpm), weight1: middle(rhythm?.bpm_histogram_first_peak_weight), peak2: middle(rhythm?.bpm_histogram_second_peak_bpm),
    key: tonal?.key_key, scale: tonal?.key_scale, strength: tonal?.key_strength, tuning: tonal?.tuning_frequency,
    chords: [tonal?.chords_key, tonal?.chords_scale], chordParts: tonal?.chords_histogram, pitches: tonal?.hpcp?.mean,
  }]))]));
}

async function measurements(ids) {
  if (!ids.length) return {};
  const counts = await get(`${ACOUSTICBRAINZ}/count`, { recording_ids: ids.join(';') }, 250);
  const wanted = ids.flatMap((id) => Array.from({ length: Math.min(counts[id]?.count ?? 0, SUBMISSIONS) }, (_, n) => ({ id, n }))).sort((a, b) => a.n - b.n).slice(0, MOST);
  const found = {};
  for (let at = 0; at < wanted.length; at += 10) {
    const data = await get(`${ACOUSTICBRAINZ}/low-level`, { recording_ids: wanted.slice(at, at + 10).map(({ id, n }) => `${id}:${n}`).join(';') }, 250, slim);
    for (const [id, entries] of Object.entries(data)) found[id] = { ...found[id], ...entries };
  }
  return found;
}

const library = new Library(JSON.parse(readFileSync(new URL('../app/assets/www/tones/library.json', import.meta.url))));
const songs = [...library.songs.values()];
const result = {};
let done = 0;
let failed = 0;
const batches = (list) => Array.from({ length: Math.ceil(list.length / 5) }, (_, i) => list.slice(i * 5, i * 5 + 5));
/** Searches are the slow part, so each one asks for five songs. Returns the songs that were not found. */
async function look(list, clause) {
  const missing = [];
  const waiting = batches(list);
  const worker = async () => {
    for (let batch = waiting.shift(); batch; batch = waiting.shift()) {
      try {
        const found = await search(batch, clause);
        for (const song of batch) {
          const picked = evidenceFor.pick(song, found);
          if (!picked.length) { missing.push(song); continue; }
          result[song.key] = evidenceFor.summary(picked, await measurements(picked.map((r) => r.id)));
          done += 1;
          if (done % 50 === 0) console.log(`${done} of ${songs.length}`);
        }
      } catch (error) { failed += 1; if (!OFFLINE) console.error(`${batch[0].key} and others: ${error.message}`); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return missing.sort((a, b) => (a.key < b.key ? -1 : 1));
}
const missing = await look(songs, exact);
console.log(`Not found at once: ${missing.length}`);
const never = await look(missing, fuzzy);
console.log(`Not found: ${never.length}`);

/**
 * Searches find at most a few hundred recordings, and the best known one may not
 * be among them. So songs without any measurement are looked up once more in
 * MusicBrainz's list of all recordings (CC0), when TEMPO_LIST names the folder
 * with its two unpacked CSV files. That list has no lengths and does not say what
 * is live: the audio files that were measured have to answer that.
 */
const squash = (text) => text.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
function cells(line) {
  const out = [];
  for (const m of line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)) out.push(m[1]?.replaceAll('""', '"') ?? m[2]);
  return out;
}
const linesOf = (name) => createInterface({ input: createReadStream(join(process.env.TEMPO_LIST, name)) });
async function lookInList(list) {
  const index = new Map();
  for (const song of list) {
    for (const artist of new Set([artistOf(song), artistOf(song).replace(/^the /i, ''), `The ${artistOf(song)}`].map(squash))) {
      const start = artist + squash(searchTitle(song.song));
      const key = start.slice(0, 5);
      index.set(key, [...(index.get(key) ?? []), { start, song }]);
    }
  }
  const songOf = new Map(); // recording id -> song
  for await (const line of linesOf('canonical_musicbrainz_data.csv')) {
    const end = line.lastIndexOf(',');
    const lookup = line.slice(line.lastIndexOf(',', end - 1) + 1, end);
    const starts = (index.get(lookup.slice(0, 5)) ?? []).filter(({ start }) => lookup.startsWith(start));
    if (!starts.length) continue;
    const [, , , credit, , release, id, name] = cells(line);
    for (const { song } of starts) if (evidenceFor.sameSong(song, name, credit, release)) songOf.set(id, song);
  }
  const ids = new Map([...songOf].map(([id, song]) => [id, song]));
  for await (const line of linesOf('canonical_recording_redirect.csv')) {
    const [id, main] = line.split(',');
    if (songOf.has(main)) ids.set(id, songOf.get(main));
  }
  for (const song of list) {
    const mine = [...ids].filter(([, s]) => s === song).map(([id]) => id).sort();
    const counts = {};
    for (let at = 0; at < mine.length; at += 25) Object.assign(counts, await get(`${ACOUSTICBRAINZ}/count`, { recording_ids: mine.slice(at, at + 25).join(';') }, 250));
    const best = mine.filter((id) => counts[id]?.count).sort((a, b) => counts[b].count - counts[a].count || (a < b ? -1 : 1)).slice(0, 25).map((id) => ({ id }));
    if (best.length) result[song.key] = evidenceFor.summary(best, await measurements(best.map((r) => r.id)));
  }
}
if (process.env.TEMPO_LIST) {
  const empty = songs.filter((s) => !result[s.key]?.tempo.length);
  await lookInList(empty);
  console.log(`In the list: ${empty.filter((s) => result[s.key]?.tempo.length).length} of ${empty.length}`);
  failed = 0;
}
const lines = Object.entries(result).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`);
writeFileSync(new URL('data/tempo-evidence.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`);
console.log(`Evidence for ${lines.length} songs${failed ? `; ${failed} searches failed, run it again` : ''}`);
if (failed) process.exitCode = 1;
