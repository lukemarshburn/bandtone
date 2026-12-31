// Complete operations against a simulated amp, including the ways it can fail.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Reassembler } from '../app/assets/www/core/protocol.js';
import { fromHex } from '../app/assets/www/core/bytes.js';
import { modelIdOf } from '../app/assets/www/core/effects.js';
import { PickupNotes } from '../app/assets/www/core/pickups.js';
import { connect, effects, sleep, writes } from './support.js';

const USER = 52;
const isWrite = (feature) => (request) => request.command === 2 && request.feature === feature;
const slotOf = (state, id) => state.current.slots.find((s) => s.slot_id === id);
const ampSlot = (rig) => slotOf(rig.state(), 3);
const drive = (rig, value) => rig.panel.act('setParameter', USER, 3, ampSlot(rig).parameters[0].parameter_id, value);
/** A value that differs from the present one. */
const other = (rig) => (ampSlot(rig).parameters[0].value === 40 ? 41 : 40);

async function loaded(options) {
  const rig = connect(options);
  await rig.panel.act('refresh');
  await rig.panel.act('load', USER);
  rig.amp.received.length = 0;
  return rig;
}

/** Break the reply to one feature and check that the write is not repeated. */
async function uncertain(change, action = drive, feature = 0x3445) {
  const rig = await loaded();
  rig.amp.intercept = (request, frames) => (isWrite(feature)(request) ? change(frames, rig) : frames);
  await assert.rejects(action(rig, other(rig)), (error) => error.uncertain === true && /Read the amp/.test(error.message));
  await sleep(60);
  assert.equal(writes(rig.amp).length, 1, 'exactly one write, no retry');
  assert.equal(rig.state().editable, false);
  assert.equal(rig.state().uncertain, true);
  rig.amp.intercept = (request, frames) => frames;
  await assert.rejects(drive(rig, 10), /Load this preset|Connect/);
  assert.equal(writes(rig.amp).length, 1, 'still locked');
  return rig;
}

test('reading shows the preset list in order and does not unlock editing', async () => {
  const { amp, panel, state } = connect();
  await panel.act('refresh');
  assert.equal(state().presets.length, 34);
  assert.equal(state().presets[27].preset_id, 51);
  assert.equal(state().current.preset_id, USER);
  assert.equal(state().editable, false);
  await assert.rejects(panel.act('setParameter', USER, 3, 0, 40), /Load this preset/);
  assert.equal(writes(amp).length, 0);
});

test('the preset list arrives in several parts, with other frames in between', async () => {
  const { amp, panel, state } = connect();
  let parts = 0;
  amp.intercept = ({ feature }, frames) => {
    if (feature !== 0x3440) return frames;
    parts = frames.length;
    return frames.flatMap((f) => [f, '00DD0300010008000000010002000000', '00DD03000100060000000200' + '0000', '00DD0200010002000000']);
  };
  await panel.act('refresh');
  assert.ok(parts >= 2);
  assert.equal(state().presets.length, 34);
});

test('very small fragments also work', async () => {
  const { amp, panel, state } = connect();
  amp.intercept = (request, frames) => frames.flatMap((hex) => {
    if (hex.slice(4, 6) !== '01' && hex.slice(20, 24) !== '4434') return [hex];
    const all = frames.filter((f) => f.slice(4, 6) === hex.slice(4, 6) && (hex.slice(4, 6) === '01' || f === hex));
    if (all[0] !== hex) return [];
    const body = all.map((f) => f.slice(16)).join('').match(/.{1,60}/g);
    if (body.length > 32) return all;
    return body.map((part, i) => `00DD${hex.slice(4, 8)}${[body.length, i, part.length / 2, 0].map((n) => n.toString(16).padStart(2, '0')).join('')}${part}`);
  });
  await panel.act('refresh');
  assert.equal(state().current.slots.length, 8);
});

test('a broken preset list is refused', async () => {
  for (const change of [(f) => f.slice(1), (f) => [f[1], f[0], ...f.slice(2)], (f) => f.slice(0, -1), (f) => [f[0], ...f]]) {
    const { amp, panel, state } = connect();
    amp.intercept = ({ feature }, frames) => (feature === 0x3440 ? change(frames) : frames);
    await assert.rejects(panel.act('refresh'), /Could not read the preset list/);
    assert.equal(state().presets.length, 0);
  }
});

