// Which pickups of an S-style guitar suit each preset. Kept on this phone only: the amp has no
// field for it and cannot move the guitar's switch.
export const PICKUPS = [
  { position: 1, name: 'Bridge', on: ['bridge'] },
  { position: 2, name: 'Bridge + middle', on: ['bridge', 'middle'] },
  { position: 3, name: 'Middle', on: ['middle'] },
  { position: 4, name: 'Middle + neck', on: ['middle', 'neck'] },
  { position: 5, name: 'Neck', on: ['neck'] },
];

/** `store` has load() -> text or null, and save(text), which throws on failure. */
export class PickupNotes {
  constructor(store = { load: () => null, save: () => {} }) {
    this.store = store;
    this.positions = {};
    try {
      for (const [id, position] of Object.entries(JSON.parse(store.load() ?? '{}') ?? {})) {
        if (/^\d+$/.test(id) && PICKUPS.some((p) => p.position === position)) this.positions[Number(id)] = position;
      }
    } catch { this.positions = {}; }
  }

  set(presetId, position) {
    if (!Number.isInteger(presetId) || presetId < 1 || presetId > 254) throw new Error('Unknown preset');
    if (position !== null && !PICKUPS.some((p) => p.position === position)) throw new Error('Pickup position must be 1 to 5');
    const updated = { ...this.positions };
    if (position === null) delete updated[presetId]; else updated[presetId] = position;
    this.store.save(JSON.stringify(updated));
    this.positions = updated;
  }

  /** A new preset starts with its source's choice, replacing any left by a deleted preset. */
  copy(sourceId, newId) { this.set(newId, this.positions[sourceId] ?? null); }
}
