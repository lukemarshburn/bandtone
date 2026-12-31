// Effect model/parameter/bypass builders and reply matching (feature 0x3445).
import { concat, floatBytes, floatFrom, fromHex, integer, toHex } from './bytes.js';
import { CHANNEL } from './presets.js';

export const EFFECT_FEATURE = 0x3445;
export const UNKNOWN = 255; // The amp's "not included" byte.
export const modelIdOf = (slot) => `${slot.algorithm_id}:${slot.config_id}`;

export class Effects {
  constructor(catalog) {
    this.catalog = catalog;
    this.models = new Map(catalog.models.map((m) => [m.model_id, m]));
  }

  model(presetId, slotId, modelId) {
    integer(presetId, 1, 254, 'Preset ID');
    integer(slotId, 0, 7, 'Block');
    const model = this.models.get(modelId);
    if (!model) throw new Error('This app does not know that effect model');
    if (model.slot_id !== slotId) throw new Error('That model does not belong in this block');
    return model;
  }

  /** Check a complete reported slot and return its raw parameter bytes. */
  snapshot(slot, slotId, model) {
    if (!slot || slot.slot_id !== slotId || slot.algorithm_id !== model.algorithm_id || slot.config_id !== model.config_id) {
      throw new Error('The block no longer matches this change');
    }
    integer(slot.bypass_raw, 0, 1, 'Block on/off state');
    if (!Array.isArray(slot.parameters) || slot.parameter_count !== slot.parameters.length) {
      throw new Error('The block settings are incomplete');
    }
    const seen = new Set();
    return slot.parameters.map((p) => {
      const definition = model.parameters.find((d) => d.parameter_id === p.parameter_id);
      if (!definition || seen.has(p.parameter_id)) throw new Error('The block has an unknown or repeated setting');
      seen.add(p.parameter_id);
      const raw = fromHex(p.value_hex);
      if (raw.length !== 4 || floatFrom(raw) !== p.value) throw new Error('A block setting is inconsistent');
      if (p.value < definition.wire_min || p.value > definition.wire_max) throw new Error('A block setting is outside its range');
      return [p.parameter_id, raw];
    });
  }

  action(name, presetId, slotId, model, change, bypassRaw, values, expected) {
    return {
      action: name, command: 2, feature: EFFECT_FEATURE,
      value_hex: toHex(concat([
        [CHANNEL, presetId, change, slotId, model.algorithm_id, model.config_id, bypassRaw, values.length],
        ...values.map(([identifier, raw]) => concat([[identifier], raw])),
      ])),
      setting_write: true, response_feature: EFFECT_FEATURE,
      expected: { channel: CHANNEL, preset_id: presetId, slot_id: slotId, model_id: model.model_id, change, ...expected },
    };
  }

  setParameter(presetId, slot, parameterId, uiValue) {
    const model = this.model(presetId, slot.slot_id, modelIdOf(slot));
    const values = this.snapshot(slot, slot.slot_id, model);
    const definition = model.parameters.find((d) => d.parameter_id === parameterId);
    if (!definition || !values.some(([identifier]) => identifier === parameterId)) {
      throw new Error('This block does not have that setting');
    }
    integer(uiValue, definition.ui_min, definition.ui_max, definition.name ?? 'Value');
    const raw = floatBytes(uiValue * definition.wire_multiplier);
    return this.action('set_effect_parameter', presetId, slot.slot_id, model, 4, slot.bypass_raw, [[parameterId, raw]],
      { parameter_id: parameterId, value_hex: toHex(raw), bypass: slot.bypass_raw });
  }

  setModel(presetId, slotId, currentModelId, targetModelId) {
    const current = this.model(presetId, slotId, currentModelId);
    const target = this.model(presetId, slotId, targetModelId);
    if (current === target) throw new Error('That model is already selected');
    return this.action('set_effect_model', presetId, slotId, target, current.model_change_code, UNKNOWN, [], {});
  }

  setBypass(presetId, slot, active) {
    if (typeof active !== 'boolean') throw new Error('Choose on or off');
    const model = this.model(presetId, slot.slot_id, modelIdOf(slot));
    const bypass = active ? 0 : 1;
    const values = this.snapshot(slot, slot.slot_id, model);
    if (slot.bypass_raw === bypass) throw new Error(`This block is already ${active ? 'on' : 'off'}`);
    return this.action('set_effect_bypass', presetId, slot.slot_id, model, 1, bypass, values, { bypass });
  }

  /** Does this 0x3445 value report exactly what `action` asked for? */
  matchReply(action, valueHex) {
    let raw;
    try { raw = fromHex(valueHex); } catch { return false; }
    if (raw.length < 8) return false;
    const [channel, presetId, change, slotId, algorithm, config, bypass, count] = raw;
    if (raw.length !== 8 + count * 5 || change > 4 || ![0, 1, UNKNOWN].includes(bypass)) return false;
    const expected = action.expected;
    if (channel !== expected.channel || presetId !== expected.preset_id || slotId !== expected.slot_id) return false;
    const model = this.models.get(expected.model_id);
    const values = new Map();
    for (let at = 8; at < raw.length; at += 5) {
      const definition = model.parameters.find((d) => d.parameter_id === raw[at]);
      const number = floatFrom(raw, at + 1);
      if (values.has(raw[at]) || !definition || !Number.isFinite(number)
          || number < definition.wire_min || number > definition.wire_max) return false;
      values.set(raw[at], toHex(raw.subarray(at + 1, at + 5)));
    }
    const sameModel = algorithm === model.algorithm_id && config === model.config_id;
    switch (action.action) {
      case 'set_effect_parameter':
        return change === 4 && sameModel && [expected.bypass, UNKNOWN].includes(bypass)
          && values.size === 1 && values.get(expected.parameter_id) === expected.value_hex;
      case 'set_effect_model':
        return [0, expected.change].includes(change) && sameModel;
      case 'set_effect_bypass':
        return [0, 1].includes(change) && bypass === expected.bypass
          && (sameModel || (change === 1 && algorithm === UNKNOWN && config === UNKNOWN));
      default: return false;
    }
  }
}

/** Fold one device report into a copy of the slot that is being shown. */
export function mergeReport(slot, change, report) {
  const next = structuredClone(slot);
  const modelChanged = ['algorithm_id', 'config_id'].some((f) => report[f] !== UNKNOWN && report[f] !== slot[f]);
  for (const field of ['algorithm_id', 'config_id']) if (report[field] !== UNKNOWN) next[field] = report[field];
  // After a model change the old on/off state proves nothing. If the amp does
  // not say, show it as unknown instead of assuming.
  if (report.bypass_raw !== UNKNOWN || modelChanged) next.bypass_raw = report.bypass_raw;
  if (change === 0 || modelChanged) next.parameters = structuredClone(report.parameters);
  else {
    const values = new Map(report.parameters.map((p) => [p.parameter_id, p]));
    next.parameters = next.parameters.map((p) => structuredClone(values.get(p.parameter_id) ?? p));
  }
  next.parameter_count = next.parameters.length;
  return next;
}
