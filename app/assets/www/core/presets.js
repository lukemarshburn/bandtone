// Preset inventory, selection, details, and preset operation builders.
import { concat, floatFrom, fromHex, integer, toHex, utf8Decode, utf8Encode } from './bytes.js';

export const CHANNEL = 1; // The Solo's only guitar channel.
export const FIRST_USER_ID = 51;
const OPERATIONS = { rename: 3, save_user_preset: 4, save_as: 9 };

export const readInventory = () => ({
  action: 'read_presets', command: 1, feature: 0x3440, value_hex: '', setting_write: false, response_feature: 0x3440,
});
export const readSelection = () => ({
  action: 'read_selection', command: 2, feature: 0x3441, value_hex: toHex([CHANNEL]), setting_write: false,
  response_feature: 0x3442,
});
export const readDetails = (presetId) => ({
  action: 'read_preset_details', command: 2, feature: 0x3443,
  value_hex: toHex([integer(presetId, 1, 254, 'Preset ID')]), setting_write: false, response_feature: 0x3444,
});

/** Repeated id, genre, UTF-8 length, name. */
export function parseInventory(value) {
  const records = [];
  let pos = 0;
  while (pos < value.length) {
    if (pos + 3 > value.length) throw new Error('truncated preset entry header');
    const [preset_id, genre, length] = value.subarray(pos, pos + 3);
    pos += 3;
    if (pos + length > value.length) throw new Error('truncated preset name');
    records.push({ preset_id, genre, name: utf8Decode(value.subarray(pos, pos + length)) });
    pos += length;
  }
  return records;
}

export function parseSelection(value) {
  if (value.length !== 2) throw new Error('preset selection must be exactly two bytes');
  return { channel: value[0], preset_id: value[1] };
}

export function parseSlot(value, start) {
  let pos = start;
  if (value.length - pos < 5) throw new Error('truncated preset slot header');
  const [slot_id, algorithm_id, config_id, bypass_raw, parameter_count] = value.subarray(pos, pos + 5);
  pos += 5;
  if (value.length - pos < parameter_count * 5) throw new Error('truncated preset slot parameters');
  const parameters = [];
  for (let i = 0; i < parameter_count; i++) {
    const number = floatFrom(value, pos + 1);
    if (!Number.isFinite(number)) throw new Error('non-finite preset parameter value');
    parameters.push({ parameter_id: value[pos], value: number, value_hex: toHex(value.subarray(pos + 1, pos + 5)) });
    pos += 5;
  }
  return [{ slot_id, algorithm_id, config_id, bypass_raw, parameter_count, parameters }, pos];
}

export function parsePresetInfo(value) {
  if (value.length < 4) throw new Error('truncated preset detail header');
  const [preset_id, genre, name_length] = value;
  let pos = 3 + name_length;
  if (pos >= value.length) throw new Error('truncated preset name or missing slot count');
  const name = utf8Decode(value.subarray(3, pos));
  const slot_count = value[pos++];
  if (value.length - pos < slot_count * 5) throw new Error('truncated preset slots');
  const slots = [];
  for (let i = 0; i < slot_count; i++) {
    const [slot, next] = parseSlot(value, pos);
    slots.push(slot);
    pos = next;
  }
  if (pos !== value.length) throw new Error('unexpected trailing bytes after preset slots');
  return { preset_id, genre, name, slot_count, slots };
}

const id = (value, label) => integer(value, 0, 254, label);

function nameBytes(name) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Give the preset a name');
  const encoded = utf8Encode(name);
  if (encoded.length > 255) throw new Error('That name is too long for the amp');
  return encoded;
}

const descriptor = (action, feature, value) => ({
  action, command: 2, feature, value_hex: toHex(value), setting_write: true, response_feature: feature,
});

export const select = (presetId) => descriptor('select', 0x3442, [CHANNEL, id(presetId, 'Preset ID')]);

function operation(action, sourceId, name, genre) {
  id(sourceId, 'Preset ID');
  if (action !== 'save_as' && sourceId < FIRST_USER_ID) {
    throw new Error('Factory presets cannot be changed. Use Save as new preset.');
  }
  const encoded = name === undefined ? [] : nameBytes(name);
  const genreByte = genre === undefined ? 255 : id(genre, 'Genre');
  return descriptor(action, 0x3446,
    concat([[CHANNEL, OPERATIONS[action], sourceId, 255, genreByte, encoded.length], encoded]));
}

export const saveAs = (sourceId, name, genre) => { nameBytes(name); id(genre, 'Genre'); return operation('save_as', sourceId, name, genre); };
export const rename = (presetId, name) => { nameBytes(name); return operation('rename', presetId, name); };
export const saveUserPreset = (presetId) => operation('save_user_preset', presetId);

function fields(raw) {
  if (raw.length < 6 || raw.length !== 6 + raw[5]) throw new Error('operation reply length does not match its name');
  const optional = (n) => (n === 255 ? null : n);
  return {
    channel: raw[0], operation: raw[1], source_id: optional(raw[2]), new_preset_id: optional(raw[3]),
    genre: optional(raw[4]), name: utf8Decode(raw.subarray(6)),
  };
}

/**
 * Match a 0x3446 report to the request that caused it. Only a creation may omit
 * its source, and it must return an ID that was not in the earlier inventory.
 */
export function parseOperationResponse(valueHex, request, existingIds) {
  if (!(request.action in OPERATIONS)) throw new Error('not a preset operation');
  const wanted = fields(fromHex(request.value_hex));
  const report = fields(fromHex(valueHex));
  const creating = request.action === 'save_as';
  const prior = new Set(existingIds);
  if (report.channel !== wanted.channel) throw new Error('operation reply has a different channel');
  if (report.operation !== wanted.operation) throw new Error('operation reply is for another operation');
  if (report.source_id === null) {
    if (!creating || !prior.has(wanted.source_id)) throw new Error('operation reply omitted its source');
  } else if (report.source_id !== wanted.source_id) throw new Error('operation reply has a different source');
  if (request.action !== 'save_user_preset' && report.name !== wanted.name) throw new Error('operation reply has a different name');
  if (creating) {
    if (report.genre !== wanted.genre) throw new Error('operation reply has a different genre');
    if (report.new_preset_id === null || report.new_preset_id === wanted.source_id) throw new Error('no new preset ID was returned');
    if (prior.has(report.new_preset_id)) throw new Error('the returned preset ID was already in use');
  }
  return { action: request.action, ...report };
}