test('load, edit, save', async () => {
  const rig = await loaded();
  const value = other(rig);
  await drive(rig, value);
  assert.equal(ampSlot(rig).parameters[0].value, value);
  assert.equal(rig.state().dirty, true);
  await rig.panel.act('save', USER);
  assert.equal(rig.state().dirty, false);
  assert.equal(rig.state().editable, true);
  assert.equal(writes(rig.amp).length, 2);
  assert.equal(rig.amp.find(USER).slots[3].parameters[0].value_hex, ampSlot(rig).parameters[0].value_hex);
});

test('every effect model can be chosen, switched and edited', async () => {
  const rig = await loaded();
  let edits = 0;
  for (const model of effects.catalog.models) {
    if (modelIdOf(slotOf(rig.state(), model.slot_id)) !== model.model_id) await rig.panel.act('setModel', USER, model.slot_id, model.model_id);
    let slot = slotOf(rig.state(), model.slot_id);
    assert.equal(modelIdOf(slot), model.model_id);
    await rig.panel.act('setActive', USER, model.slot_id, slot.bypass_raw === 1);
    for (const p of model.parameters) {
      for (const value of [p.ui_min, p.ui_max]) {
        await rig.panel.act('setParameter', USER, model.slot_id, p.parameter_id, value);
        slot = slotOf(rig.state(), model.slot_id);
        assert.equal(slot.parameters.find((q) => q.parameter_id === p.parameter_id).value, Math.fround(value * p.wire_multiplier));
        edits += 1;
      }
    }
  }
  assert.ok(edits > 250);
});

test('a model change shows the on/off state that the amp reports', async () => {
  const rig = await loaded();
  const target = effects.catalog.models.find((m) => m.slot_id === 3 && m.model_id !== modelIdOf(ampSlot(rig)));
  assert.equal(ampSlot(rig).bypass_raw, 0);
  await rig.panel.act('setModel', USER, 3, target.model_id);
  assert.equal(ampSlot(rig).bypass_raw, 1, 'the simulated amp leaves it off, so the app must show off');
});

test('if the amp does not report on/off after a model change, it is unknown', async () => {
  const rig = await loaded();
  const target = effects.catalog.models.find((m) => m.slot_id === 3 && m.model_id !== modelIdOf(ampSlot(rig)));
  rig.amp.intercept = (request, frames) => (isWrite(0x3445)(request)
    ? frames.map((f) => (f.slice(20, 24) === '4534' ? `${f.slice(0, 40)}FF${f.slice(42)}` : f)) : frames);
  await rig.panel.act('setModel', USER, 3, target.model_id);
  assert.equal(ampSlot(rig).bypass_raw, 255);
  await assert.rejects(rig.panel.act('setParameter', USER, 3, 0, 40), /Turn it on or off first/);
  assert.equal(rig.state().editable, true, 'nothing was sent, so editing stays open');
  rig.amp.intercept = (request, frames) => frames;
  await rig.panel.act('setActive', USER, 3, true);
  assert.equal(ampSlot(rig).bypass_raw, 0);
});

// ---- Uncertain writes ----
const isAck = (f) => f.slice(4, 6) === '02';
const isReport = (f) => ['4234', '4534', '4634', '0634'].includes(f.slice(20, 24));

test('ACK without a report', () => uncertain((frames) => frames.filter((f) => !isReport(f))));
test('report without an ACK', () => uncertain((frames) => frames.filter((f) => !isAck(f))));
test('no answer at all', () => uncertain(() => []));
test('error status', () => uncertain((frames) => ['00DD0200010002000100', ...frames.slice(1)]));
test('error status in the report', () => uncertain((frames) => frames.map((f) => (isReport(f) ? `${f.slice(0, 16)}0100${f.slice(20)}` : f))));
test('report with a different value', () => uncertain((frames) => frames.map((f) => (isReport(f) ? `${f.slice(0, -4)}8C42` : f))));
test('report for a different preset', () => uncertain((frames) => frames.map((f) => (isReport(f) ? `${f.slice(0, 30)}35${f.slice(32)}` : f))));
test('a cut-off report', () => uncertain((frames) => frames.map((f) => (isReport(f) ? f.slice(0, -2) : f))));
test('a report that is contradicted at once', () => uncertain((frames) => {
  const report = frames.find(isReport);
  return [...frames, `${report.slice(0, -4)}8C42`];
}));
test('volume: ACK without a report', () => uncertain((frames) => frames.filter((f) => !isReport(f)), (rig) => rig.panel.act('setVolume', 5), 0x3406));
test('save: ACK without a report', () => uncertain((frames) => frames.filter((f) => !isReport(f)), (rig) => rig.panel.act('save', USER), 0x3446));

