// The amp's own tuner, shown on the phone. The amp is muted while its tuner page
// is open, so the main job here is to close that page again, whatever happens.
//
// The steps come from docs/protocol.md upstream ("Tuner session"). They were seen
// on a Trio and are not confirmed on a Solo, so each one may fail.
import { floatFrom, fromHex, toHex } from './bytes.js';
import { buildRead, buildSet, decodeResponse } from './onboard.js';
import { REFERENCE } from './pitch.js';
import { TunerLog } from './tuner_log.js';

const ENABLED = 0x3100;
const STREAM = 0x3106;
const REFERENCE_PITCH = 0x3103;
const PAGE_QUERY = 0x3803;
const PAGE = 0x3804;
const TUNER_PAGE = 1;
const [FREE, , APP] = [0, 1, 2]; // who uses the page; 1 is the amp itself
/** An off write changes nothing when it is repeated, so this one sequence may be. */
const STOP_TRIES = 3;

const TIMING = {
  write: 2000, off: 1200, read: 900,
  settle: 500, // before a page that is unexpectedly in use by the app is believed
  first: 4000, // from "on" to the first measurement
  gap: 3000, // between measurements; they also come without a signal
  check: 250,
};

const HOW_TO_UNMUTE = 'Leave the tuner on the amp itself to hear your guitar again. Turning the amp off and on also works, but loses changes that are not saved.';
const SOUND_IS_BACK = 'The amp confirmed that its tuner is closed, so you can play again.';
const WHY = {
  refused: 'The amp did not open its tuner for the app.',
  silent: 'The amp did not answer when the app asked for its tuner.',
  off: 'The amp opened its tuner page, but did not turn the tuner on.',
  nothing: 'The amp opened its tuner, but sent no readings.',
  stopped: 'The amp stopped sending readings.',
  left: 'The amp closed its tuner by itself.',
};

/** A reason to stop opening. `kind` is a key of WHY; without one the player closed it. */
class Stop extends Error { constructor(kind) { super(kind ?? 'closed'); this.kind = kind; } }

/** One measurement, or null if the value is not one. */
export function decodeMeasurement(valueHex) {
  if (valueHex.length !== 20) return null;
  const raw = fromHex(valueHex);
  const [frequency, result] = [floatFrom(raw, 0), floatFrom(raw, 5)];
  if (!Number.isFinite(frequency) || !Number.isFinite(result) || frequency < 0) return null;
  return { frequency, string: raw[4], result, signal: raw[9] !== 0 };
}

export class Tuner {
  /** `hold(job)` keeps every other operation away while `job` talks to the amp. */
  constructor({ hold, busy = () => false, now = () => performance.now(), timing = {} }) {
    this.hold = hold;
    this.busy = busy;
    this.now = now;
    this.timing = { ...TIMING, ...timing };
    this.log = new TunerLog(now);
    this.link = null;
    this.phase = 'closed'; // closed, opening, waiting (for the first measurement), live, closing
    this.owner = null; // 'app', or 'amp' when the player opened the tuner there
    this.problem = null; // { kind, message, muted } of the last attempt
    this.reference = REFERENCE.usual;
    this.waiting = []; // who wants to know when it is closed
    this.leftOpen = false; // the app could not close the page, for example because the connection ended
    this.onChange = () => {};
    this.onMeasurement = () => {};
    this.onLostPage = () => {}; // problem, when a page that was left open cannot be closed after connecting again
    this.mayFollow = () => false; // may the screen show a tuner that was opened on the amp?
  }

  attach(link, demo = false) {
    this.link = link;
    this.demo = demo;
    this.page = null; // who uses the page, as far as the amp has told
    this.checked = false;
    this.reclaimed = false;
    this.ignoring = false; // a closed tuner whose measurements still arrive
    this.measuredAt = -Infinity;
    link.onTuner = (feature, valueHex) => this.report(feature, valueHex);
    link.onPacket = (direction, hex) => this.log[direction](hex);
  }

  /** The connection is gone. Returns true when the amp may still be muted. */
  detach() {
    const open = this.holding;
    if (open) { this.noteLeft(true); this.log.note('The connection ended.'); }
    this.link = null;
    this.rest(null);
    return open;
  }

  /** Worth knowing for the next connection, but not about a simulated amp. */
  noteLeft(open) { if (!this.demo) this.leftOpen = open; }

