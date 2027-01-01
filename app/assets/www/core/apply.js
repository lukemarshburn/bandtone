// Works out how to get from the amp's live settings to a wanted tone, one write
// at a time. It holds no state: after every write the amp's own report is
// compared again, so settings that are already right are skipped, and new values
// or an off state after a model change are noticed.
import { modelIdOf, UNKNOWN } from './effects.js';
import { SLOTS } from './tones.js';

// Raising one of these can make the sound louder, so they go down first and up last.
const LOUD = ['Drive', 'Mix', 'Fdbk', 'Output', 'Level', 'Volume'];
const [WAH, AMP] = ['WAH', 'AMP'].map((key) => SLOTS.indexOf(key));
// The amp is set before anything that feeds it, and the drive block comes last.
const ORDER = ['CAB', 'GAT', 'COM', 'MOD', 'DLY', 'RVB', 'WAH'].map((key) => SLOTS.indexOf(key));

function wrongValues(slot, target) {
  return target.values.flatMap((wanted) => {
    const now = slot.parameters.find((p) => p.parameter_id === wanted.id);
    if (!now) throw new Error(`The amp did not send the ${wanted.name} setting of ${target.model.name}.`);
    if (now.value_hex === wanted.hex) return [];
    const definition = target.model.parameters.find((p) => p.parameter_id === wanted.id);
    const raises = wanted.value * definition.wire_multiplier > now.value;
    const loud = LOUD.indexOf(wanted.name) + 1;
    return [{ ...wanted, raises, rank: loud ? (raises ? loud : -loud) : 0 }];
  }).sort((a, b) => a.rank - b.rank);
}

function blockStep(slot, target, { holdVolume = false } = {}) {
  const step = (kind, detail, text) => ({ kind, slot_id: target.slot_id, ...detail, key: `${target.slot_id} ${kind} ${text}` });
  const active = (on) => step('active', { active: on }, on);
  if (!target.model) return slot.bypass_raw === 1 ? null : active(false);
  if (modelIdOf(slot) !== target.model.model_id) return step('model', { model_id: target.model.model_id }, target.model.model_id);
  // Settings need a known on/off state. Off is the quiet choice until they are right.
  if (slot.bypass_raw === UNKNOWN) return active(false);
  const wrong = wrongValues(slot, target).filter((w) => !(holdVolume && w.name === 'Volume' && w.raises))[0];
  if (wrong) return step('set', { parameter_id: wrong.id, value: wrong.value }, `${wrong.id}=${wrong.value}`);
  return slot.bypass_raw === 0 ? null : active(true);
}

/**
 * The next write, or null when everything matches:
 * 1. turn the amp's Volume down if it has to go down
 * 2. switch off blocks that the tone does not use, the drive block first
 * 3. the amp: model, lower Volume, other settings, on
 * 4. the other blocks, the drive block last
 * 5. turn the amp's Volume up if it has to go up
 */
export function nextStep(live, targets) {
  const slot = (id) => {
    const found = live.slots.find((s) => s.slot_id === id);
    if (!found) throw new Error('This preset does not have all of the blocks that the tone needs.');
    return found;
  };
  const target = (id) => targets.find((t) => t.slot_id === id);
  const amp = target(AMP);
  if (amp?.model && modelIdOf(slot(AMP)) === amp.model.model_id && slot(AMP).bypass_raw !== UNKNOWN) {
    const volume = wrongValues(slot(AMP), amp).find((w) => w.name === 'Volume' && !w.raises);
    if (volume) return blockStep(slot(AMP), { ...amp, values: [volume] });
  }
  for (const id of [WAH, ...ORDER]) {
    if (target(id) && !target(id).model && blockStep(slot(id), target(id))) return blockStep(slot(id), target(id));
  }
  if (amp) { const step = blockStep(slot(AMP), amp, { holdVolume: true }); if (step) return step; }
  for (const id of ORDER) { const step = target(id) && blockStep(slot(id), target(id)); if (step) return step; }
  return amp ? blockStep(slot(AMP), amp) : null;
}

/** How many writes are still needed. An estimate while models are still to change. */
export function stepsLeft(live, targets) {
  return targets.reduce((sum, target) => {
    const slot = live.slots.find((s) => s.slot_id === target.slot_id);
    if (!slot) return sum;
    if (!target.model) return sum + Number(slot.bypass_raw !== 1);
    if (modelIdOf(slot) !== target.model.model_id) return sum + 2 + target.values.length;
    return sum + wrongValues(slot, target).length + Number(slot.bypass_raw !== 0);
  }, 0);
}

/** Blocks where the amp's settings are not what the tone asked for. */
export function differences(live, targets) {
  return targets.filter((target) => {
    const slot = live.slots.find((s) => s.slot_id === target.slot_id);
    return !slot || !!blockStep(slot, target);
  }).map((target) => target.key);
}
