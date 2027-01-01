// Setlists: ordered songs that point at presets saved on the amp. They live on
// this phone; nothing here can change a preset. An entry keeps the preset's ID
// and name, because the amp can give an old ID to a new preset.
import { cleanKey } from './keys.js';
import { cleanBpm } from './tempo.js';
import { cleanText } from './tones.js';

const VERSION = 1;
const SHARE = { format: 'bandtone-setlist', version: 1 };
const LIMIT = { lists: 50, entries: 150, name: 60, title: 80, note: 80, shared: 60000 };
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
const whole = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

function readEntry(raw, id) {
  const title = cleanText(raw?.title, LIMIT.title);
  if (!title) return null;
  const preset_name = typeof raw.preset_name === 'string' ? raw.preset_name.slice(0, 255) : '';
  const entry = { id, preset_id: whole(raw.preset_id, 254) ? raw.preset_id : 0, preset_name, title, note: cleanText(raw.note, LIMIT.note) };
  // Optional, and missing in setlists from before 0.3.0. Without them the song's own are used.
  const tempo = cleanBpm(raw.tempo);
  const key = cleanKey(raw.key);
  if (tempo) entry.tempo = tempo;
  if (key) entry.key = key;
  return entry;
}

/** `store` has load() -> text or null, and save(text), which throws on failure. */
export class Setlists {
  constructor(store = { load: () => null, save: () => {} }) {
    this.store = store;
    this.lists = [];
    this.place = null; // { list, entry }: the last song that the amp confirmed in play mode
    this.nextId = 1;
    let data = null;
    try { data = JSON.parse(store.load() ?? 'null'); } catch { /* Damaged text counts as empty. */ }
    // Never overwrite what a newer version of the app has stored.
    this.locked = whole(data?.version, 1e6) && data.version > VERSION;
    if (data?.version !== VERSION) return;
    const used = new Set();
    const newId = (value) => {
      if (!whole(value, 1e9) || value === 0 || used.has(value)) return null;
      used.add(value);
      return value;
    };
    for (const raw of list(data.lists, LIMIT.lists)) {
      const name = cleanText(raw?.name, LIMIT.name);
      const id = newId(raw?.id);
      if (!name || !id) continue;
      const entries = list(raw.entries, LIMIT.entries).flatMap((e) => {
        const entryId = newId(e?.id);
        const entry = entryId && readEntry(e, entryId);
        return entry ? [entry] : [];
      });
      this.lists.push({ id, name, entries, ...(raw.follow === true && { follow: true }) });
    }
    this.nextId = Math.max(0, ...used) + 1;
    if (this.entry(data.place?.list, data.place?.entry)) this.place = { list: data.place.list, entry: data.place.entry };
  }

  get(id) { return this.lists.find((l) => l.id === id); }
  entry(listId, entryId) { return this.get(listId)?.entries.find((e) => e.id === entryId); }

  /** Change a copy, store it, and only then use it. */
  change(edit) {
    if (this.locked) throw new Error('Your setlists were made with a newer version of the app. Update the app to change them.');
    const next = { lists: structuredClone(this.lists), place: this.place, nextId: this.nextId };
    const result = edit(next);
    const { place } = next;
    if (place && !next.lists.find((l) => l.id === place.list)?.entries.some((e) => e.id === place.entry)) next.place = null;
    this.store.save(JSON.stringify({ version: VERSION, lists: next.lists, place: next.place }));
    Object.assign(this, next);
    return result;
  }

  create(name, entries = [], follow = false) {
    const clean = cleanText(name, LIMIT.name);
    if (!clean) throw new Error('Type a name first.');
    return this.change((next) => {
      if (next.lists.length >= LIMIT.lists) throw new Error(`You can have ${LIMIT.lists} setlists. Delete one first.`);
      const made = { id: next.nextId++, name: clean, entries: entries.map((e) => ({ ...e, id: next.nextId++ })), ...(follow && { follow: true }) };
      next.lists.push(made);
      return made.id;
    });
  }

  rename(id, name) {
    const clean = cleanText(name, LIMIT.name);
    if (!clean) throw new Error('Type a name first.');
    this.change((next) => { next.lists.find((l) => l.id === id).name = clean; });
  }

  duplicate(id) {
    const source = this.get(id);
    return this.create(`${source.name.slice(0, LIMIT.name - 5)} copy`, source.entries, source.follow);
  }

  /** Whether the metronome takes the tempo of each song in play mode. Off unless the player turns it on. */
  setFollow(id, on) { this.change((next) => { const list = next.lists.find((l) => l.id === id); if (on) list.follow = true; else delete list.follow; }); }

  remove(id) { this.change((next) => { next.lists = next.lists.filter((l) => l.id !== id); }); }

  add(id, preset, title = preset.name) {
    return this.change((next) => {
      const { entries } = next.lists.find((l) => l.id === id);
      if (entries.length >= LIMIT.entries) throw new Error(`A setlist can have ${LIMIT.entries} songs.`);
      const entry = readEntry({ preset_id: preset.preset_id, preset_name: preset.name, title: cleanText(title, LIMIT.title) || 'Unnamed preset', note: '' }, next.nextId++);
      entries.push(entry);
      return entry.id;
    });
  }

  /** A tempo of null takes the entry's own tempo away, so the song's is used again. */
  edit(id, entryId, { title, note, preset, tempo }) {
    this.change((next) => {
      const entry = next.lists.find((l) => l.id === id).entries.find((e) => e.id === entryId);
      if (title !== undefined) entry.title = cleanText(title, LIMIT.title) || entry.title;
      if (note !== undefined) entry.note = cleanText(note, LIMIT.note);
      if (tempo !== undefined) { const bpm = cleanBpm(tempo); if (bpm) entry.tempo = bpm; else delete entry.tempo; }
      if (preset) Object.assign(entry, { preset_id: preset.preset_id, preset_name: preset.name });
    });
  }