  /** The app has the amp's tuner page open, so the amp is muted because of the app. */
  get holding() { return this.phase !== 'closed' && this.owner === 'app'; }

  enter(phase) { this.phase = phase; this.onChange(); }

  /** Back to doing nothing. */
  rest(problem) {
    clearInterval(this.watchdog);
    clearTimeout(this.doubt);
    this.owner = null;
    this.closing = null;
    this.problem = problem;
    this.ignoring = true;
    this.log.end();
    if (this.phase !== 'closed') this.enter('closed');
    this.waiting.splice(0).forEach((done) => done());
  }

  // ---- Talking to the amp ----

  /**
   * Set one byte pair or byte. Returns 'confirmed' (the amp reports the value),
   * 'taken' (acknowledged without a report), 'other', 'refused' or 'silent'.
   * This does not go through Controls: a failure here says nothing about the
   * tone, so it must not end the editing of one.
   */
  async set(feature, value, reply) {
    const value_hex = toHex(value);
    const request = { action: 'tuner', command: 2, feature, value_hex, setting_write: true, response_feature: feature };
    const result = await this.link.exchange(request, (raw) => raw === value_hex, { tuner: true, reply });
    // The amp may mention its other pages in passing.
    const last = result.reports.filter((raw) => feature !== PAGE || this.notePage(raw)).at(-1);
    if (result.refused) return 'refused';
    if (last) return last === value_hex ? 'confirmed' : 'other';
    return result.acknowledged ? 'taken' : 'silent';
  }

  /** The raw answer to a question, or null. */
  async ask(request) {
    const length = [REFERENCE_PITCH, PAGE_QUERY].includes(request.feature) ? 4 : 2;
    const mine = (raw) => raw.length === length && (request.feature !== PAGE_QUERY || raw.startsWith(request.value_hex));
    const result = await this.link.exchange(request, mine, { tuner: true, ackOptional: true, reply: this.timing.read });
    return result.verified ? result.matches.at(-1) : null;
  }

  async isOn() {
    const value = await this.ask({ action: 'read_tuner', command: 1, feature: ENABLED, value_hex: '', setting_write: false, response_feature: ENABLED });
    return value === null ? null : value !== '00';
  }

  async askPage() {
    const value = await this.ask({ action: 'read_page', command: 2, feature: PAGE_QUERY, value_hex: toHex([TUNER_PAGE]), setting_write: false, response_feature: PAGE });
    if (value !== null) this.notePage(value);
    return value === null ? null : this.page;
  }

  /** Each amp setting that JBL One also reads before it turns the tuner on. Nothing is changed. */
  async readSettings(check) {
    this.told = new Set();
    for (const control of ['tuner_instrument', 'tuner_mode', 'tuner_tuning', 'tuner_reference_hz']) {
      const request = buildRead(control);
      if (this.told.has(request.feature)) continue; // the amp may answer all four at once
      const value = await this.ask(request);
      check();
      if (value !== null) this.noteSetting(request.feature, value);
      else if (control === 'tuner_instrument') this.told.add(buildRead('tuner_mode').feature).add(buildRead('tuner_tuning').feature); // not needed; do not keep the amp muted for them
    }
    if (!this.told.has(REFERENCE_PITCH)) this.log.note('The reference pitch is not known. 440 Hz is assumed.');
  }

  noteSetting(feature, valueHex) {
    this.told?.add(feature);
    if (feature !== REFERENCE_PITCH) return;
    try {
      const { value } = decodeResponse(feature, fromHex(valueHex));
      if (value >= REFERENCE.min && value <= REFERENCE.max) { this.reference = value; this.onChange(); }
    } catch { /* Keep the last one. */ }
  }

  notePage(valueHex) {
    const raw = fromHex(valueHex);
    if (raw.length !== 2 || raw[0] !== TUNER_PAGE) return false;
    this.page = raw[1];
    return true;
  }

  // ---- Opening ----

