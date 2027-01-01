// Protocol 4 framing: header, status/TLV layout, fragments. No feature meaning.
//   identifier:u16 | command:u16 | packet_count:u8 | packet_index:u8 | length:u16
import { concat, fromHex, integer, le16, toHex, u16 } from './bytes.js';

const MAX_FRAGMENTS = 32;
const MAX_PAYLOAD = 8192;
const STALE_STREAM_MS = 5000;

export function decodeHeader(raw) {
  if (raw.length < 8) throw new Error('truncated Protocol 4 header');
  const identifier = u16(raw, 0);
  if (identifier !== 0xDD00 && identifier !== 0xDD01) throw new Error('unrecognized frame identifier');
  const count = raw[4];
  const index = raw[5];
  if (count === 0 || index >= count) throw new Error('invalid fragment count/index');
  if (raw.length !== u16(raw, 6) + 8) throw new Error('frame payload length mismatch');
  return { command: u16(raw, 2), count, index, forwarded: identifier === 0xDD01, payload: raw.subarray(8) };
}

/** Split a complete command 1 or 3 payload into its status and features. */
export function decodeFeatures(payload) {
  if (payload.length < 2) throw new Error('missing response status');
  const status = u16(payload, 0);
  if (status !== 0) return { status, features: [] };
  const features = [];
  let pos = 2;
  while (pos < payload.length) {
    if (pos + 4 > payload.length) throw new Error('truncated feature header');
    const feature = u16(payload, pos);
    const length = u16(payload, pos + 2);
    pos += 4;
    if (pos + length > payload.length) throw new Error('truncated feature value');
    features.push({ feature, value_hex: toHex(payload.subarray(pos, pos + length)) });
    pos += length;
  }
  return { status, features };
}

/** Build the single packet for a request made by one of the named builders. */
export function packetFor(request) {
  if (typeof request.action !== 'string' || !request.action.trim()) throw new Error('request action must be text');
  integer(request.command, 1, 2, 'command');
  integer(request.feature, 0, 65535, 'feature');
  integer(request.response_feature, 0, 65535, 'response_feature');
  if (typeof request.setting_write !== 'boolean') throw new Error('setting_write must be true or false');
  const value = fromHex(request.value_hex ?? '');
  let payload;
  if (request.command === 1) {
    if (value.length || request.setting_write) throw new Error('a GET cannot contain a value or a setting');
    payload = Uint8Array.from(le16(request.feature));
  } else {
    if (value.length > MAX_PAYLOAD - 4) throw new Error('request is too large');
    payload = concat([le16(request.feature), le16(value.length), value]);
  }
  return concat([[0x00, 0xDD, ...le16(request.command), 1, 0, ...le16(payload.length)], payload]);
}

/**
 * Turns raw notifications into complete messages.
 *
 * push() returns null while a message is incomplete or not for us, otherwise
 * {kind:'ack'}, {kind:'values', command, features} or {kind:'error', message}.
 * `startedAt` is the sequence number of the message's first packet, so a reply
 * that began before a request was sent is never taken as its answer.
 *
 * Each command has its own fragment stream: an unsolicited command 3 frame can
 * arrive in the middle of the three-part command 1 preset list.
 */
export class Reassembler {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.sequence = 0;
    this.streams = new Map();
  }

  push(raw) {
    this.sequence += 1;
    let frame;
    try { frame = decodeHeader(raw); } catch (error) { return this.fail(error.message); }
    // Forwarded and unknown commands can never prove anything about our request.
    if (frame.forwarded || ![1, 2, 3].includes(frame.command)) return null;
    if (frame.count > MAX_FRAGMENTS || frame.payload.length > MAX_PAYLOAD) {
      return this.fail('response exceeds the size limit', frame.command);
    }
    let stream = this.streams.get(frame.command);
    if (stream && this.now() - stream.at > STALE_STREAM_MS) {
      this.streams.delete(frame.command);
      stream = undefined;
    }
    if (frame.count === 1) {
      // A complete notification may interrupt a fragmented one safely. For the
      // other commands it means that the stream itself is broken.
      if (stream && frame.command !== 3) return this.fail('a reply interrupted a fragmented reply', frame.command);
      return this.finish(frame.command, frame.payload, this.sequence);
    }
    if (!stream) {
      if (frame.index !== 0) return this.fail('a fragmented reply did not start at its first part');
      this.streams.set(frame.command, {
        count: frame.count, parts: [frame.payload.slice()], size: frame.payload.length,
        startedAt: this.sequence, at: this.now(),
      });
      return null;
    }
    if (frame.count !== stream.count || frame.index !== stream.parts.length) {
      return this.fail('a reply part was missing, repeated or out of order', frame.command);
    }
    stream.size += frame.payload.length;
    if (stream.size > MAX_PAYLOAD) return this.fail('response exceeds the size limit', frame.command);
    stream.parts.push(frame.payload.slice());
    stream.at = this.now();
    if (stream.parts.length < stream.count) return null;
    this.streams.delete(frame.command);
    return this.finish(frame.command, concat(stream.parts), stream.startedAt);
  }

  fail(message, command) {
    if (command !== undefined) this.streams.delete(command);
    return { kind: 'error', message, startedAt: this.sequence };
  }

  finish(command, payload, startedAt) {
    if (command === 2) {
      if (payload.length !== 2 || payload[0] || payload[1]) {
        return { kind: 'error', message: 'the amp refused the request', refused: true, startedAt };
      }
      return { kind: 'ack', startedAt };
    }
    try {
      const { status, features } = decodeFeatures(payload);
      if (status !== 0) return { kind: 'error', message: `the amp returned error status ${status}`, refused: true, startedAt };
      return { kind: 'values', command, features, startedAt };
    } catch (error) {
      return { kind: 'error', message: error.message, startedAt };
    }
  }

  /** True while a reply that began after `sequence` is still arriving. */
  incompleteSince(sequence) {
    return [...this.streams.values()].some((s) => s.startedAt > sequence);
  }
}