  removeEntry(id, entryId) {
    this.change((next) => {
      const from = next.lists.find((l) => l.id === id);
      from.entries = from.entries.filter((e) => e.id !== entryId);
    });
  }

  /** Move a song one place up (-1) or down (1). */
  move(id, entryId, by) {
    const { entries } = this.get(id);
    const from = entries.findIndex((e) => e.id === entryId);
    const to = from + by;
    if (from < 0 || to < 0 || to >= entries.length) return;
    this.change((next) => {
      const copy = next.lists.find((l) => l.id === id).entries;
      [copy[from], copy[to]] = [copy[to], copy[from]];
    });
  }

  setPlace(listId, entryId) { this.change((next) => { next.place = { list: listId, entry: entryId }; }); }

  /** The preset was renamed from this app, so its entries still mean the same sound. */
  presetRenamed(presetId, before, after) {
    const same = (e) => e.preset_id === presetId && e.preset_name.trim() === before.trim();
    if (!this.lists.some((l) => l.entries.some(same))) return;
    this.change((next) => { for (const l of next.lists) for (const e of l.entries) if (same(e)) e.preset_name = after; });
  }

  // ---- Sharing. Presets are not included: they are only on the amp. ----

  /** `facts(entry)` may add { tempo, key } that the player has corrected. */
  share(id, pickups, facts = () => ({})) {
    const { name, entries } = this.get(id);
    const data = { ...SHARE, name, entries: entries.map((e) => ({ title: e.title, note: e.note, preset_name: e.preset_name, pickup: pickups[e.preset_id], ...facts(e), ...(e.tempo && { tempo: e.tempo }), ...(e.key && { key: e.key }) })) };
    return `${name}: a setlist for BandTone. Copy this whole message and import it in the app. The sounds are not included.\n\n${JSON.stringify(data)}`;
  }

  /** Untrusted data. A song is linked only when exactly one preset on the amp has its name. */
  import(data, inventory) {
    if (data.version !== SHARE.version) throw new Error('This setlist was made with a newer version of the app');
    const entries = list(data.entries, LIMIT.entries).flatMap((raw) => {
      const entry = readEntry(raw, 0);
      if (!entry) return [];
      const name = entry.preset_name.trim();
      const matches = inventory.filter((p) => name && p.name.trim() === name);
      entry.preset_id = matches.length === 1 ? matches[0].preset_id : 0;
      return [entry];
    });
    return this.create(data.name, entries);
  }
}

/** Find the shared data in a message, or throw an error that can be shown. */
export function readMessage(text) {
  const none = 'No tone or setlist was found in this text. Copy the whole message.';
  if (typeof text !== 'string' || text.length > LIMIT.shared) throw new Error('This text is too long');
  let data;
  try { data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw new Error(none); }
  if (typeof data?.format !== 'string') throw new Error(none);
  return data;
}
export const isSetlist = (data) => data.format === SHARE.format;

/** 'ok' only when the amp still has that ID with that name. Anything else must not be loaded. */
export function statusOf(entry, inventory) {
  const preset = inventory.find((p) => p.preset_id === entry.preset_id);
  if (!preset) return 'gone';
  return preset.name.trim() === entry.preset_name.trim() ? 'ok' : 'renamed';
}

const TOO_SOON = 350; // ms; the second half of a double tap

/**
 * Play mode: which song is on the amp, which one is being loaded, what went
 * wrong. `load(entry)` resolves when the amp has confirmed the preset. A failed
 * switch is never repeated here; the player taps again.
 */
export class Player {
  constructor({ setlists, listId, inventory, load, onChange = () => {}, now = () => performance.now() }) {
    Object.assign(this, { setlists, listId, inventory, load, onChange, now });
    this.current = null;
    this.pending = null;
    this.failed = null;
    this.lastTap = -Infinity;
  }

  get entries() { return this.setlists.get(this.listId)?.entries ?? []; }

  /** The nearest playable song before (-1) or after (1) the current one, and how many were skipped. */
  neighbour(by) {
    const { entries } = this;
    const from = entries.findIndex((e) => e.id === this.current);
    if (from < 0 && by < 0) return { entry: null, skipped: 0 };
    let skipped = 0;
    for (let at = from + by; at >= 0 && at < entries.length; at += by) {
      if (statusOf(entries[at], this.inventory()) === 'ok') return { entry: entries[at], skipped };
      skipped += 1;
    }
    return { entry: null, skipped };
  }

  async go(entryId) {
    const at = this.now();
    if (this.pending || at - this.lastTap < TOO_SOON) return false;
    const entry = this.entries.find((e) => e.id === entryId);
    if (!entry) return false;
    this.lastTap = at;
    if (statusOf(entry, this.inventory()) !== 'ok') {
      this.failed = { entry: entryId, message: 'Its preset is missing or has another name. Choose the preset again in the setlist.' };
      this.onChange();
      return false;
    }
    this.pending = entryId;
    this.failed = null;
    this.onChange();
    try {
      await this.load(entry);
      this.current = entryId;
      // Not being able to remember the place must not look like a failed switch.
      try { this.setlists.setPlace(this.listId, entryId); } catch { /* The song itself is loaded. */ }
      return true;
    } catch (error) {
      this.failed = { entry: entryId, message: error.uncertain ? 'The amp did not confirm it. Tap the song to try again.' : error.message };
      return false;
    } finally {
      this.pending = null;
      this.onChange();
    }
  }
}
