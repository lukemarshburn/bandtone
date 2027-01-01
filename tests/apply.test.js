// Putting a whole tone on the simulated amp, and every way it can stop.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { differences } from '../app/assets/www/core/apply.js';
import { blocksOf, resolve, tweak } from '../app/assets/www/core/tones.js';
import { connect, effects, sleep, writes } from './support.js';

const USER = 52;
const library = JSON.parse(readFileSync(new URL('../app/assets/www/tones/library.json', import.meta.url)));
const RAIN = library.find((t) => t.id === 'hand--purple-rain--prince--solo').blocks;
const CREEP = library.find((t) => t.id === 'hand--creep--stone-temple-pilots--main').blocks;
const isEffect = (request) => request.command === 2 && request.feature === 0x3445;

async function loaded(options) {
  const rig = connect(options);
  await rig.panel.act('refresh');
  await rig.panel.act('load', USER);
  rig.amp.received.length = 0;
  rig.stored = JSON.stringify(rig.amp.presets);
  return rig;
}
const apply = (rig, blocks = RAIN, options) => rig.panel.act('applyTone', USER, blocks, options);
/** The amp's real live state, not the app's idea of it. */
const wrongOnAmp = (rig, blocks) => differences({ slots: rig.amp.live.map((s) => ({ ...s, parameters: s.parameters.map((p) => ({ ...p, value: 0 })) })) }, resolve(effects, blocks));
const effectWrites = (rig) => writes(rig.amp).map((hex) => { const v = Buffer.from(hex.slice(24), 'hex'); return { change: v[2], slot: v[3], bypass: v[6], parameter: v[8], value: v[7] ? v.readFloatLE(9) : null }; });
/** Run `action` when the nth effect write reaches the amp. */
function atWrite(rig, n, action) {
  let count = 0;
  rig.amp.intercept = (request, frames) => (isEffect(request) && ++count === n ? action(frames) : frames);
}

test('a tone arrives complete, in one run, and no preset changes', async () => {
  const rig = await loaded();
  const steps = [];
  const result = await apply(rig, RAIN, { onStep: (p) => steps.push(p) });
  assert.deepEqual(result.differences, []);
  assert.deepEqual(wrongOnAmp(rig, RAIN), []);
  assert.equal(writes(rig.amp).length, result.writes);
  assert.equal(steps.length, result.writes);
  assert.equal(steps.at(-1).left, 0);
  assert.equal(JSON.stringify(rig.amp.presets), rig.stored);
  assert.equal(rig.state().dirty, true);
  assert.equal(rig.state().editable, true);
  assert.deepEqual(Object.keys(blocksOf(effects, rig.state().current)), Object.keys({ COM: 1, WAH: 1, AMP: 1, CAB: 1, MOD: 1, DLY: 1, RVB: 1 }));
});

test('the preset is read once before and once after, not at every write', async () => {
  const rig = await loaded();
  await apply(rig);
  const reads = rig.amp.received.filter((h) => h.slice(16, 20) === '4134');
  assert.equal(reads.length, 2);
  assert.equal(rig.amp.received[0].slice(16, 20), '4134');
  assert.equal(rig.amp.received.at(-1).slice(16, 20), '4134');
  assert.ok(!rig.amp.received.some((h) => h.slice(16, 20) === '4334'), 'saved settings are not read');
});

test('the same tone again needs no write', async () => {
  const rig = await loaded();
  await apply(rig);
  const before = writes(rig.amp).length;
  assert.equal((await apply(rig)).writes, 0);
  assert.equal(writes(rig.amp).length, before);
});

test('only what differs is sent', async () => {
  const rig = await loaded();
  await apply(rig);
  rig.amp.received.length = 0;
  const changed = structuredClone(RAIN);
  changed.AMP[1].Treble = 60;
  delete changed.MOD;
  assert.equal((await apply(rig, changed)).writes, 2);
});

test('every tone in the library can be applied, whatever the amp does after a model change', async () => {
  for (const after of [0, 1, 255]) {
    const rig = await loaded();
    rig.amp.afterModelChange = after;
    const some = library.filter((_, i) => i < 5 || i % (after === 1 ? 9 : 40) === 0);
    let highest = 0;
    for (const { id, blocks } of some) {
      const { writes: count, differences: wrong } = await apply(rig, blocks);
      highest = Math.max(highest, count);
      assert.deepEqual(wrong, [], id);
      assert.deepEqual(wrongOnAmp(rig, blocks), [], id);
    }
    assert.ok(highest <= 45, `${highest} writes`);
  }
});

