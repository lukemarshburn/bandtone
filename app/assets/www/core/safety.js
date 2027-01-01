// Second, independent check on every outgoing packet. It repeats the limits that
// the builders already apply, so a mistake elsewhere cannot send a delete,
// reset, firmware, loop-discard or raw command. Solo (channel 1) only.
import { floatFrom, fromHex, u16, utf8Decode } from './bytes.js';

const GETS = new Set([
  0x3440, 0x3000, 0x3001, 0x3002, 0x3040, 0x3041, 0x3042, 0x3101, 0x3102, 0x3103, 0x3104, 0x3107,
  0x3140, 0x3143, 0x3145, 0x3146, 0x3147, 0x3148, 0x314A, 0x314B,
]);
const BARS = [1, 2, 4, 8, 12, 16, 24, 32];
const idOk = (n) => n >= 1 && n <= 254;

const QUERIES = {
  0x3441: [0x3442, (v) => v.length === 1 && v[0] === 1],
  0x3443: [0x3444, (v) => v.length === 1 && idOk(v[0])],
  0x3400: [0x3401, (v) => v.length === 1 && v[0] === 1],
  0x3405: [0x3406, (v) => v.length === 2 && v[0] === 1 && v[1] <= 4],
};

const one = (test) => (v) => v.length === 1 && test(v[0]);
const WRITES = {
  0x3442: (v) => v.length === 2 && v[0] === 1 && idOk(v[1]),
  0x3446: (v) => {
    if (v.length < 6 || v[0] !== 1 || ![3, 4, 9].includes(v[1]) || !idOk(v[2]) || v[3] !== 255 || v.length !== 6 + v[5]) return false;
    utf8Decode(v.subarray(6));
    return v[1] === 9 || v[2] >= 51;
  },
  0x3445: (v) => {
    if (v.length < 8 || v[0] !== 1 || !idOk(v[1]) || v[2] < 1 || v[2] > 4 || v[3] > 7 || v[4] > 30 || v[5] > 11
        || v.length !== 8 + v[7] * 5) return false;
    if (v[2] === 4 && (v[7] !== 1 || v[6] > 1)) return false;
    if (v[2] === 1 && v[6] > 1) return false;
    if ((v[2] === 2 || v[2] === 3) && (v[7] !== 0 || v[6] !== 255)) return false;
    for (let at = 8; at < v.length; at += 5) {
      const n = floatFrom(v, at + 1);
      if (!(n >= 0 && n <= 1000)) return false;
    }
    return true;
  },
  0x3000: one((n) => n <= 1), 0x3040: one((n) => n <= 1), 0x3107: one((n) => n <= 1),
  0x3001: one((n) => n >= 30 && n <= 240), 0x3041: one((n) => n >= 30 && n <= 240),
  0x3002: one((n) => n >= 4 && n <= 15), 0x3042: one((n) => n <= 3),
  0x3101: one((n) => n <= 6), 0x3102: one((n) => n <= 3), 0x3104: one((n) => n <= 39),
  0x3103: (v) => v.length === 2 && u16(v, 0) >= 4200 && u16(v, 0) <= 4600,
  0x3145: one((n) => n <= 3), 0x3140: one((n) => n <= 1), 0x3147: one((n) => BARS.includes(n)),
  0x3406: (v) => v.length === 3 && v[0] === 1 && [1, 2].includes(v[1]) && v[2] <= 32,
};

// Only for core/tuner.js, which closes what it opens: the amp is muted while its
// tuner page is open. Page 1 is the tuner; 2 means that the app uses it, 0 nobody.
const TUNER = {
  gets: new Set([0x3100]),
  queries: { 0x3803: [0x3804, one((n) => n === 1)] },
  writes: { 0x3100: one((n) => n <= 1), 0x3804: (v) => v.length === 2 && v[0] === 1 && (v[1] === 0 || v[1] === 2) },
};

export function assertAllowed(request, { tuner = false } = {}) {
  const extra = tuner ? TUNER : { gets: new Set(), queries: {}, writes: {} };
  let ok = false;
  try {
    const value = fromHex(request.value_hex);
    if (request.command === 1) {
      ok = !request.setting_write && value.length === 0 && (GETS.has(request.feature) || extra.gets.has(request.feature)) && request.response_feature === request.feature;
    } else if (request.command === 2 && !request.setting_write) {
      const [reply, test] = QUERIES[request.feature] ?? extra.queries[request.feature] ?? [];
      ok = !!test && request.response_feature === reply && test(value);
    } else if (request.command === 2) {
      ok = request.response_feature === request.feature && !!(WRITES[request.feature] ?? extra.writes[request.feature])?.(value);
    }
  } catch { ok = false; }
  if (!ok) throw new Error('This request is not allowed. Nothing was sent.');
}
