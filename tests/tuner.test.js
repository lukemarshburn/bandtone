// The amp is muted while its tuner page is open, so these tests are mostly about
// closing it again, on every way out and after every kind of failure.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { floatBytes, toHex } from '../app/assets/www/core/bytes.js';
import { assertAllowed } from '../app/assets/www/core/safety.js';
import { decodeMeasurement } from '../app/assets/www/core/tuner.js';
import { describePacket } from '../app/assets/www/core/tuner_log.js';
import { measurementBytes } from '../app/assets/www/core/tuner_sim.js';
import { Link } from '../app/assets/www/core/link.js';
import { connect, effects, FAST, sleep, writes } from './support.js';
import { SimulatedAmp } from '../app/assets/www/core/sim.js';

const OPEN = '00DD0200010006000438020001' + '02';
const ON = '00DD0200010005000031010001';
const OFF = '00DD0200010005000031010000';
const FREE = '00DD0200010006000438020001' + '00';
const USER = 52;
const QUICK = { write: 60, off: 40, read: 30, first: 120, gap: 100, check: 10, settle: 20 };
const isAck = (f) => f.slice(4, 6) === '02';
const count = (amp, hex) => amp.received.filter((h) => h === hex).length;
const until = async (test, text) => { for (let i = 0; i < 400 && !test(); i += 1) await sleep(5); assert.ok(test(), text ?? 'timed out'); };

function rig(options) {
  const r = connect(options);
  Object.assign(r.panel.tuner.timing, QUICK);
  r.amp.measureEvery = 10;
  r.tuner = r.panel.tuner;
  r.measurements = [];
  r.tuner.onMeasurement = (m) => r.measurements.push(m);
  return r;
}
async function opened(options) {
  const r = rig(options);
  await r.panel.act('refresh');
  await r.panel.act('load', USER);
  r.amp.received.length = 0;
  await r.panel.act('openTuner');
  await until(() => r.tuner.phase === 'live');
  return r;
}
/** Nothing is left open, and the last two writes are the stop sequence. */
function closed(r, { problem = null } = {}) {
  assert.equal(r.tuner.phase, 'closed');
  assert.equal(r.amp.tunerPage, 0);
  assert.deepEqual(writes(r.amp).filter((h) => !h.startsWith('00DD020001000500033801')).slice(-2), [OFF, FREE]);
  assert.equal(r.panel.busy, false);
  assert.equal(r.tuner.leftOpen, false);
  if (problem) assert.match(r.tuner.problem.message, problem); else assert.equal(r.tuner.problem, null);
  r.amp.stop();
}

test('open, stream, close: the documented packets in order', async () => {
  const r = await opened();
  const sent = r.amp.received;
  const family = sent.filter((h) => !h.startsWith('00DD01'));
  assert.deepEqual(family, [OPEN, ON]);
  assert.ok(sent.indexOf(OPEN) < sent.indexOf(ON));
  assert.deepEqual(sent.filter((h) => h.startsWith('00DD01')).map((h) => h.slice(18) + h.slice(16, 18)), ['3140', '3102', '3100'], 'the amp answered four settings at once');
  await until(() => r.measurements.length > 5);
  assert.equal(await r.tuner.close(), true);
  assert.equal(r.panel.busy, false);
  assert.equal(count(r.amp, OFF), 1, 'not repeated when it is confirmed');
  closed(r);
});

test('opening changes no setting of the amp', async () => {
  const r = rig();
  const before = new Map(r.amp.tools);
  await r.panel.act('openTuner');
  await r.tuner.close();
  assert.deepEqual(r.amp.tools, before);
  closed(r);
});

test('an amp that answers the four settings one by one', async () => {
  const r = rig();
  r.amp.tools.set(0x3103, [0x42, 0x11]); // 441.8
  r.amp.intercept = ({ command, feature }, frames) => (command === 1 && feature === 0x3102 ? ['00DD0100010007000000' + '0231010000'] : frames);
  await r.panel.act('openTuner');
  assert.equal(r.tuner.reference, 441.8);
  assert.equal(r.amp.received.filter((h) => /^00DD010001000200(0231|0131|0431|0331)$/.test(h)).length, 4);
  await r.tuner.close();
  closed(r);
});

// ---- Each step may fail ----

