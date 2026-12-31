// The JS builders and decoders against recorded results of the Python original.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromHex, toHex } from '../app/assets/www/core/bytes.js';
import { Link } from '../app/assets/www/core/link.js';
import * as looper from '../app/assets/www/core/looper.js';
import { buildVolume } from '../app/assets/www/core/mixer.js';
import * as onboard from '../app/assets/www/core/onboard.js';
import * as presets from '../app/assets/www/core/presets.js';
import { packetFor } from '../app/assets/www/core/protocol.js';
import { assertAllowed } from '../app/assets/www/core/safety.js';
import { attempt, effects, FAST, fixture } from './support.js';

/** Compare every case; returns how many succeeded and failed in both ports. */
function compare(t, cases, build) {
  let accepted = 0;
  for (const item of cases) {
    const request = attempt(() => build(item));
    if (item.error) { assert.ok(request.error, `should refuse ${JSON.stringify(item)}`); continue; }
    assert.deepEqual(request, item.request);
    assert.equal(toHex(packetFor(request)), item.packet);
    accepted += 1;
  }
  t.diagnostic(`${cases.length} cases, ${accepted} packets identical, ${cases.length - accepted} refused by both`);
  assert.ok(accepted > 0);
  return accepted;
}

test('effect parameters, bypass and models give identical packets', (t) => {
  const cases = fixture('effects');
  compare(t, cases, (c) => {
    if (c.kind === 'parameter') return effects.setParameter(c.preset, c.slot, c.parameter, c.value);
    if (c.kind === 'bypass') return effects.setBypass(c.preset, c.slot, c.active);
    return effects.setModel(c.preset, c.slot_id, c.from, c.to);
  });
  // Nothing in the catalogue was skipped.
  const accepted = cases.filter((c) => !c.error);
  for (const model of effects.catalog.models) {
    const expected = (c) => c.request.expected.model_id === model.model_id;
    for (const p of model.parameters) {
      assert.ok(accepted.some((c) => c.kind === 'parameter' && expected(c) && c.parameter === p.parameter_id));
    }
    assert.equal(accepted.filter((c) => c.kind === 'bypass' && expected(c)).length, 2);
    const siblings = effects.catalog.models.filter((m) => m.slot_id === model.slot_id).length;
    assert.equal(accepted.filter((c) => c.kind === 'model' && expected(c)).length, siblings - 1);
  }
});

test('effect replies are accepted and rejected alike', (t) => {
  let count = 0;
  for (const { request, matches, rejects } of fixture('effect_replies')) {
    for (const raw of matches) assert.equal(effects.matchReply(request, raw), true, raw);
    for (const raw of rejects) assert.equal(effects.matchReply(request, raw), false, raw);
    count += matches.length + rejects.length;
  }
  t.diagnostic(`${count} replies`);
});

test('preset builders give identical packets', (t) => {
  // The original refuses to rename factory presets one level higher up.
  const cases = fixture('preset_builders').map((c) => (c.kind === 'rename' && c.id < 51 ? { ...c, error: true } : c));
  compare(t, cases, (c) => {
    if (c.kind === 'select') return presets.select(c.id);
    if (c.kind === 'save') return presets.saveUserPreset(c.id);
    if (c.kind === 'rename') return presets.rename(c.id, c.name);
    return presets.saveAs(c.id, c.name, c.genre);
  });
});

test('preset operation replies are parsed alike', () => {
  for (const c of fixture('operation_replies')) {
    if (c.request.action === 'rename' && parseInt(c.request.value_hex.slice(4, 6), 16) < 51) continue;
    const { requested_source_id, ...expected } = c.result;
    assert.deepEqual(attempt(() => presets.parseOperationResponse(c.reply, c.request, c.ids)), expected);
  }
});

test('preset list and details decode alike', () => {
  for (const c of fixture('inventory')) assert.deepEqual(attempt(() => presets.parseInventory(fromHex(c.value))), c.result);
  for (const c of fixture('details')) assert.deepEqual(attempt(() => presets.parsePresetInfo(fromHex(c.value))), c.result);
});

test('read queries match the packets confirmed on the Solo', () => {
  const queries = fixture('queries');
  assert.equal(toHex(packetFor(presets.readInventory())), queries.inventory);
  assert.equal(toHex(packetFor(presets.readSelection())), queries.selection);
  assert.equal(toHex(packetFor(presets.readDetails(52))), queries.detail_52);
  assert.equal(queries.inventory, '00DD0100010002004034');
  assert.equal(queries.selection, '00DD0200010005004134010001');
});

test('practice tool requests give identical packets', (t) => {
  compare(t, fixture('tools'), (c) => (c.kind === 'read' ? onboard.buildRead(c.control, c.input) : onboard.buildSet(c.control, c.value)));
});

test('practice tool replies decode alike', () => {
  for (const c of fixture('tool_replies')) {
    assert.deepEqual(attempt(() => onboard.decodeResponse(c.feature, fromHex(c.value))), c.result, `${c.feature} ${c.value}`);
  }
});

test('guitar volume guards give identical packets', (t) => {
  compare(t, fixture('volume'), (c) => buildVolume(c.level, c.input, c.current));
});

test('looper guards give identical packets', (t) => {
  compare(t, fixture('looper'), (c) => {
    if (c.kind === 'start') return looper.buildRecordingStart(c.state);
    if (c.kind === 'stop') return looper.buildRecordingStop(c.state);
    return looper.buildBars(c.bars, c.state);
  });
});

test('whole exchanges reach the same verdict', async () => {
  for (const c of fixture('exchanges')) {
    const link = new Link({ maxWrite: 509, send: async () => { c.frames.forEach((hex) => link.receive(hex)); } }, { timing: FAST });
    const result = await link.exchange(c.request, (raw) => raw === c.wanted);
    assert.equal(result.verified, c.verified, c.label);
  }
});

test('the final packet check allows every packet that the builders make', () => {
  for (const name of ['effects', 'preset_builders', 'volume', 'looper', 'tools']) {
    for (const c of fixture(name)) {
      if (c.error || c.id === 0 || (c.kind === 'rename' && c.id < 51)) continue;
      if (c.control === 'tuner_enabled') continue; // deliberately not offered
      if (c.kind === 'read' && c.input === 'other') continue;
      assert.doesNotThrow(() => assertAllowed(c.request), JSON.stringify(c));
    }
  }
});

test('the final packet check refuses everything else', () => {
  const write = (feature, value_hex) => ({ action: 'x', command: 2, feature, value_hex, setting_write: true, response_feature: feature });
  for (const request of [
    write(0x3446, '010233FFFF00'), // delete-like operation codes
    write(0x3446, '010533FFFF00'), write(0x3446, '010432FFFF00'), write(0x3446, '010301FFFF0141'),
    write(0x3140, '05'), write(0x3140, '04'), write(0x3140, '06'), // looper discard, undo, cancel
    write(0x3442, '0334'), write(0x3442, '0100'), write(0x3406, '000010'), write(0x3406, '010221'),
    write(0x3804, '0102'), write(0x3100, '01'), write(0x0001, '00'), write(0x000D, '00'), write(0x3445, '0134040306000001'),
    { action: 'x', command: 1, feature: 0x9999, value_hex: '', setting_write: false, response_feature: 0x9999 },
    { action: 'x', command: 2, feature: 0x3405, value_hex: '0000', setting_write: false, response_feature: 0x3406 },
    { action: 'x', command: 3, feature: 0x3440, value_hex: '', setting_write: false, response_feature: 0x3440 },
  ]) assert.throws(() => assertAllowed(request), /not allowed/, JSON.stringify(request));
});