test('save as: no answer never creates a second preset', async () => {
  const rig = await uncertain(() => [], (r) => r.panel.act('saveAs', USER, 'New', 0), 0x3446);
  assert.equal(rig.amp.presets.length, 35);
  await rig.panel.act('refresh');
  assert.equal(rig.state().presets.length, 35, 'reading the amp shows what really happened');
});

test('a save that stored something else is not reported as saved', async () => {
  const rig = await loaded();
  await drive(rig, other(rig));
  rig.amp.intercept = (request, frames) => {
    if (isWrite(0x3446)(request)) rig.amp.find(USER).slots[3].parameters[0].value_hex = '0000803F';
    return frames;
  };
  await assert.rejects(rig.panel.act('save', USER), (e) => e.uncertain && /does not match/.test(e.detail));
  assert.equal(rig.state().dirty, true);
});

test('disconnect while a change is being sent', async () => {
  for (const when of ['before the write completes', 'after the ACK']) {
    const rig = await loaded();
    const send = rig.amp.send.bind(rig.amp);
    rig.amp.send = (hex) => {
      if (hex.slice(16, 20) !== '4534') return send(hex);
      rig.amp.received.push(hex);
      if (when === 'after the ACK') rig.link.receive('00DD0200010002000000');
      setTimeout(() => { rig.link.close('gone'); rig.panel.detach(); }, 5);
      return new Promise((_, reject) => { setTimeout(() => reject(new Error('closed')), 8); });
    };
    await assert.rejects(drive(rig, other(rig)), (e) => e.uncertain === true, when);
    await sleep(40);
    assert.equal(writes(rig.amp).length, 1, `no retry: ${when}`);
    assert.equal(rig.state().connected, false);
    assert.equal(rig.state().editable, false);
    await assert.rejects(rig.panel.act('load', USER), /Connect to your amp/);
  }
});

test('a Bluetooth write error counts as uncertain', async () => {
  const rig = await loaded();
  const send = rig.amp.send.bind(rig.amp);
  let attempts = 0;
  rig.amp.send = (hex) => {
    if (hex.slice(16, 20) !== '4534') return send(hex);
    attempts += 1;
    return Promise.reject(new Error('status 133'));
  };
  await assert.rejects(drive(rig, other(rig)), (e) => e.uncertain);
  assert.equal(attempts, 1);
});

test('connecting again needs a fresh load before editing', async () => {
  const rig = await loaded();
  rig.link.close();
  assert.equal(rig.panel.detach(), false);
  const next = connect();
  assert.equal(next.state().editable, false);
  await next.panel.act('refresh');
  await assert.rejects(next.panel.act('save', USER), /Load this preset/);
});

test('losing the connection with unsaved changes is reported', async () => {
  const rig = await loaded();
  await drive(rig, other(rig));
  rig.link.close();
  assert.equal(rig.panel.detach(), true);
});

// ---- Presets ----
test('factory presets cannot be saved over or renamed', async () => {
  const rig = connect();
  await rig.panel.act('refresh');
  await rig.panel.act('load', 3);
  rig.amp.received.length = 0;
  await assert.rejects(rig.panel.act('save', 3), /Factory presets cannot be changed/);
  await assert.rejects(rig.panel.act('rename', 3, 'Mine'), /Factory presets cannot be renamed/);
  assert.equal(rig.amp.received.length, 0, 'refused before any packet');
  await rig.panel.act('saveAs', 3, 'Mine', 0);
  assert.equal(rig.state().current.name, 'Mine');
  assert.ok(rig.state().current.preset_id >= 51);
  assert.equal(rig.amp.find(3).name, 'Warm Jazz');
});

test('two presets with the same name stay separate', async () => {
  const rig = connect();
  await rig.panel.act('refresh');
  const twins = rig.state().presets.filter((p) => p.name === 'Twin ');
  assert.deepEqual(twins.map((p) => p.preset_id), [54, 55]);
  await rig.panel.act('load', 55);
  assert.equal(rig.amp.selected, 55);
  await rig.panel.act('rename', 55, 'Twin');
  assert.equal(rig.amp.find(54).name, 'Twin ');
  assert.equal(rig.amp.find(55).name, 'Twin');
  assert.equal(rig.state().current.preset_id, 55);
});

