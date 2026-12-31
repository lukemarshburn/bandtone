import { readFileSync } from 'node:fs';
import { Effects } from '../app/assets/www/core/effects.js';
import { Link } from '../app/assets/www/core/link.js';
import { Panel } from '../app/assets/www/core/panel.js';
import { PickupNotes } from '../app/assets/www/core/pickups.js';
import { SimulatedAmp } from '../app/assets/www/core/sim.js';

export const effects = new Effects(JSON.parse(readFileSync(new URL('../app/assets/www/core/effect_catalog.json', import.meta.url))));
export const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url)));
export const attempt = (call) => { try { return call(); } catch { return { error: true }; } };

export const FAST = { reply: 120, afterProblem: 25, afterMismatch: 40, ackGrace: 20, settle: 5, echoQuiet: 5 };

/** A panel connected to a simulated amp, with short timeouts. */
export function connect({ timing = {}, store, heartbeat = 0, plugged } = {}) {
  const amp = new SimulatedAmp(effects, { latency: 0, heartbeat, plugged });
  const link = new Link(amp, { timing: { ...FAST, ...timing } });
  amp.deliver = (hex) => link.receive(hex);
  const pickups = new PickupNotes(store);
  const panel = new Panel(effects, pickups);
  const notices = [];
  panel.onNotice = (text) => notices.push(text);
  panel.attach(link, { demo: false, pickups });
  return { amp, link, panel, notices, state: () => panel.snapshot() };
}

const READS = new Set([0x3441, 0x3443, 0x3400, 0x3405]);
/** Only the packets that could change something on the amp. */
export const writes = (amp) => amp.received.filter((hex) => {
  const feature = parseInt(hex.slice(18, 20) + hex.slice(16, 18), 16);
  return hex.slice(4, 8) === '0200' && !READS.has(feature);
});
export const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
