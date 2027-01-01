// A short technical record of the last tuner attempt, kept in memory only, for
// finding out what an amp supports. Only frames about the tuner are written out.
// Anything else, such as a preset with its name, is noted by number and length.
import { decodeFeatures, decodeHeader } from './protocol.js';
import { fromHex, toHex, u16 } from './bytes.js';

const HEARTBEAT = 0x0002;
const STREAM = 0x3106;
const isTuner = (feature) => (feature >= 0x3100 && feature <= 0x310F) || feature === 0x3803 || feature === 0x3804;
const MAX_LINES = 160;
const FIRST = 12; // measurements that are written out from the start, and from the end
const LAST = 12;
const name = (feature) => `0x${feature.toString(16).toUpperCase().padStart(4, '0')}`;
const list = (features) => features.map(({ feature, value_hex }) => (isTuner(feature) ? `${name(feature)}=${value_hex || '(empty)'}`
  : feature === HEARTBEAT ? 'heartbeat' : `${name(feature)} (${value_hex.length / 2} bytes, not shown)`)).join(' ');

/** One line of text for a packet in either direction. */
export function describePacket(hex) {
  let raw;
  try { raw = fromHex(hex); } catch { return 'unreadable'; }
  const about = `command ${raw.length > 3 ? u16(raw, 2) : '?'}, ${raw.length} bytes`;
  try {
    const { command, count, index, payload } = decodeHeader(raw);
    if (count > 1) return `${about}, part ${index + 1} of ${count}, not shown`;
    if (command === 2 && payload.length === 2) return `answer to a command: ${toHex(payload)}`;
    if (command === 3 || (command === 1 && payload.length > 2)) {
      const { status, features } = decodeFeatures(payload);
      return status ? `command ${command}, error status ${status}` : `command ${command} ${list(features)}`;
    }
    if (command === 1) return `read ${name(u16(payload, 0))}`;
    if (command === 2 || command === 4) return `command ${command} ${list([{ feature: u16(payload, 0), value_hex: toHex(payload.subarray(4)) }])}`;
    return `${about}, not shown`;
  } catch {
    // A damaged frame is worth seeing, but only if it is about the tuner.
    return raw.length >= 12 && raw.length <= 40 && raw[4] === 1 && isTuner(u16(raw, 10)) ? `damaged: ${toHex(raw)}` : `damaged, ${about}, not shown`;
  }
}

export class TunerLog {
  constructor(now) { this.now = now; this.clear(); }

  clear() { this.lines = []; this.started = null; this.active = false; this.beats = 0; this.frames = 0; this.last = []; }

  begin(title) { this.clear(); this.started = this.now(); this.resume(title); }
  /** Go on with the last attempt, if there was one. */
  resume(title) { if (this.started === null) { this.begin(title); return; } this.active = true; this.note(title); }
  end() { this.active = false; }

  stamp(text) { return `${String(Math.round(this.now() - this.started)).padStart(6)} ms  ${text}`; }

  note(text) {
    if (!this.active) return;
    if (this.lines.length >= MAX_LINES) this.lines.splice(MAX_LINES / 2, 1); // the start and the end matter most
    this.lines.push(this.stamp(text));
  }

  packet(arrow, hex) {
    const text = describePacket(hex);
    if (text.endsWith('heartbeat') && (this.beats += 1) > 4) return;
    this.note(`${arrow} ${text}`);
  }

  sent(hex) { if (this.active) this.packet('>', hex); }

  received(hex) {
    if (!this.active) return;
    if (parseInt(hex.slice(22, 24) + hex.slice(20, 22), 16) !== STREAM) { this.packet('<', hex); return; }
    this.frames += 1;
    if (this.frames <= FIRST) this.note(`< ${describePacket(hex)}`);
    else this.last = [...this.last, this.stamp(`< ${describePacket(hex)}`)].slice(-LAST);
  }

  /** `about` is the app's version and the like. */
  text(about) {
    if (this.started === null) return '';
    return [about, ...this.lines, ...(this.last.length ? ['The last measurements:', ...this.last] : []), `${this.frames} measurements and ${this.beats} heartbeat packets in total`].join('\n');
  }
}
