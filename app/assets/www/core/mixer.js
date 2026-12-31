// Guitar channel volume. The Solo never answers the master volume query, so
// there is deliberately no master control. Levels are raw steps, not percent.
import { fromHex, integer, toHex } from './bytes.js';
import { decodeResponse } from './onboard.js';
import { CHANNEL } from './presets.js';

export const MAX_VOLUME = 32;
const ALLOWED_INPUTS = [1, 2]; // mic or guitar on the Solo's one jack

/** Both arguments are the values that the amp reported just now. */
export function buildVolume(level, inputHex, currentHex) {
  integer(level, 0, MAX_VOLUME, 'Volume');
  const input = decodeResponse(0x3401, fromHex(inputHex));
  if (input.channel !== CHANNEL) throw new Error('The amp reported a different input');
  if (!input.plugged) throw new Error('Nothing is plugged into the amp. Plug in your guitar first.');
  if (!ALLOWED_INPUTS.includes(input.input_type)) throw new Error('The amp did not recognise what is plugged in');
  const current = decodeResponse(0x3406, fromHex(currentHex));
  if (current.channel !== CHANNEL || current.input_type !== input.input_type) {
    throw new Error('The volume reading does not match the input');
  }
  if (current.value > MAX_VOLUME) throw new Error('The amp reported a volume outside 0 to 32. Nothing was sent.');
  return {
    action: 'set_channel_volume', command: 2, feature: 0x3406,
    value_hex: toHex([CHANNEL, input.input_type, level]), setting_write: true, response_feature: 0x3406,
  };
}