test('a new copy inherits the pickup choice', async () => {
  let saved = null;
  const rig = await loaded({ store: { load: () => saved, save: (text) => { saved = text; } } });
  rig.panel.setPickup(USER, 4);
  await rig.panel.act('saveAs', USER, 'Copy', 0);
  assert.deepEqual(JSON.parse(saved), { 52: 4, 58: 4 });
  rig.panel.setPickup(USER, null);
  assert.deepEqual(new PickupNotes({ load: () => saved, save() {} }).positions, { 58: 4 });
  assert.throws(() => rig.panel.setPickup(200, 1));
  assert.throws(() => rig.panel.setPickup(USER, 6));
  for (const bad of ['nope', '[]', 'null', '{"52":9,"x":1}']) assert.deepEqual(new PickupNotes({ load: () => bad, save() {} }).positions, {});
});

test('the preset is changed on the amp', async () => {
  const rig = await loaded();
  await drive(rig, other(rig));
  rig.amp.push([0x42, 0x34, 2, 0, 1, 7]);
  assert.equal(rig.state().editable, false);
  assert.match(rig.notices[0], /changed on the amp/);
  await assert.rejects(rig.panel.act('setParameter', USER, 3, 0, 1), /Load this preset/);
});

test('an edit is refused if the amp moved to another preset silently', async () => {
  const rig = await loaded();
  rig.amp.selected = 7;
  await assert.rejects(drive(rig, other(rig)), /different preset/);
  assert.equal(writes(rig.amp).length, 0);
  assert.equal(rig.state().editable, false);
});

test('an effect change reported by the amp is shown as unsaved', async () => {
  const rig = await loaded();
  const slot = ampSlot(rig);
  rig.amp.push([0x45, 0x34, 8, 0, 1, USER, 1, 3, slot.algorithm_id, slot.config_id, 1, 0]);
  assert.equal(ampSlot(rig).bypass_raw, 1);
  assert.equal(rig.state().dirty, true);
});

test('reading again keeps unsaved edits visible, but locked, after an uncertain write', async () => {
  const rig = await loaded();
  const value = other(rig);
  await drive(rig, value);
  rig.amp.intercept = (request, frames) => (isWrite(0x3406)(request) ? [] : frames);
  await assert.rejects(rig.panel.act('setVolume', 3), (e) => e.uncertain);
  await rig.panel.act('refresh');
  assert.equal(rig.state().view, 'stale');
  assert.equal(rig.state().dirty, true);
  assert.equal(ampSlot(rig).parameters[0].value, value);
  assert.equal(rig.state().editable, false);
});

// ---- Volume and tools ----
test('guitar volume reads the input first and stays within 0 to 32', async () => {
  const rig = await loaded();
  const { level } = await rig.panel.act('setVolume', 9);
  assert.equal(level.value, 9);
  assert.deepEqual(rig.amp.received.map((h) => h.slice(16, 20)), ['0034', '0534', '0634']);
  await assert.rejects(rig.panel.act('setVolume', 33), /0 to 32/);
  assert.equal(writes(rig.amp).length, 1);
  assert.equal(rig.state().editable, true);
});

test('unplugged guitar: nothing is sent and editing stays open', async () => {
  const rig = await loaded({ plugged: false });
  await assert.rejects(rig.panel.act('setVolume', 9), /Nothing is plugged/);
  assert.equal(writes(rig.amp).length, 0);
  assert.equal(rig.state().editable, true);
});

test('practice settings', async () => {
  const { panel } = connect();
  for (const [name, value, raw] of [['drum_enabled', true, true], ['drum_bpm', 120, 120], ['drum_pattern', 'jazz', 15],
    ['metronome_meter', '6/8', 3], ['tuner_tuning', 'drop_d', 1], ['tuner_reference_hz', 441.5, 441.5], ['looper_playback', 'stop', 0]]) {
    assert.equal((await panel.act('setTool', name, value)).value, raw);
    assert.equal((await panel.act('readTool', name)).value, raw);
  }
  await assert.rejects(panel.act('setTool', 'tuner_enabled', true), /on the amp itself/);
  await assert.rejects(panel.act('setTool', 'looper_recording_state', 5), /not available/);
});

test('recording needs an empty, stopped looper', async () => {
  const { amp, panel } = connect();
  await panel.act('looper', 'start_recording');
  await assert.rejects(panel.act('looper', 'start_recording'), /already has a loop or is recording/);
  assert.equal((await panel.act('looper', 'stop_recording')).length_ms, 4200);
  await assert.rejects(panel.act('looper', 'stop_recording'), /not recording/);
  await assert.rejects(panel.act('looper', 'start_recording'), /already has a loop/);
  assert.equal(writes(amp).length, 2);
});