const on = (feature, command, change) => (request, frames) => (request.feature === feature && request.command === command ? change(frames, request) : frames);
const REFUSED = ['00DD0200010002000100'];

test('the amp refuses the tuner page', async () => {
  const r = rig();
  const real = r.amp.apply.bind(r.amp);
  r.amp.apply = (feature, v) => (feature === 0x3804 ? null : real(feature, v));
  await r.panel.act('openTuner');
  assert.equal(r.tuner.phase, 'closed');
  assert.match(r.tuner.problem.message, /did not open its tuner for the app.*play again/);
  assert.ok(!r.tuner.problem.muted);
  assert.equal(count(r.amp, ON), 0);
  assert.equal(count(r.amp, OPEN), 1, 'opening is never repeated');
  assert.equal(count(r.amp, FREE), 1);
});

test('the amp reports that the page went to nobody', async () => {
  const r = rig();
  r.amp.intercept = (request, frames) => (request.feature === 0x3804 && request.value === '0102' ? (r.amp.setTunerPage(0), [frames[0], '00DD030001000800' + '0000043802000100']) : frames);
  await r.panel.act('openTuner');
  closed(r, { problem: /did not open/ });
});

test('no answer to the page request', async () => {
  const r = rig();
  r.amp.intercept = (request, frames) => (request.value === '0102' ? [] : frames);
  await r.panel.act('openTuner');
  closed(r, { problem: /did not answer/ });
});

test('an amp that only acknowledges, without reports, still works', async () => {
  const r = rig();
  r.amp.intercept = ({ feature, command }, frames) => ([0x3804, 0x3100].includes(feature) && command === 2 ? frames.filter(isAck) : feature === 0x3803 ? [] : frames);
  await r.panel.act('openTuner');
  await until(() => r.tuner.phase === 'live');
  await r.tuner.close();
  closed(r);
});

test('no settings can be read: 440 Hz, and the tuner still opens', async () => {
  const r = rig();
  r.amp.tools.set(0x3103, [0x04, 0x10]); // 410, out of range
  r.amp.intercept = ({ feature, command }, frames) => (command === 1 && feature !== 0x3100 ? [] : frames);
  await r.panel.act('openTuner');
  await until(() => r.tuner.phase === 'live');
  assert.equal(r.tuner.reference, 440);
  await r.tuner.close();
  closed(r);
});

test('the amp refuses to turn the tuner on', async () => {
  const r = rig();
  r.amp.intercept = on(0x3100, 2, (frames, { value }) => (value === '01' ? (r.amp.runTuner(false), REFUSED) : frames));
  await r.panel.act('openTuner');
  closed(r, { problem: /did not turn the tuner on/ });
});

test('the tuner reads back as off', async () => {
  const r = rig();
  r.amp.intercept = on(0x3100, 2, (frames, { value }) => (value === '01' ? (r.amp.runTuner(false), frames.filter(isAck)) : frames));
  await r.panel.act('openTuner');
  closed(r, { problem: /did not turn the tuner on/ });
});

test('no measurements arrive', async () => {
  const r = rig();
  r.amp.measureEvery = 1e6;
  await r.panel.act('openTuner');
  assert.equal(r.tuner.phase, 'waiting');
  await until(() => r.tuner.phase === 'closed');
  closed(r, { problem: /sent no readings.*play again/ });
  const log = r.tuner.log.text('BandTone');
  assert.match(log, /command 2 0x3804=0102/);
  assert.match(log, /Problem: .*no readings/);
  assert.match(log, /0 measurements/);
});

test('the measurements stop', async () => {
  const r = await opened();
  clearInterval(r.amp.measuring);
  await until(() => r.tuner.phase === 'closed');
  closed(r, { problem: /stopped sending readings/ });
});

test('silence between notes is not a stopped stream', async () => {
  const r = await opened();
  r.amp.sound = () => ({ frequency: 0, string: 0, result: 0, signal: 0 });
  await sleep(300);
  assert.equal(r.tuner.phase, 'live');
  await r.tuner.close();
  closed(r);
});