test('quiet first: volume down before anything else, up at the very end, drive block last', async () => {
  const rig = await loaded();
  const quiet = structuredClone(CREEP);
  quiet.AMP[1].Volume = 40;
  await apply(rig, { ...quiet, WAH: ['Precision Drive', { Drive: 10, Bright: 40, Level: 40 }] });
  rig.amp.received.length = 0;
  // Louder and more drive: the volume must be the last setting.
  const loud = structuredClone(CREEP);
  loud.AMP[1] = { ...loud.AMP[1], Volume: 60, Drive: 50 };
  loud.WAH = ['Precision Drive', { Drive: 60, Bright: 40, Level: 45 }];
  await apply(rig, loud);
  const up = effectWrites(rig);
  assert.deepEqual([up.at(-1).slot, up.at(-1).parameter, up.at(-1).value], [3, 4, 60]);
  assert.ok(up.findIndex((w) => w.slot === 2) > up.findIndex((w) => w.slot === 3));
  rig.amp.received.length = 0;
  await apply(rig, { ...quiet, WAH: loud.WAH });
  const down = effectWrites(rig);
  assert.deepEqual([down[0].slot, down[0].parameter, down[0].value], [3, 4, 40], 'volume goes down first');
});

test('a new amp model is turned down before its drive is set, and an off block is switched on last', async () => {
  const rig = await loaded();
  rig.amp.live[3].bypass_raw = 0;
  await apply(rig, RAIN);
  const ampWrites = effectWrites(rig).filter((w) => w.slot === 3);
  const model = ampWrites.findIndex((w) => w.change <= 3 && w.change >= 2);
  assert.ok(model >= 0);
  const on = ampWrites.findIndex((w) => w.change === 1 && w.bypass === 0);
  assert.ok(on > ampWrites.findIndex((w) => w.parameter === 0 && w.change === 4), 'drive is set while the block is off');

  // This time the amp leaves the new model on, louder than the tone wants.
  rig.amp.afterModelChange = 0;
  rig.amp.received.length = 0;
  await apply(rig, { AMP: ['US Metal', { Drive: 60, Bass: 50, Mid: 50, Treble: 50, Volume: 40 }] });
  const metal = effectWrites(rig).filter((w) => w.slot === 3);
  assert.deepEqual([metal[1].parameter, metal[1].value], [4, 40]);
});

test('a failure in the middle stops at once and says that the tone is partly there', async () => {
  for (const [name, broken] of [['no answer', () => []], ['no report', (f) => f.slice(0, 1)], ['refused', () => ['00DD0200010002000100']]]) {
    const rig = await loaded();
    atWrite(rig, 4, broken);
    await assert.rejects(apply(rig), (e) => e.uncertain === true && e.partial === true && /Only part of the tone/.test(e.message) && /not sent again/.test(e.message), name);
    await sleep(60);
    assert.equal(writes(rig.amp).length, 4, `${name}: no retry and nothing after it`);
    assert.equal(rig.state().editable, false);
    assert.equal(rig.state().uncertain, true);
    assert.equal(rig.state().dirty, true);
    assert.equal(JSON.stringify(rig.amp.presets), rig.stored);
    rig.amp.intercept = (request, frames) => frames;
    await assert.rejects(apply(rig), /Load this preset/);
    await rig.panel.act('load', USER); // back to the saved sound
    assert.equal(rig.state().editable, true);
    assert.equal(rig.state().dirty, false);
    assert.deepEqual(rig.amp.live, rig.amp.find(USER).slots);
  }
});

test('a failure of the very first write also counts as partly', async () => {
  const rig = await loaded();
  atWrite(rig, 1, () => []);
  await assert.rejects(apply(rig), (e) => e.uncertain && e.partial);
  assert.equal(writes(rig.amp).length, 1);
});

test('losing the connection in the middle', async () => {
  const rig = await loaded();
  atWrite(rig, 5, () => { setTimeout(() => { rig.link.close('gone'); rig.panel.detach(); }, 1); return []; });
  await assert.rejects(apply(rig), (e) => e.uncertain && e.partial);
  await sleep(40);
  assert.equal(writes(rig.amp).length, 5);
  assert.equal(rig.state().connected, false);
  assert.equal(rig.state().editable, false);
});

test('stopping between two writes keeps a confirmed, editable state', async () => {
  const rig = await loaded();
  let done = 0;
  await assert.rejects(apply(rig, RAIN, { onStep: (p) => { done = p.done; }, cancelled: () => done >= 6 }), (e) => e.cancelled && e.partial && !e.uncertain);
  assert.equal(writes(rig.amp).length, 6);
  assert.equal(rig.state().editable, true);
  assert.deepEqual((await apply(rig)).differences, [], 'it can be finished later');
});

test('stopping before the first write changes nothing', async () => {
  const rig = await loaded();
  await assert.rejects(apply(rig, RAIN, { cancelled: () => true }), (e) => e.cancelled && !e.partial);
  assert.equal(writes(rig.amp).length, 0);
  assert.equal(rig.state().dirty, false);
});

test('another preset is chosen on the amp in the middle', async () => {
  const rig = await loaded();
  atWrite(rig, 3, (frames) => { rig.amp.selected = 7; setTimeout(() => rig.amp.push([0x42, 0x34, 2, 0, 1, 7]), 0); return frames; });
  await assert.rejects(apply(rig), (e) => e.partial === true);
  assert.ok(writes(rig.amp).length <= 4);
  assert.equal(rig.state().editable, false);
  assert.equal(rig.state().current, null);
});

