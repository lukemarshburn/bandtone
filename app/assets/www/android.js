// The small bridge to the Android side (AppBridge in MainActivity.java).
// Without it, for example in a desktop browser, only the demo is available.
const bridge = window.AmpNative;
const waiting = new Map();
let nextWrite = 1;

export const available = !!bridge;
export const version = bridge?.version() ?? 'preview';
export const connect = () => bridge.connect();
export const choose = (id) => bridge.choose(id);
export const disconnect = () => bridge?.disconnect();
export const fix = (what) => bridge.fix(what); // 'settings' or 'bluetooth'

export const notes = bridge
  ? { load: () => bridge.loadNotes(), save: (text) => { if (!bridge.saveNotes(text)) throw new Error('Could not store the pickup choice'); } }
  : { load: () => localStorage.getItem('pickups'), save: (text) => localStorage.setItem('pickups', text) };

/** Small texts on this phone: 'songs' (favourites, recent, imported), 'kept' (which presets hold a song), 'setlists', 'facts' (corrected tempos and keys). */
export const store = (name) => (bridge
  ? { load: () => bridge.loadNote(name), save: (text) => { if (!bridge.saveNote(name, text)) throw new Error('Could not store this'); } }
  : { load: () => localStorage.getItem(name), save: (text) => localStorage.setItem(name, text) });
export const share = (text) => bridge.share(text);
export const keepAwake = (on) => bridge?.keepAwake(on); // the screen, in play mode
/** A short touch signal: 'tick' for an accepted tap, 'confirm' or 'reject' for the amp's answer. */
export const haptic = (kind) => bridge?.haptic?.(kind);
/** Put text on the clipboard. */
export const copy = async (text) => { if (bridge?.copy) bridge.copy(text); else await navigator.clipboard.writeText(text); };
export const openFile = () => bridge.openFile(); // answered by a 'file' event
/** Opens a page in the phone's browser. Android only accepts guitarscale.org. */
export const openExternal = (url) => (bridge ? bridge.openExternal(url) : window.open(url, '_blank', 'noopener'));

/** The transport that core/link.js expects. mtu is what Android negotiated. */
export function transport(mtu) {
  return {
    maxWrite: mtu - 3,
    send: (hex) => new Promise((resolve, reject) => {
      const id = nextWrite++;
      waiting.set(id, { resolve, reject });
      bridge.write(id, hex);
    }),
  };
}

export function writeFinished({ id, ok, message }) {
  const entry = waiting.get(id);
  waiting.delete(id);
  if (ok) entry?.resolve(); else entry?.reject(new Error(message || 'write failed'));
}

export function failPendingWrites() {
  for (const { reject } of waiting.values()) reject(new Error('disconnected'));
  waiting.clear();
}