test('the amp leaves the tuner by itself', async () => {
  const r = await opened();
  r.amp.setTunerPage(0);
  await until(() => r.tuner.phase === 'closed');
  closed(r, { problem: /closed its tuner by itself/ });
  const early = rig();
  early.amp.intercept = on(0x3102, 1, (frames) => { early.amp.setTunerPage(0); return frames; });
  await early.panel.act('openTuner');
  closed(early, { problem: /closed its tuner by itself/ });
});

// ---- The way out ----

test('a stop that is not confirmed is tried twice more, then the player is told', async () => {
  const r = await opened();
  r.amp.intercept = ({ value }, frames) => (['00', '0100'].includes(value) ? [] : frames);
  const apply = r.amp.apply.bind(r.amp);
  r.amp.apply = (feature, v) => (feature === 0x3804 || feature === 0x3100 ? [] : apply(feature, v));
  assert.equal(await r.tuner.close(), false);
  assert.equal(count(r.amp, OFF), 3);
  assert.equal(count(r.amp, FREE), 3);
  assert.equal(r.tuner.phase, 'closed');
  assert.equal(r.tuner.problem.muted, true);
  assert.match(r.tuner.problem.message, /may still be muted.*Leave the tuner on the amp itself/);
  assert.equal(r.tuner.leftOpen, true);
  await sleep(150);
  assert.equal(count(r.amp, FREE), 3, 'no further tries');
  assert.equal(r.state().editable, true, 'the tone can still be edited');
  r.amp.apply = apply;
  r.amp.intercept = (request, frames) => frames;
  await r.tuner.closeAgain();
  closed(r);
});

test('one lost stop is repeated and then confirmed', async () => {
  const r = await opened();
  let lost = 0;
  const send = r.amp.send.bind(r.amp);
  r.amp.send = (hex) => { if (hex === FREE && !lost) { lost += 1; r.amp.received.push(hex); return Promise.resolve(); } return send(hex); };
  assert.equal(await r.tuner.close(), true);
  assert.equal(count(r.amp, FREE), 2);
  closed(r);
});

test('a lost confirmation is made up for by asking who uses the page', async () => {
  const r = await opened();
  r.amp.intercept = ({ value }, frames) => (['00', '0100'].includes(value) ? frames.filter(isAck) : frames);
  assert.equal(await r.tuner.close(), true);
  assert.equal(count(r.amp, FREE), 1);
  closed(r);
});

test('closing at every moment of opening', async () => {
  for (let after = 0; after <= 6; after += 1) {
    const r = rig();
    let requests = 0;
    let closing;
    r.amp.intercept = (request, frames) => { if (requests++ === after) closing = r.tuner.close(); return frames; };
    await r.panel.act('openTuner');
    await (closing ?? r.tuner.close());
    if (count(r.amp, OPEN)) closed(r); else { assert.equal(after, 0); assert.equal(r.tuner.phase, 'closed'); assert.equal(writes(r.amp).length, 0); }
    r.amp.stop();
  }
});

test('closing twice sends one stop sequence', async () => {
  const r = await opened();
  await Promise.all([r.tuner.close(), r.tuner.close(), r.panel.tuner.close()]);
  assert.equal(count(r.amp, FREE), 1);
  await r.tuner.close();
  assert.equal(count(r.amp, FREE), 1);
  closed(r);
});

test('anything else that is asked of the amp closes the tuner first', async () => {
  const r = await opened();
  await r.panel.act('load', 53);
  const select = r.amp.received.findIndex((h) => h.slice(16, 20) === '4234');
  assert.ok(r.amp.received.indexOf(FREE) < select && r.amp.received.includes(FREE));
  assert.equal(r.amp.tunerPage, 0);
  assert.equal(r.amp.selected, 53);
  r.amp.stop();
});

test('if it cannot be closed, the other action is not sent', async () => {
  const r = await opened();
  const apply = r.amp.apply.bind(r.amp);
  r.amp.apply = (feature, v) => (feature === 0x3804 || feature === 0x3100 ? null : apply(feature, v));
  await assert.rejects(r.panel.act('load', 53), /may still be muted/);
  assert.equal(r.amp.selected, USER);
  r.amp.stop();
});

// ---- Connection ----