test('another preset is chosen on the amp without a report', async () => {
  const silent = await loaded();
  silent.amp.selected = 7;
  await assert.rejects(apply(silent), /preset was changed on the amp/);
  assert.equal(writes(silent.amp).length, 0, 'found by the first check');

  // The worst case: every write is still confirmed. The last check finds it.
  const late = await loaded();
  let selected = 0;
  late.amp.intercept = (request, frames) => (request.feature === 0x3441 && ++selected === 2 ? frames.map((f) => (f.slice(20, 24) === '4234' ? `${f.slice(0, -2)}07` : f)) : frames);
  await assert.rejects(apply(late), (e) => e.partial && /preset was changed/.test(e.message));
  assert.equal(late.state().editable, false);
});

test('the last check gets no answer', async () => {
  const rig = await loaded();
  let selected = 0;
  rig.amp.intercept = (request, frames) => (request.feature === 0x3441 && ++selected === 2 ? [] : frames);
  await assert.rejects(apply(rig), (e) => e.uncertain && /last check failed/.test(e.message));
  assert.equal(rig.state().editable, false);
});

test('a knob that is turned during the run cannot start a tug-of-war', async () => {
  const rig = await loaded();
  const report = () => { const v = [1, USER, 4, 3, 6, 0, 0, 1, 4, 0, 0, 0xc8, 0x42]; rig.amp.push([0x45, 0x34, v.length, 0, ...v]); };
  rig.amp.intercept = (request, frames) => { if (isEffect(request)) setTimeout(report, 2); return frames; };
  await assert.rejects(apply(rig), (e) => e.partial === true);
  assert.ok(writes(rig.amp).length < 60);
});

test('a tone with impossible settings is refused before anything is sent', async () => {
  const rig = await loaded();
  for (const bad of [null, [], {}, { AMP: ['Nope', {}] }, { AMP: ['US Metal', { Drive: 101 }] }, { AMP: ['US Metal', { Drive: 1.5 }] }, { AMP: ['US Metal', { Drive: '5' }] },
    { AMP: ['US Metal', { Magic: 5 }] }, { AMP: ['TR65 2x12', {}] }, { AMP: 'US Metal' }, { AMP: ['US Metal', []] }, { ...RAIN, XXX: [] }, JSON.parse('{"__proto__":{"AMP":["US Metal",{}]}}')]) {
    await assert.rejects(apply(rig, bad), Error, JSON.stringify(bad));
  }
  assert.equal(rig.amp.received.length, 0);
  assert.equal(rig.state().editable, true);
});

test('quick changes touch one setting, stay in range, and switch reverb on', async () => {
  const rig = await loaded();
  await apply(rig);
  const now = () => rig.state().current;
  const press = async (what, direction) => {
    const step = tweak(effects, now(), what, direction);
    if (step) await apply(rig, step.blocks, { partial: true });
    return step;
  };
  rig.amp.received.length = 0;
  assert.equal((await press('treble', 1)).value, 60);
  assert.equal(writes(rig.amp).length, 1);
  assert.deepEqual(Object.keys((await press('drive', 1)).blocks), ['WAH'], 'the drive block makes the drive here');
  assert.equal((await press('volume', -1)).value, 48);
  for (let i = 0; i < 30; i++) await press('volume', -1);
  assert.equal(tweak(effects, now(), 'volume', -1), null);
  assert.equal(blocksOf(effects, now()).AMP[1].Volume, 0);
  for (let i = 0; i < 12; i++) await press('reverb', -1);
  assert.equal(tweak(effects, now(), 'reverb', -1), null);
  await rig.panel.act('setActive', USER, 7, false);
  assert.equal(tweak(effects, now(), 'reverb', -1), null);
  await press('reverb', 1);
  assert.equal(blocksOf(effects, now()).RVB[1].Mix, 12);
  assert.deepEqual(Object.keys(tweak(effects, { slots: [] }, 'treble', 1) ?? {}), []);
});

test('keeping a tone makes a new preset with its own pickup position', async () => {
  let saved = '{"52":4}';
  const rig = await loaded({ store: { load: () => saved, save: (text) => { saved = text; } } });
  await apply(rig);
  const live = blocksOf(effects, rig.state().current);
  let created = 0;
  await rig.panel.act('saveAs', USER, 'Purple Rain Solo', 0, { pickup: 1, onCreated: (id) => { created = id; } });
  assert.equal(created, 58);
  assert.deepEqual(JSON.parse(saved), { 52: 4, 58: 1 });
  assert.equal(rig.state().current.preset_id, 58);
  assert.deepEqual(blocksOf(effects, rig.state().current), live);
  assert.deepEqual(rig.amp.find(USER), JSON.parse(rig.stored).find((p) => p.preset_id === USER), 'the preset it was tried on is untouched');
});
