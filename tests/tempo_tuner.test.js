// Song tempos while the amp's tuner is open. The amp is muted then, so nothing
// about a tempo may end the tuning or hold up the unmuting.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READ_FEATURES } from '../app/assets/www/core/onboard.js';
import { connect, sleep, writes } from './support.js';

const ON = '00DD0200010005000031010001';
const OFF = '00DD0200010005000031010000';
const FREE = '00DD020001000600043802000100';
const until = async (test, text) => { for (let i = 0; i < 400 && !test(); i += 1) await sleep(5); assert.ok(test(), text ?? 'timed out'); };
const metronome = (amp) => amp.tools.get(READ_FEATURES.metronome_bpm)[0];
const tempoWrites = (amp) => writes(amp).filter((h) => parseInt(h.slice(18, 20) + h.slice(16, 18), 16) === READ_FEATURES.metronome_bpm);

async function rig() {
  const r = connect();
  Object.assign(r.panel.tuner.timing, { write: 60, off: 40, read: 30, first: 120, gap: 100, check: 10, settle: 20 });
  r.amp.measureEvery = 10;
  r.tuner = r.panel.tuner;
  await r.panel.act('refresh');
  await r.panel.act('load', 52);
  r.amp.received.length = 0;
  return r;
}
const open = async (r) => { await r.panel.act('openTuner'); await until(() => r.tuner.phase === 'live'); };

test('a followed tempo waits until the tuner is closed', async () => {
  const r = await rig();
  await open(r);
  const sent = r.amp.received.length;
  let result = null;
  const done = r.panel.followTempo(77).then((x) => { result = x; });
  await sleep(400);
  assert.equal(r.tuner.phase, 'live', 'still tuning');
  assert.equal(r.amp.received.length, sent, 'nothing at all was sent');
  assert.equal(result, null);
  assert.equal(await r.tuner.close(), true);
  await done;
  assert.equal(result, 'set');
  assert.equal(metronome(r.amp), 77);
  const order = r.amp.received;
  assert.ok(order.indexOf(tempoWrites(r.amp)[0]) > order.indexOf(FREE), 'after the sound is back');
  assert.equal(r.amp.tunerPage, 0);
  r.amp.stop();
});

test('opening the tuner while a tempo is on its way: the tuner stays, the tempo comes later', async () => {
  const r = await rig();
  const done = r.panel.followTempo(77);
  await r.panel.act('openTuner');
  await until(() => r.tuner.phase === 'live');
  await sleep(250);
  assert.equal(r.tuner.phase, 'live');
  const { received } = r.amp;
  const on = received.indexOf(ON);
  assert.ok(!received.slice(on).some((h) => tempoWrites(r.amp).includes(h)), 'no tempo while muted');
  await r.tuner.close();
  assert.equal(await done, 'set');
  assert.equal(metronome(r.amp), 77);
  assert.equal(received.filter((h) => h === OFF).length, 1);
  r.amp.stop();
});

test('closing the tuner sends nothing in between, also when a tempo waits', async () => {
  const r = await rig();
  await open(r);
  const done = r.panel.followTempo(77);
  const from = r.amp.received.length;
  await r.tuner.close();
  assert.deepEqual(r.amp.received.slice(from, from + 2), [OFF, FREE]);
  assert.equal(r.amp.received.length, from + 2, 'unmuted before anything else');
  await done;
  r.amp.stop();
});

test('a waiting tempo ends with the next song, and with the connection', async () => {
  const r = await rig();
  await open(r);
  let other = false;
  const first = r.panel.followTempo(77, { cancelled: () => other });
  const second = r.panel.followTempo(88);
  other = true;
  assert.equal(await first, 'cancelled');
  assert.equal(r.tuner.phase, 'live');
  r.link.close('lost');
  r.panel.detach();
  assert.equal(await second, 'cancelled');
  assert.equal(metronome(r.amp), 90);
  r.amp.stop();
});

test('matching by hand closes the app’s own tuner first, and is refused for one opened on the amp', async () => {
  const r = await rig();
  await open(r);
  assert.equal((await r.panel.act('matchTempo', 'metronome', 77)).value, 77);
  assert.equal(r.tuner.phase, 'closed');
  assert.equal(r.amp.tunerPage, 0);
  assert.ok(r.amp.received.indexOf(tempoWrites(r.amp)[0]) > r.amp.received.indexOf(FREE));
  await sleep(150);
  Object.assign(r.tuner, { phase: 'live', owner: 'amp' });
  const before = r.amp.received.length;
  await assert.rejects(r.panel.act('matchTempo', 'metronome', 99), /tuner is open/);
  assert.equal(r.amp.received.length, before);
  Object.assign(r.tuner, { phase: 'closed', owner: null });
  r.amp.stop();
});
