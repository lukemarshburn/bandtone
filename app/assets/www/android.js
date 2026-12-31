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
