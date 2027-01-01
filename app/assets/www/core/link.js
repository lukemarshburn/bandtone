// One control connection to the amp: a single request in flight, strict reply
// matching, heartbeat echo. Never repeats a request.
//
// The transport needs: send(hex) -> Promise (resolves when the Bluetooth write
// completes), maxWrite (bytes), and it calls link.receive(hex) / link.close().
import { fromHex, toHex, u16 } from './bytes.js';
import { packetFor, Reassembler } from './protocol.js';
import { assertAllowed } from './safety.js';

const HEARTBEAT = 0x0002;
const HEARTBEAT_ECHO = '00DD04000100040002000000';
const TUNER_STREAM = 0x3106;
const isTuner = (feature) => (feature >= 0x3100 && feature <= 0x3107) || feature === 0x3804;

const DEFAULT_TIMING = {
  reply: 8000, // whole exchange
  afterProblem: 1500, // keep listening after a bad reply, so it cannot leak into the next request
  afterMismatch: 3000, // keep waiting for the right value after a wrong one
  ackGrace: 2000, // only for the selection/detail reads
  settle: 150, // catch a contradicting report right after a setting is confirmed
  echoQuiet: 150, // let any answer to a heartbeat echo pass before the next request
};

export class LinkClosed extends Error {}

export class Link {
  constructor(transport, { timing = {}, now = () => Date.now() } = {}) {
    this.transport = transport;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.reassembler = new Reassembler(now);
    this.closed = false;
    this.closeReason = '';
    this.active = null;
    this.gate = Promise.resolve();
    this.echoWanted = false;
    this.onReport = () => {}; // (feature, valueHex) not claimed by the active request
    this.onTuner = () => {}; // the same for the tuner's features, and every measurement it streams
    this.onPacket = () => {}; // ('sent' or 'received', hex), for the tuner's log
  }

  /** Run jobs strictly one after another. */
  serial(job) {
    const result = this.gate.then(job);
    this.gate = result.catch(() => {});
    return result;
  }

  close(reason = 'The connection to the amp was lost.') {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    this.active?.abort(reason);
  }

  receive(hex) {
    if (this.closed) return;
    let raw;
    try { raw = fromHex(hex); } catch { return; }
    this.onPacket('received', hex);
    // Tuner measurements arrive ten times a second. They answer no request, so not
    // even a damaged one may reach the request that is waiting.
    if (raw.length >= 12 && raw.length <= 24 && u16(raw, 2) === 3 && raw[4] === 1 && u16(raw, 10) === TUNER_STREAM) {
      if (raw.length === 24 && u16(raw, 6) === 16 && !u16(raw, 8) && u16(raw, 12) === 10) this.onTuner(TUNER_STREAM, toHex(raw.subarray(14)));
      return;
    }
    const message = this.reassembler.push(raw);
    if (!message) return;
    const active = this.active;
    const inWindow = active && message.startedAt > active.sentAfter;
    if (message.kind === 'ack') { if (inWindow) active.ack(); return; }
    if (message.kind === 'error') { if (inWindow) active.problem(message.message, message.refused); return; }
    for (const { feature, value_hex } of message.features) {
      if (feature === HEARTBEAT) { if (message.command === 3 && !value_hex) this.wantEcho(); continue; }
      if (feature === TUNER_STREAM) this.onTuner(feature, value_hex);
      else if (inWindow && feature === active.request.response_feature) active.report(value_hex);
      else if (isTuner(feature)) this.onTuner(feature, value_hex);
      else this.onReport(feature, value_hex);
    }
  }

  // JBL One answers each heartbeat with this command 4 frame. Seen on a Trio;
  // not yet confirmed on a Solo. It waits its turn between requests, so an
  // answer to it cannot pass for the answer to a setting.
  wantEcho() {
    if (this.echoWanted) return;
    this.echoWanted = true;
    void this.serial(async () => {
      this.echoWanted = false;
      if (this.closed) return;
      try { await this.send(HEARTBEAT_ECHO); } catch { /* A real failure also closes the link. */ }
      await new Promise((done) => { setTimeout(done, this.timing.echoQuiet); });
    });
  }

  send(hex) {
    this.onPacket('sent', hex);
    return this.transport.send(hex);
  }

  /**
   * Send one request and wait for its answer. Resolves with
   * {verified, sent, acknowledged, refused, matches, reports, errors, setting_writes};
   * it rejects only when nothing was sent. `tuner` allows the packets that open
   * and close the amp's tuner page; only core/tuner.js may ask for that.
   */
  exchange(request, matcher, options = {}) {
    return this.serial(() => {
      if (this.closed) throw new LinkClosed(this.closeReason);
      assertAllowed(request, options);
      const packet = packetFor(request);
      if (packet.length > this.transport.maxWrite) {
        throw new Error('The Bluetooth connection only allows short messages, so this could not be sent. Disconnect and connect again.');
      }
      return this.run(request, packet, matcher, options);
    });
  }

  run(request, packet, matcher, { ackOptional = false, reply = this.timing.reply } = {}) {
    return new Promise((resolve) => {
      const { timing } = this;
      const errors = [];
      const reports = [];
      const matches = [];
      let acknowledged = false;
      let refused = false;
      let deadline;
      let timer;
      let graceOver = false;
      let settling = false;

      const finish = () => {
        clearTimeout(timer);
        this.active = null;
        if (!matches.length && !errors.length) errors.push(reports.length ? 'the amp reported a different value' : 'the amp did not answer');
        if (!matches.length && this.reassembler.incompleteSince(active.sentAfter)) errors.push('part of the reply was missing');
        const ackOk = acknowledged || request.command === 1 || (ackOptional && !request.setting_write);
        if (!ackOk) errors.push('the amp did not acknowledge the request');
        resolve({
          action: request.action, verified: matches.length > 0 && ackOk && !errors.length, sent: true, acknowledged, refused,
          setting_writes: Number(request.setting_write), matches, reports, errors,
        });
      };
      const endWithin = (ms) => {
        const at = performance.now() + ms;
        if (deadline !== undefined && at >= deadline) return;
        deadline = at;
        clearTimeout(timer);
        timer = setTimeout(finish, ms);
      };
      const check = () => {
        if (settling || errors.length || !matches.length) return;
        if (!acknowledged && request.command !== 1 && !graceOver) return;
        if (!request.setting_write) { finish(); return; }
        settling = true;
        endWithin(timing.settle);
      };
      const active = {
        request,
        sentAfter: this.reassembler.sequence,
        ack: () => { acknowledged = true; check(); },
        report: (valueHex) => {
          reports.push(valueHex);
          let ok = false;
          try { ok = matcher(valueHex) === true; } catch { /* Not a match. */ }
          if (ok) matches.push(valueHex); else if (!matches.length) endWithin(timing.afterMismatch);
          if (ok && ackOptional && !acknowledged) setTimeout(() => { graceOver = true; if (this.active === active) check(); }, timing.ackGrace);
          check();
        },
        problem: (message, no = false) => { errors.push(message); refused ||= no; endWithin(timing.afterProblem); },
        abort: (message) => { errors.push(message); finish(); },
      };
      this.active = active;
      endWithin(reply);
      this.send(toHex(packet)).catch((error) => {
        if (this.active === active) active.abort(`Bluetooth could not deliver the request (${error.message})`);
      });
    });
  }
}