  /** Resolves when the amp streams or the attempt has been undone; see `phase` and `problem`. */
  async open() {
    if (!this.link) throw new Error('Connect to your amp first');
    if (this.phase !== 'closed') return;
    const { link } = this;
    this.log.begin('Opening the tuner');
    Object.assign(this, { problem: null, cancelled: false, left: false, entered: false, reference: REFERENCE.usual, measuredAt: -Infinity });
    this.owner = 'app';
    this.enter('opening');
    let asked = false;
    const check = () => {
      if (this.link !== link || this.cancelled) throw new Stop();
      if (this.left) throw new Stop('left');
    };
    try {
      // A loop that is being recorded would end up with a hole or stop.
      const loop = await this.ask(buildRead('looper_recording_state'));
      check();
      if (['01', '02', '03'].includes(loop)) {
        this.rest({ kind: 'recording', message: 'A loop is being recorded. Stop the recording first, then open the tuner.' });
        return;
      }
      asked = true;
      const page = await this.set(PAGE, [TUNER_PAGE, APP], this.timing.write);
      this.log.note(`Tuner page: ${page}`);
      check();
      if (page === 'silent') throw new Stop('silent');
      if (page === 'refused' || page === 'other') throw new Stop('refused');
      this.entered = true;
      await this.readSettings(check);
      const on = await this.set(ENABLED, [1], this.timing.write);
      this.log.note(`Tuner on: ${on}`);
      check();
      if (on === 'refused') throw new Stop('off');
      const reads = await this.isOn();
      check();
      // The measurements are the real proof, so an unanswered question is no failure yet.
      if (this.measuredAt === -Infinity && (reads === false || on === 'silent')) throw new Stop('off');
      this.watch();
      this.enter(this.measuredAt === -Infinity ? 'waiting' : 'live');
    } catch (error) {
      if (this.link !== link) return; // detach() has already cleaned up
      if (!(error instanceof Stop)) this.log.note('Bluetooth error');
      const kind = error instanceof Stop ? error.kind : 'silent';
      if (asked) await this.undo(kind, { entered: this.entered });
      else this.rest(kind ? { kind, message: WHY[kind] } : null);
    }
  }

