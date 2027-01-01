// What the phone remembers about songs: favourites, recent tones, imported
// tones, and which presets on the amp hold a kept tone. Stored text may be old
// or damaged, so every field is checked when it is read.
import { readShared, shareText } from './tones.js';

const LIMITS = { favourites: 500, recent: 8, imported: 100 };
const isText = (value) => typeof value === 'string' && value.length > 0 && value.length < 400;
const parse = (store) => { try { const data = JSON.parse(store.load() ?? '{}'); return data && typeof data === 'object' ? data : {}; } catch { return {}; } };

/** `store` has load() -> text or null, and save(text), which throws on failure. */
export class Songbook {
  constructor(store = { load: () => null, save: () => {} }, effects = null) {
    this.store = store;
    const data = parse(store);
    this.favourites = (Array.isArray(data.favourites) ? data.favourites : []).filter(isText).slice(0, LIMITS.favourites);
    this.recent = (Array.isArray(data.recent) ? data.recent : []).filter(isText).slice(0, LIMITS.recent);
    this.imported = (Array.isArray(data.imported) ? data.imported : []).slice(0, LIMITS.imported).flatMap((entry) => {
      try { return isText(entry.id) ? [{ id: entry.id, ...readShared(effects, entry.text).tone }] : []; } catch { return []; }
    });
  }

  save(changes) {
    const next = { favourites: this.favourites, recent: this.recent, imported: this.imported, ...changes };
    this.store.save(JSON.stringify({ ...next, imported: next.imported.map((tone) => ({ id: tone.id, text: shareText(tone) })) }));
    Object.assign(this, next);
  }

  isFavourite(key) { return this.favourites.includes(key); }
  toggleFavourite(key) {
    this.save({ favourites: this.isFavourite(key) ? this.favourites.filter((k) => k !== key) : [key, ...this.favourites].slice(0, LIMITS.favourites) });
  }

  used(key) { if (this.recent[0] !== key) this.save({ recent: [key, ...this.recent.filter((k) => k !== key)].slice(0, LIMITS.recent) }); }

  import(tone) {
    if (this.imported.length >= LIMITS.imported) throw new Error('You already have 100 imported tones. Remove one first.');
    const number = Math.max(0, ...this.imported.map((t) => Number(/^import-(\d+)$/.exec(t.id)?.[1] ?? 0))) + 1;
    const added = { id: `import-${number}`, ...tone };
    this.save({ imported: [added, ...this.imported] });
    return added;
  }

  removeImport(id) { this.save({ imported: this.imported.filter((t) => t.id !== id) }); }
}

/** Kept tones, by preset ID. The preset's name is stored too: IDs can be used again for another preset. */
export class KeptTones {
  constructor(store = { load: () => null, save: () => {} }) {
    this.store = store;
    this.presets = {};
    for (const [id, kept] of Object.entries(parse(store))) {
      if (/^\d{1,3}$/.test(id) && isText(kept?.tone) && isText(kept?.key) && isText(kept?.name)) this.presets[Number(id)] = { tone: kept.tone, key: kept.key, name: kept.name };
    }
  }

  set(presetId, kept) {
    const next = { ...this.presets };
    if (kept) next[presetId] = kept; else delete next[presetId];
    this.store.save(JSON.stringify(next));
    this.presets = next;
  }

  renamed(presetId, name) { if (this.presets[presetId]) this.set(presetId, { ...this.presets[presetId], name }); }

  /** The kept tones that are really on this amp now, in the amp's order. */
  on(inventory) {
    return inventory.flatMap((preset) => {
      const kept = this.presets[preset.preset_id];
      return kept && kept.name.trim() === preset.name.trim() ? [{ ...kept, preset_id: preset.preset_id }] : [];
    });
  }
}