test('lost connection while open: closed after connecting again', async () => {
  for (const when of ['live', 'opening', 'closing']) {
    const r = when === 'opening' ? rig() : await opened();
    if (when === 'opening') r.amp.intercept = on(0x3102, 1, () => []);
    const running = when === 'opening' ? r.panel.act('openTuner') : when === 'closing' ? r.tuner.close() : null;
    await sleep(when === 'opening' ? 15 : 0);
    r.link.close('gone');
    r.panel.detach();
    await running;
    assert.equal(r.tuner.phase, 'closed', when);
    assert.equal(r.tuner.leftOpen, true, when);
    // The same amp, still muted.
    r.amp.intercept = (request, frames) => frames;
    r.amp.tunerPage = 2;
    r.amp.runTuner(1);
    const link = new Link(r.amp, { timing: FAST });
    r.amp.deliver = (hex) => link.receive(hex);
    r.amp.received.length = 0;
    r.panel.attach(link, { demo: false, pickups: r.panel.pickups });
    await r.panel.act('refresh');
    closed(r);
  }
});

test('after connecting, a page in use by the app is closed even if the app forgot it', async () => {
  const r = rig();
  r.amp.tunerPage = 2;
  r.amp.runTuner(1);
  await r.panel.act('refresh');
  closed(r);
});

test('after connecting, a tuner that was opened on the amp is left alone', async () => {
  const r = rig();
  r.amp.setTunerPage(1);
  await r.panel.act('refresh');
  assert.equal(r.amp.tunerPage, 1);
  assert.equal(writes(r.amp).filter((h) => h === OFF || h === FREE).length, 0);
  r.amp.stop();
});

test('connecting with the tuner closed only asks once', async () => {
  const r = rig();
  await r.panel.act('refresh');
  await r.panel.act('refresh');
  assert.equal(r.amp.received.filter((h) => h === '00DD0100010002000031').length, 1);
  assert.equal(writes(r.amp).length, 0);
});

test('a page that turns up as used by the app is closed, but not in a circle', async () => {
  const r = rig();
  await r.panel.act('refresh');
  const apply = r.amp.apply.bind(r.amp);
  r.amp.apply = (feature, v) => (feature === 0x3804 ? (r.amp.tell(0x3804, [1, 2]), [[0x3804, [1, 2]]]) : feature === 0x3803 ? [[0x3804, [1, 2]]] : apply(feature, v));
  r.amp.tell(0x3804, [1, 2]);
  await until(() => r.tuner.problem?.muted);
  await sleep(100);
  r.amp.tell(0x3804, [1, 2]);
  await sleep(100);
  assert.equal(count(r.amp, FREE), 3);
});

test('heartbeats are answered while the tuner is open, and it stays open', async () => {
  const r = rig();
  await r.panel.act('openTuner');
  for (let i = 0; i < 5; i += 1) { r.amp.heartbeat(); await sleep(20); }
  assert.equal(count(r.amp, '00DD04000100040002000000'), 5);
  assert.equal(r.tuner.phase, 'live');
  // Without the answer, the amp leaves by itself.
  const send = r.amp.send.bind(r.amp);
  r.amp.send = (hex) => (hex.startsWith('00DD04') ? Promise.resolve() : send(hex));
  r.amp.heartbeat();
  await sleep(20);
  r.amp.heartbeat();
  await until(() => r.tuner.phase === 'closed');
  closed(r, { problem: /by itself/ });
});

// ---- Opened on the amp ----

test('a tuner that was opened on the amp is followed', async () => {
  const r = rig();
  await r.panel.act('refresh');
  r.amp.received.length = 0;
  r.amp.setTunerPage(1);
  await sleep(40);
  assert.equal(r.tuner.phase, 'closed', 'not while the screen shows something else');
  r.tuner.mayFollow = () => true;
  await until(() => r.tuner.phase === 'live');
  assert.equal(r.tuner.owner, 'amp');
  assert.equal(r.tuner.holding, false);
  await until(() => r.measurements.length > 2);
  r.tuner.letGo();
  assert.equal(r.tuner.phase, 'closed');
  await until(() => r.tuner.phase === 'live');
  r.amp.setTunerPage(0);
  assert.equal(r.tuner.phase, 'closed');
  assert.equal(r.tuner.problem, null);
  assert.equal(writes(r.amp).length, 0, 'nothing was sent');
  r.amp.setTunerPage(1);
  await until(() => r.tuner.phase === 'live');
  await r.tuner.close();
  closed(r);
});