  /** Notice when the measurements never come, or stop coming. */
  watch() {
    const since = this.now();
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => {
      const none = this.measuredAt < since && this.phase === 'waiting';
      if (this.now() - Math.max(since, this.measuredAt) <= (none ? this.timing.first : this.timing.gap)) return;
      clearInterval(this.watchdog);
      if (this.owner === 'amp') this.rest(null); else void this.close(none ? 'nothing' : 'stopped');
    }, this.timing.check);
    this.watchdog.unref?.();
  }

  // ---- Closing ----

  /**
   * Close the tuner page and make sure of it. Resolves with true when the amp is
   * no longer held by the app. Safe to call at any time and more than once.
   */
  close(kind) {
    if (this.phase === 'closed') return Promise.resolve(!this.problem?.muted);
    if (this.phase === 'opening' || (this.phase === 'closing' && !this.closing)) { // open() undoes it itself
      this.cancelled = true;
      return new Promise((done) => { this.waiting.push(done); }).then(() => !this.problem?.muted);
    }
    this.closing ??= this.hold(() => this.undo(kind)).then(() => !this.problem?.muted);
    return this.closing;
  }

  /** The player asks for another try after closing was not confirmed. */
  async closeAgain() {
    if (!this.link || this.phase !== 'closed') return;
    this.log.resume('Closing again');
    this.owner = 'app';
    await this.hold(() => this.undo());
  }

  /** Stop showing a tuner that the player opened on the amp. It stays open there. */
  letGo() { if (this.owner === 'amp' && this.phase === 'live') { this.rest(null); this.ignoring = false; } }

  async undo(kind, { entered = true } = {}) {
    const { link } = this;
    clearInterval(this.watchdog);
    this.log.note(kind ? `Problem: ${WHY[kind]}` : 'Closing');
    this.enter('closing');
    let free = false;
    try {
      for (let i = 1; i <= STOP_TRIES && !free && this.link === link; i += 1) {
        free = await this.stop();
        this.log.note(free ? 'The tuner page is closed' : `Closing was not confirmed, try ${i}`);
        // An amp that refused to open the page is not muted by it.
        if (!free && kind === 'refused' && !entered && this.page !== APP) free = true;
      }
    } catch { /* Only a closed connection ends up here. */ }
    if (this.link !== link) return;
    this.noteLeft(!free);
    const why = kind ? `${WHY[kind]} ` : '';
    this.rest(!free ? { kind: kind ?? 'open', muted: true, message: `${why}The amp did not confirm that its tuner is closed, so it may still be muted. ${HOW_TO_UNMUTE}` }
      : kind ? { kind, message: `${why}${SOUND_IS_BACK}` } : null);
  }

  /** The stop sequence, once. True when the amp shows that it worked. */
  async stop() {
    const off = await this.set(ENABLED, [0], this.timing.off);
    const page = await this.set(PAGE, [TUNER_PAGE, FREE], this.timing.off);
    if (off !== 'confirmed' && await this.isOn()) return false;
    if (page === 'confirmed') return true;
    const known = this.page !== null;
    const user = await this.askPage();
    if (user !== null) return user !== APP;
    // An amp that never says who uses the page can only acknowledge.
    return page === 'taken' && !known && off !== 'silent';
  }

  /**
   * Once after connecting: a page that this app still holds, for example since the
   * connection was lost, would keep the amp muted. One that the player opened on
   * the amp is left alone.
   */
  async recover() {
    if (this.checked || this.phase !== 'closed') return;
    this.checked = true;
    const { link } = this;
    const left = this.leftOpen && !this.demo;
    const on = await this.isOn();
    if (this.link !== link || (!left && !on && this.page !== APP)) return;
    const user = this.page === APP ? APP : await this.askPage();
    if (this.link !== link) return;
    if (user !== APP && !(left && user === null && on !== false)) { this.noteLeft(false); return; }
    this.log.resume('Closing a tuner page that was left open');
    this.owner = 'app';
    await this.undo();
    if (this.problem) this.onLostPage(this.problem);
  }

  // ---- What the amp sends by itself ----

  report(feature, valueHex) {
    if (feature === STREAM) this.measured(valueHex);
    else if (feature === PAGE) { if (this.notePage(valueHex)) this.pageChanged(); }
    else if (feature !== ENABLED) this.noteSetting(feature, valueHex);
    else if (valueHex === '00') this.wasClosed();
  }

  pageChanged() {
    if (this.page === FREE) this.wasClosed();
    else if (this.page === APP) this.doubtPage();
    else this.ignoring = false; // opened on the amp just now
  }

  /** The amp says that the app uses a page which the app has closed. If that lasts, close it, once. */
  doubtPage() {
    clearTimeout(this.doubt);
    if (this.phase !== 'closed' || !this.checked || this.reclaimed) return;
    this.doubt = setTimeout(() => {
      if (this.page !== APP || this.phase !== 'closed') return;
      if (this.busy()) { this.doubtPage(); return; }
      this.reclaimed = true;
      this.checked = false;
      void this.hold(() => this.recover()).then(() => { this.reclaimed = !!this.problem?.muted; });
    }, this.timing.settle);
  }

  wasClosed() {
    if (this.owner === 'amp') this.rest(null);
    else if (this.phase === 'opening') this.left ||= this.entered && this.page === FREE;
    else if (this.phase === 'waiting' || this.phase === 'live') void this.close('left');
  }

  measured(valueHex) {
    const measurement = decodeMeasurement(valueHex);
    if (!measurement) return;
    const quiet = this.now() - this.measuredAt > this.timing.gap;
    this.measuredAt = this.now();
    if (this.phase === 'closed') {
      // The player opened the tuner on the amp. Not after closing it here, until it has been quiet.
      if (quiet) this.ignoring = false;
      if (this.ignoring || !this.mayFollow()) return;
      this.log.begin('The tuner was opened on the amp');
      this.problem = null;
      this.owner = 'amp';
      this.watch();
      this.enter('live');
    } else if (this.phase === 'waiting') this.enter('live');
    if (this.phase === 'live') this.onMeasurement(measurement);
  }

  // ---- Reference pitch: the amp's own setting ----

  /** Resolves with true when the amp has taken it. `reference` is then the new one. */
  async setReference(hz) {
    const request = buildSet('tuner_reference_hz', hz);
    const result = await this.link.exchange(request, (raw) => raw === request.value_hex, { reply: this.timing.write });
    if (result.verified) this.reference = hz;
    else {
      const now = await this.ask(buildRead('tuner_reference_hz'));
      if (now !== null) this.noteSetting(REFERENCE_PITCH, now);
    }
    return this.reference === hz;
  }
}
