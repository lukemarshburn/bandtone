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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

const turns = {}; // one request at a time for MusicBrainz, three for AcousticBrainz
let next = 0;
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
  const lane = host === new URL(MUSICBRAINZ).host ? host : `${host} ${(next += 1) % 3}`;
  for (let attempt = 0; attempt < 60; attempt++) {
    const answer = await inTurn(lane, pause, async () => {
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

async function measurements(ids, known) {
  if (!ids.length) return {};
  const counts = known ?? await get(`${ACOUSTICBRAINZ}/count`, { recording_ids: ids.join(';') }, 250);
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
 * The first search for an often played song can return hundreds of live
 * recordings and miss the album version. So a song without any measurement gets
 * a search of its own, for official studio releases. Few requests: the counts of
 * all these songs are asked for together, and then only what was measured.
 */
const studio = (song) => `${exact(song)} AND primarytype:(album OR single OR ep) AND NOT secondarytype:live`;
async function lookAgain(list) {
  const again = [];
  for (const song of list) {
    try {
      const best = evidenceFor.pick(song, await search([song], studio));
      if (best.length) again.push({ song, best });
    } catch (error) { failed += 1; if (!OFFLINE) console.error(`${song.key}: ${error.message}`); }
  }
  const ids = [...new Set(again.flatMap(({ best }) => best.map((r) => r.id)))].sort();
  console.log(`Looking again: ${list.length} songs, ${ids.length} recordings`);
  const counts = {};
  await inParallel(Array.from({ length: Math.ceil(ids.length / 25) }, (_, i) => ids.slice(i * 25, i * 25 + 25)), async (part) => {
    Object.assign(counts, await get(`${ACOUSTICBRAINZ}/count`, { recording_ids: part.join(';') }, 250));
  });
  const measured = again.filter(({ best }) => best.some((r) => counts[r.id]?.count));
  console.log(`${measured.length} of them have measurements`);
  await inParallel(measured, async ({ song, best }) => { result[song.key] = evidenceFor.summary(best, await measurements(best.map((r) => r.id), counts)); });
}
async function inParallel(jobs, work) {
  const waiting = [...jobs];
  await Promise.all([1, 2, 3].map(async () => {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      try { await work(job); } catch (error) { failed += 1; if (!OFFLINE) console.error(error.message); }
    }
  }));
}
await lookAgain(songs.filter((s) => result[s.key] && !result[s.key].tempo.length));
const lines = Object.entries(result).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`);
writeFileSync(new URL('data/tempo-evidence.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`);
console.log(`Evidence for ${lines.length} songs${failed ? `; ${failed} searches failed, run it again` : ''}`);
if (failed) process.exitCode = 1;