test('loop length', async () => {
  const { panel } = connect();
  await assert.rejects(panel.act('looper', 'set_bars', 8, 'drum'), /Turn on the drums/);
  await panel.act('setTool', 'drum_enabled', true);
  assert.equal((await panel.act('looper', 'set_bars', 8, 'drum')).value, 8);
  await assert.rejects(panel.act('looper', 'discard'), /Unknown looper action/);
});

// ---- Connection behaviour ----
test('one operation at a time', async () => {
  const { panel } = connect();
  const first = panel.act('refresh');
  await assert.rejects(panel.act('refresh'), /Wait for the amp/);
  await first;
});

test('requests never overlap, even with heartbeats arriving', async () => {
  const rig = await loaded();
  let open = 0;
  let most = 0;
  const send = rig.amp.send.bind(rig.amp);
  rig.amp.send = async (hex) => {
    if (hex.startsWith('00DD0400')) { assert.equal(open, 0, 'echo sent during a request'); }
    else { open += 1; most = Math.max(most, open); }
    return send(hex);
  };
  rig.amp.intercept = (request, frames) => { rig.amp.push([2, 0, 0, 0]); setTimeout(() => { open -= 1; }, 0); return frames; };
  await rig.panel.act('setVolume', 4);
  await sleep(30);
  assert.equal(most, 1);
  assert.ok(rig.amp.received.includes('00DD04000100040002000000'));
});

test('a heartbeat gets the documented command 4 echo', async () => {
  const { amp, link } = connect();
  link.receive('00DD0300010006000000020000' + '00');
  await sleep(15);
  assert.deepEqual(amp.received, ['00DD04000100040002000000']);
});

test('a late answer to an old request is not taken for the next one', async () => {
  const rig = await loaded();
  rig.link.receive('00DD020001000200' + '0000'); // stray ACK while idle
  rig.amp.intercept = (request, frames) => (isWrite(0x3406)(request) ? frames.filter((f) => !isAck(f)) : frames);
  await assert.rejects(rig.panel.act('setVolume', 7), (e) => e.uncertain);
});

test('a reply that began before the request is ignored', () => {
  const r = new Reassembler(() => 0);
  assert.equal(r.push(fromHex('00DD03000200040000004234')), null);
  const sentAfter = r.sequence;
  const done = r.push(fromHex('00DD030002010400' + '02000134'));
  assert.equal(done.kind, 'values');
  assert.ok(done.startedAt <= sentAfter);
});

test('a message too long for the connection is refused before sending', async () => {
  const rig = await loaded();
  rig.amp.maxWrite = 20;
  await assert.rejects(rig.panel.act('saveAs', USER, 'A rather long preset name', 0), /short messages/);
  assert.equal(writes(rig.amp).length, 0);
  assert.equal(rig.state().editable, true);
});

test('device text is kept as data', async () => {
  const rig = connect();
  rig.amp.find(56).name = '<img src=x onerror=alert(1)>';
  await rig.panel.act('refresh');
  assert.equal(rig.state().presets.find((p) => p.preset_id === 56).name, '<img src=x onerror=alert(1)>');
});

test('an ACK may come well after the report', async () => {
  const rig = await loaded();
  rig.amp.intercept = (request, frames) => {
    if (!isWrite(0x3406)(request)) return frames;
    setTimeout(() => rig.link.receive(frames.find(isAck)), 40);
    return frames.filter((f) => !isAck(f));
  };
  assert.equal((await rig.panel.act('setVolume', 7)).level.value, 7);
});

test('a report that began before the change was sent does not confirm it', async () => {
  const rig = await loaded();
  const send = rig.amp.send.bind(rig.amp);
  // First half of "volume is 7" arrives while the amp is still being read.
  rig.amp.send = (hex) => {
    if (hex.slice(16, 20) !== '0634') return send(hex);
    rig.amp.received.push(hex);
    rig.link.receive('00DD0200010002000000');
    rig.link.receive('00DD030002010300010207');
    return Promise.resolve();
  };
  rig.amp.intercept = (request, frames) => {
    return request.feature === 0x3405 ? ['00DD030002000600000006340300', ...frames] : frames;
  };
  await assert.rejects(rig.panel.act('setVolume', 7), (e) => e.uncertain);
  assert.equal(writes(rig.amp).length, 1);
});

test('three parts in the wrong order are refused even if they would still decode', () => {
  const r = new Reassembler();
  const part = (index, body) => r.push(fromHex(`00DD010003${index.toString(16).padStart(2, '0')}0200${body}`));
  assert.equal(part(0, '0000'), null);
  assert.equal(part(2, 'AAAA').kind, 'error');
});