// ---- Other requests, edits, recording ----

test('unsaved tone edits survive, also when the tuner fails', async () => {
  for (const fail of [false, true]) {
    const r = rig();
    await r.panel.act('refresh');
    await r.panel.act('load', USER);
    const slot = r.state().current.slots.find((s) => s.slot_id === 3);
    await r.panel.act('setParameter', USER, 3, slot.parameters[0].parameter_id, slot.parameters[0].value === 40 ? 41 : 40);
    const before = r.state();
    assert.equal(before.dirty, true);
    if (fail) r.amp.measureEvery = 1e6;
    await r.panel.act('openTuner');
    if (fail) await until(() => r.tuner.phase === 'closed'); else await r.tuner.close();
    assert.deepEqual(r.state(), before);
    await r.panel.act('save', USER);
    assert.equal(r.state().dirty, false);
    r.amp.stop();
  }
});

test('not while a loop is being recorded', async () => {
  const r = rig();
  await r.panel.act('looper', 'start_recording');
  r.amp.received.length = 0;
  await r.panel.act('openTuner');
  assert.equal(r.tuner.phase, 'closed');
  assert.match(r.tuner.problem.message, /loop is being recorded/);
  assert.equal(writes(r.amp).length, 0);
});

test('not while another operation runs', async () => {
  const r = rig();
  const reading = r.panel.act('refresh');
  await assert.rejects(r.panel.act('openTuner'), /Wait for the amp/);
  await reading;
});

test('tuner frames never answer or disturb another request', async () => {
  const r = rig();
  await r.panel.act('refresh');
  await r.panel.act('load', USER);
  const good = toHex(measurementBytes({ frequency: 110, string: 5, result: 0, signal: 1 }));
  const frame = (value, extra = 0) => `00DD03000100${(6 + value.length / 2 + extra).toString(16).padStart(2, '0')}0000000631${(value.length / 2).toString(16).padStart(2, '0')}00${value}`;
  const noise = [frame(good), frame(good.slice(0, 10)), frame(good, 3), frame(`0000C07F${good.slice(8)}`), '00DD0300010008000000043802000102', '00DD0300010008000000043802000100', '00DD03000100070000000031010001', '00DD03000100070000000031010000', '00DD030001000800000003310200D410'];
  r.amp.intercept = (request, frames) => [...noise, ...frames.flatMap((f) => [f, ...noise])];
  for (let value = 30; value < 33; value += 1) await r.panel.act('setParameter', USER, 3, 0, value);
  assert.equal((await r.panel.act('setVolume', 9)).level.value, 9);
  assert.equal((await r.panel.act('readTool', 'drum_bpm')).value, 100);
  await r.panel.act('refresh');
  assert.equal(r.state().presets.length, 34, 'also in the middle of the three-part list');
  assert.equal(r.state().editable, true);
});

test('measurements: length, non-finite and negative values', () => {
  const value = (frequency, result, signal = 1) => toHex([...floatBytes(frequency), 6, ...floatBytes(result), signal]);
  const good = decodeMeasurement(value(82.5, -12.5));
  assert.deepEqual(good, { frequency: 82.5, string: 6, result: -12.5, signal: true });
  assert.deepEqual(decodeMeasurement('00'.repeat(10)), { frequency: 0, string: 0, result: 0, signal: false });
  for (const bad of [value(NaN, 0), value(Infinity, 0), value(-Infinity, 0), value(440, NaN), value(440, Infinity), value(-5, 0), '', value(440, 0).slice(2), `${value(440, 0)}00`]) assert.equal(decodeMeasurement(bad), null, bad);
});

