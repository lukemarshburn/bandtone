// Byte helpers shared by the protocol code. No DOM use.
export function toHex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out.toUpperCase();
}

export function fromHex(text) {
  if (typeof text !== 'string' || text.length % 2 || !/^[0-9A-Fa-f]*$/.test(text)) {
    throw new Error('invalid hexadecimal');
  }
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.substr(i * 2, 2), 16);
  return out;
}

export const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
export const le16 = (n) => [n & 255, n >> 8];

export function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function floatFrom(bytes, at = 0) {
  return new DataView(bytes.buffer, bytes.byteOffset + at, 4).getFloat32(0, true);
}

export function floatBytes(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setFloat32(0, value, true);
  return out;
}

// Strict: reject invalid UTF-8 instead of showing replacement characters, and
// keep a leading BOM so that the name's length still matches.
export function utf8Decode(bytes) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

export function utf8Encode(text) {
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)) {
    throw new Error('text is not valid Unicode');
  }
  return new TextEncoder().encode(text);
}

export function integer(value, low, high, label) {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new Error(`${label} must be a whole number from ${low} to ${high}`);
  }
  return value;
}
