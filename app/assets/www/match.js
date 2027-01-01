// Matching a song's tempo: the top of Practice for drums and metronome, and the
// dialog that corrects a song's tempo and key. Nothing here starts a beat, and
// only the Match button sends anything to the amp.
import * as android from './android.js';
import { KEY_LABELS, SPEEDS, TapTempo, TEMPO_LABELS, forAmp, typedBpm } from './core/tempo.js';
import { KEYS, keyText } from './core/keys.js';
import { TUNER_OPEN } from './core/panel.js';
import { $, $$, esc, icon, put } from './view.js';

const TOOL = { drum: 'Drums', metronome: 'Metronome' };
const ROW = ['half', 'less', 'more', 'double'];
const show = (bpm) => String(Math.round(bpm * 10) / 10);

/** `songs` gives the song in use and what is known about it; see songs.js. */
export function createMatch(app, songs) {
  const { panel, run, ask, notify } = app;
  let picked = null; // { song, sound }: chosen here, until another sound is on the amp
  let editing = null; // library key of the song in the dialog
  let speed = 100;
  let about = ''; // what `speed` and the taps belong to
  const tap = new TapTempo();

  /** The song that the buttons are about: the one in the dialog, or else the one in Practice. */
  const subject = (state) => (editing ? songs.describe({ song: editing, entry: null }) : practised(state));
  function practised(state) {
    if (picked && picked.sound !== songs.sound(state)) picked = null;
    const used = songs.inUse(state, picked?.song);
    return used && { ...songs.describe(used), why: picked ? 'Chosen song' : used.entry && !used.song ? 'Setlist song' : 'Song on the amp' };
  }

  // ---- Drawing ----

  const fixer = (where) => `<div class="tool-head"><label for="tempo-${where}">Tempo of the song</label><span data-part="label"></span></div>
    <div class="tempo-row"><button class="button" data-match="half" data-focus="${where}-half">Half</button><button class="step" data-match="less" data-focus="${where}-less" aria-label="1 BPM slower">−</button><input id="tempo-${where}" class="field number" type="text" inputmode="decimal" maxlength="5" autocomplete="off" enterkeyhint="done" data-song-tempo placeholder="BPM"><button class="step" data-match="more" data-focus="${where}-more" aria-label="1 BPM faster">+</button><button class="button" data-match="double" data-focus="${where}-double">Double</button></div>
    <button class="tap-pad" data-tap data-focus="${where}-tap"><strong>Tap the beat</strong><small data-part="taps" aria-live="polite"></small></button>
    <p class="fine" data-part="reset"></p>`;

  function renderFixer(root, where, s) {
    put(root, fixer(where));
    const part = (name) => root.querySelector(`[data-part="${name}"]`);
    part('label').textContent = s.tempo ? TEMPO_LABELS[s.tempo.label] : 'Not known';
    for (const what of ROW) root.querySelector(`[data-match="${what}"]`).disabled = !s.tempo;
    const field = root.querySelector('[data-song-tempo]');
    if (document.activeElement !== field) field.value = s.tempo ? show(s.tempo.bpm) : '';
    const { count, bpm } = tap.result();
    part('taps').textContent = !count ? 'Play the song and tap along' : bpm ? `${show(bpm)} BPM from ${count} taps` : `Keep going, ${4 - count} more`;
    const maybeDouble = s.tempo?.label === 'estimated' && s.tempo.bpm >= 125;
    put(part('reset'), maybeDouble ? 'Estimates are sometimes twice as fast as the song feels. Then tap Half.' : s.own ? `<button class="button" data-match="reset" data-focus="${where}-reset">${s.without ? `Go back to ${show(s.without.bpm)} BPM` : 'Forget this tempo'}</button>` : '');
  }

  function renderPractice(state, group) {
    const tool = TOOL[group];
    $('#match').hidden = !tool;
    $('#match-power').hidden = !tool;
    $('#match-fix').hidden = true;
    if (!tool) return;
    const s = practised(state);
    const now = s ? `${s.id}` : '';
    if (now !== about) { about = now; speed = 100; tap.reset(); }
    if (!s) {
      put($('#match'), '<p class="match-none">Choose a song to play at its tempo.</p><button class="button primary big" data-match="pick" data-focus="match-pick">Match a song</button>');
      return;
    }
    const head = `<button class="match-song" data-match="pick" data-focus="match-pick"><span class="song-text"><small>${s.why}</small><strong>${esc(s.title)}</strong>${s.artist ? `<small>${esc(s.artist)}</small>` : ''}</span><span class="count">Change song</span></button>`;
    if (!s.tempo) put($('#match'), `${head}<p class="match-note">The tempo of this song is not known. Tap along with the song, or type it below.</p>`);
    else {
      const { bpm, problem } = forAmp(s.tempo.bpm, speed);
      const reading = app.reading(`${group}_bpm`);
      const note = problem ? `<p class="match-note warn">${problem}</p>`
        : reading?.value === bpm ? `<p class="match-note ok">${icon('check')}<span>${tool === 'Drums' ? 'The drums are' : 'The metronome is'} set to ${bpm} BPM</span></p>`
          : `<p class="match-note">Sets the tempo only. Turn the ${tool.toLowerCase()} on or off here:</p>`;
      put($('#match'), `${head}<div class="segments speeds" role="group" aria-label="Practice speed">${SPEEDS.map((p) => `<button data-match="speed" data-speed="${p}" data-focus="speed-${p}" aria-pressed="${p === speed}"><b>${p}%</b><small>${forAmp(s.tempo.bpm, p).bpm} BPM</small></button>`).join('')}</div>
        <button class="button primary big" data-request data-match="set" data-focus="match-set" data-off="${!!problem}">Match ${esc(s.title)}, ${bpm} BPM</button>${note}`);
    }
    $('#match-fix').hidden = false;
    renderFixer($('#match-fix'), 'practice', s);
  }

  function renderDialog() {
    if (!editing || !$('#facts-dialog').open) return;
    const s = songs.describe({ song: editing, entry: null });
    $('#facts-song').textContent = `${s.title}, ${s.artist}`;
    renderFixer($('#facts-tempo'), 'dialog', s);
    put($('#facts-key'), `<div class="tool-head"><label for="song-key">Key that sounds</label><span>${s.key ? KEY_LABELS[s.key.label] : 'Not known'}</span></div>
      <span class="select"><select id="song-key" class="field" data-focus="song-key"><option value="">Not known</option>${KEYS.map((k) => `<option value="${k}"${k === s.key?.key ? ' selected' : ''}>${keyText(k)}</option>`).join('')}</select>${icon('down')}</span>${s.ownKey ? `<p class="fine"><button class="button" data-match="reset-key" data-focus="reset-key">${s.keyWithout ? `Go back to ${keyText(s.keyWithout.key)}` : 'Forget this key'}</button></p>` : ''}`);
    $('#song-key').value = s.key?.key ?? '';
  }

  /** The line under a song's name on its page. */
  function line(key) {
    const { tempo } = songs.describe({ song: key, entry: null });
    return `<div class="song-tempo"><button class="tempo-line" data-match="edit" data-focus="tempo-edit"><strong>${tempo ? `${show(tempo.bpm)} BPM` : 'Tempo not known'}${icon('next')}</strong><small>${tempo ? TEMPO_LABELS[tempo.label] : 'Tap or type it'}<span class="unseen">. Change the tempo or key</span></small></button>${tempo ? '<button class="button" data-match="practice" data-focus="tempo-practice">Practice at this tempo</button>' : ''}</div>`;
  }

  // ---- Choosing a song ----

  function renderPicker() {
    const query = $('#song-picker-search').value;
    const row = (s) => { const { tempo } = songs.describe({ song: s.key, entry: null }); return `<button class="song" data-match="picked" data-key="${esc(s.key)}"><span class="song-text"><strong>${esc(s.song)}</strong><small><span class="who">${esc(s.artist)}</span></small></span><span class="count">${tempo ? `${show(tempo.bpm)} BPM` : ''}</span></button>`; };
    const { title, items } = songs.choices(query);
    put($('#song-picker-list'), items.length ? `${title ? `<h3>${title}</h3>` : ''}<div class="songs">${items.map(row).join('')}</div>` : `<p class="empty">${query.trim() ? 'No song or artist matches. Check the spelling, or try only one word.' : 'Type a song or an artist.'}</p>`);
  }

  // ---- Actions ----

  function store(action) {
    try { action(); } catch (error) { notify(error.message || 'The phone could not store this.', 'error'); }
    app.render();
    renderDialog();
  }
  function setTempo(bpm) { const s = subject(app.snapshot()); if (s && bpm) store(() => s.set(bpm)); }
  const byHand = (bpm) => { tap.reset(); setTempo(bpm); };

  async function set() {
    const s = practised(app.snapshot());
    const { group } = app.practice();
    if (!s?.tempo || !TOOL[group] || panel.busy) return;
    // Any action would close the tuner. Only the player does that.
    if (panel.tuner.phase !== 'closed') { notify(TUNER_OPEN, 'error'); return; }
    const { bpm, problem } = forAmp(s.tempo.bpm, speed);
    if (problem) { notify(problem, 'error'); return; }
    const send = (loopOk) => run(`Setting ${bpm} BPM`, async () => {
      try { return await panel.act('matchTempo', group, bpm, { loopOk }); } catch (error) {
        if (error.loop === 'stored') return { question: error.message };
        if (!error.loop) app.toolRead(`${group}_bpm`, null);
        throw error;
      }
    });
    let result = await send(false);
    if (result?.question) {
      if (!await ask('Change the tempo?', result.question, 'Change tempo')) return;
      result = await send(true);
    }
    if (!result || result.question) return;
    app.toolRead(`${group}_bpm`, result);
    notify(`${TOOL[group]} set to ${result.value} BPM for ${s.title}`, 'done');
    app.render();
  }

  function practise(song) {
    picked = { song, sound: songs.sound(app.snapshot()) };
    if (!TOOL[app.practice().group]) app.practice('metronome');
    speed = 100;
    tap.reset();
    app.showTab('practice');
  }

  const DO = {
    set, pick: () => { $('#song-picker-search').value = ''; renderPicker(); $('#song-picker-dialog').showModal(); $('#song-picker-list').scrollTop = 0; },
    picked: (d) => { picked = { song: d.key, sound: songs.sound(app.snapshot()) }; $('#song-picker-dialog').close(); app.render(); },
    speed: (d) => { speed = Number(d.speed); app.render(); },
    practice: () => practise(songs.shown()),
    edit: () => { editing = songs.shown(); tap.reset(); $('#facts-dialog').showModal(); renderDialog(); },
    half: (d, s) => byHand(s.tempo.bpm / 2), double: (d, s) => byHand(s.tempo.bpm * 2),
    less: (d, s) => byHand(Math.ceil(s.tempo.bpm) - 1), more: (d, s) => byHand(Math.floor(s.tempo.bpm) + 1),
    reset: (d, s) => { tap.reset(); store(s.reset); },
    'reset-key': () => store(() => songs.setKey(editing, null)),
  };

  function tapped(at) {
    const { bpm } = tap.add(at);
    if (bpm) setTempo(bpm); else { app.render(); renderDialog(); }
  }
  // At the moment the finger lands: a click comes only when it lifts.
  document.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button || !event.target.closest?.('[data-tap]')) return;
    android.haptic('tick');
    tapped(event.timeStamp);
  });
  document.addEventListener('click', (event) => { if (event.detail === 0 && event.target.closest?.('[data-tap]')) tapped(event.timeStamp); });
  document.addEventListener('input', (event) => {
    if (event.target.id === 'song-picker-search') { renderPicker(); return; }
    if (!event.target.matches('[data-song-tempo]')) return;
    const bpm = typedBpm(event.target.value);
    if (bpm) byHand(bpm);
  });
  document.addEventListener('change', (event) => {
    const field = event.target;
    if (field.id === 'song-key') store(() => songs.setKey(editing, field.value || null));
    if (!field.matches('[data-song-tempo]')) return;
    if (field.value.trim() && !typedBpm(field.value)) notify('Type a tempo from 20 to 400 BPM.', 'error');
    const s = subject(app.snapshot());
    field.value = s?.tempo ? show(s.tempo.bpm) : '';
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches?.('[data-song-tempo]')) event.target.blur(); });
  $('#facts-dialog').addEventListener('close', () => { editing = null; tap.reset(); app.render(); });

  return {
    renderPractice, line, openScales: songs.openScales,
    forget: () => { picked = null; },
    click(d) {
      const s = subject(app.snapshot());
      if ([...ROW, 'reset'].includes(d.match) && !s) return;
      if (ROW.includes(d.match) && !s.tempo) return;
      void DO[d.match](d, s);
    },
  };
}