test('the reference pitch is the amp’s own setting', async () => {
  const r = await opened();
  assert.equal(await r.tuner.setReference(442), true);
  assert.deepEqual([...r.amp.tools.get(0x3103)], [0x44, 0x11]);
  assert.equal(r.tuner.reference, 442);
  assert.equal(r.tuner.phase, 'live');
  await assert.rejects(r.tuner.setReference(470), /420 to 460/);
  r.amp.intercept = on(0x3103, 2, () => []);
  assert.equal(await r.tuner.setReference(441), true, 'the answer was lost, but reading shows the new value');
  const apply = r.amp.apply.bind(r.amp);
  r.amp.apply = (feature, v) => (feature === 0x3103 ? null : apply(feature, v));
  r.amp.intercept = (request, frames) => frames;
  r.amp.tools.set(0x3103, [0x44, 0x11]);
  assert.equal(await r.tuner.setReference(445), false);
  assert.equal(r.tuner.reference, 442);
  assert.equal(r.state().editable, true, 'a tuner setting does not lock the tone');
  await r.tuner.close();
  await r.panel.act('openTuner');
  assert.equal(r.tuner.reference, 442, 'read from the amp again');
  await r.tuner.close();
  closed(r);
});

// ---- Safety and log ----

test('only the tuner may send its page packets, and only those', () => {
  const write = (feature, value_hex) => ({ command: 2, feature, value_hex, setting_write: true, response_feature: feature });
  for (const [feature, value] of [[0x3804, '0102'], [0x3804, '0100'], [0x3100, '01'], [0x3100, '00']]) {
    assert.doesNotThrow(() => assertAllowed(write(feature, value), { tuner: true }));
    assert.throws(() => assertAllowed(write(feature, value)), /not allowed/);
  }
  for (const [feature, value] of [[0x3804, '0101'], [0x3804, '0202'], [0x3804, '01'], [0x3100, '02'], [0x3140, '05'], [0x3446, '010233FFFF00']]) {
    assert.throws(() => assertAllowed(write(feature, value), { tuner: true }), /not allowed/);
  }
});

test('the log has the tuner frames and nothing that identifies anyone', async () => {
  const r = rig({ heartbeat: 0 });
  r.amp.find(USER).name = 'Secret name';
  await r.panel.act('refresh');
  await r.panel.act('openTuner');
  r.amp.push([0x46, 0x34, 6, 0, 0x53, 0x65, 0x63, 0x72, 0x65, 0x74]); // text in an unrelated report
  r.amp.push([0x07, 0x00, 6, 0, 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF]);
  r.link.receive('00DD030001000A000000' + '4634AABBCCDD'); // damaged
  r.link.receive('00DD0300020006000000' + '4634AABB'); // a part of something longer
  await sleep(300);
  await r.tuner.close();
  await r.panel.act('refresh');
  const text = r.tuner.log.text('BandTone 0.2.0');
  for (const wanted of [/^BandTone 0\.2\.0/, /> command 2 0x3804=0102/, /< command 3 0x3804=0102/, /> command 2 0x3100=01/, /< command 3 0x3106=/, /> command 2 0x3804=0100/, /0x3446 \(6 bytes, not shown\)/, /part 1 of 2, not shown/, /The last measurements/]) assert.match(text, wanted);
  assert.ok(!/Secret|536563726574|AABBCC|([0-9A-F]{2}:){5}/i.test(text), text);
  assert.ok(text.length < 8000, `${text.length} characters`);
  assert.equal(text.split('\n').filter((l) => l.includes('0x3106')).length <= 24, true);
  assert.equal(describePacket('zz'), 'unreadable');
  assert.match(describePacket('00DD03000100050000000631AA'), /damaged: 00DD/);
});

test('a long session keeps the start and the end of the log', async () => {
  const r = await opened();
  for (let i = 0; i < 400; i += 1) r.amp.tell(0x3105, [i & 255]);
  await r.tuner.close();
  const text = r.tuner.log.text('x');
  assert.match(text, /Opening the tuner/);
  assert.match(text, /The tuner page is closed/);
  assert.ok(text.split('\n').length < 200);
});

test('the simulated amp behaves as documented', async () => {
  const amp = new SimulatedAmp(effects, { latency: 0, heartbeat: 0 });
  amp.measureEvery = 5;
  const got = [];
  amp.deliver = (hex) => got.push(hex);
  await amp.send(ON); // without the page: acknowledged, and off
  await sleep(20);
  assert.ok(got.some(isAck) && !got.some((h) => h.slice(20, 24) === '0631'));
  assert.deepEqual(amp.tools.get(0x3100), [0]);
  await amp.send(OPEN);
  await amp.send(ON);
  await sleep(40);
  assert.ok(got.filter((h) => /^00DD030001001000000006310A00/.test(h)).length > 2);
  amp.stop();
});
