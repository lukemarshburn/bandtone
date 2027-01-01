// Setlists and play mode. Switching songs is one guarded preset load; whole
// tones are never sent from here.
import * as android from './android.js';
import { keySpoken, keyText } from './core/keys.js';
import { PICKUPS } from './core/pickups.js';
import { Player, Setlists, statusOf } from './core/setlists.js';
import { forAmp, typedBpm } from './core/tempo.js';
import { $, dots, esc, fillField, icon, pageHead, plural, put, sleep, switchRow, where } from './view.js';

const TROUBLE = { gone: 'Its preset is not on this amp. Tap to choose one.', renamed: 'Its preset has another name now. Tap to choose one.' };

const NOTICE = 400; // ms that a switch stays visible at least; the amp is often faster
const GLOW = 900; // ms that the new song stands out
const FOLLOW_AFTER = 450; // ms on a song before the metronome follows it, so that browsing sends nothing

export function createSetlists(app) {
  const { panel, snapshot, ask, notify, openName, displayName, isUser } = app;
  let setlists = new Setlists();
  let open = null; // ID of the setlist that is shown
  let editing = null; // ID of the entry in the dialog
  let picking = null; // what the picker shows and does
  let player = null;
  let switching = null; // { from, to, button } while play mode shows a switch
  let beside = null; // the songs on the two buttons when that switch began
  let glow;
  let inDemo = false;
  let following = null; // the song whose tempo the metronome is taking over: { entry, text }
  let resume = null; // play mode to return to after the connection was lost

  const pickup = (state, entry) => (statusOf(entry, state.presets) === 'ok' ? PICKUPS.find((p) => p.position === state.pickups[entry.preset_id]) : undefined);
  /** Run a change. Storage problems and limits are shown, never thrown. */
  function change(action) {
    try { return action() ?? true; } catch (error) { notify(error.message || 'The phone could not store this.', 'error'); return undefined; }
  }

  // ---- Lists ----

  function render(state) {
    const list = setlists.get(open);
    put($('#setlists'), list ? page(list, state) : overview());
    if ($('#picker-dialog').open) renderPicker();
  }

  const listRow = (l, action) => `<button class="song" data-lists="${action}" data-id="${l.id}"><span class="song-text"><strong>${esc(l.name)}</strong><small>${plural(l.entries.length, 'song')}</small></span>${icon('next')}</button>`;

  const overview = () => `${setlists.lists.length ? `<div class="songs">${setlists.lists.map((l) => listRow(l, 'open')).join('')}</div>`
    : '<p class="empty">A setlist holds the songs of a show in order. In play mode you switch between them with one tap.</p>'}<button class="button wide${setlists.lists.length ? '' : ' primary'}" data-lists="new">New setlist</button>`;

  function entryRow(entry, i, count, state) {
    const status = statusOf(entry, state.presets);
    const position = pickup(state, entry);
    const detail = status === 'ok' ? `${position ? dots(position.position) : ''}${[position && `Position ${position.position}`, entry.note].filter(Boolean).map(esc).join(' · ')}` : `<span class="warn">${TROUBLE[status]}</span>`;
    const move = (by, name, off) => `<button class="icon-button" data-lists="move" data-id="${entry.id}" data-by="${by}" data-focus="move-${entry.id}-${by}" aria-label="Move ${esc(entry.title)} ${name}"${off ? ' disabled' : ''}>${icon(name)}</button>`;
    return `<li class="entry"><button class="song" data-lists="entry" data-id="${entry.id}" data-focus="entry-${entry.id}"><span class="entry-number">${i + 1}</span><span class="song-text"><strong>${esc(entry.title)}</strong>${detail ? `<small>${detail}</small>` : ''}</span></button>${move(-1, 'up', i === 0)}${move(1, 'down', i === count - 1)}</li>`;
  }

  function page(list, state) {
    const { entries } = list;
    const place = setlists.place?.list === list.id ? entries.findIndex((e) => e.id === setlists.place.entry) : -1;
    const start = place > 0
      ? `<div class="row-actions list-actions"><button class="button big" data-waits data-focus="play" data-lists="play" data-from="">From the start</button><button class="button primary big" data-waits data-focus="play" data-lists="play" data-from="place">Continue at ${place + 1}</button></div>`
      : '<div class="list-actions"><button class="button primary big" data-waits data-focus="play" data-lists="play" data-from="">Play</button></div>';
    const songs = entries.length ? `${start}<ol class="songs entries">${entries.map((e, i) => entryRow(e, i, entries.length, state)).join('')}</ol>` : '<p class="empty">No songs yet.</p>';
    return `${pageHead(list.name, plural(entries.length, 'song'))}${songs}
      <button class="button wide${entries.length ? '' : ' primary'}" data-lists="add">Add songs</button>
      ${entries.length ? `<button class="switch follow" role="switch" aria-checked="${!!list.follow}" data-lists="follow" data-focus="follow"><span>Set metronome tempo with each song<small>In play mode. It does not start the metronome.</small></span><i></i></button>` : ''}
      <div class="row-actions list-tools"><button class="button" data-lists="rename">Rename</button><button class="button" data-lists="duplicate">Duplicate</button><button class="button" data-lists="delete">Delete</button>${android.available ? '<button class="button" data-lists="share">Share</button>' : ''}</div>`;
  }

  // ---- Picker: presets for a setlist, or a setlist for a preset ----

  function pick(options) {
    picking = { count: 0, ...options };
    $('#picker-title').textContent = options.title;
    $('#picker-search').value = '';
    $('#picker-tools').hidden = !options.presets;
    renderPicker();
    $('#picker-dialog').showModal();
    $('#picker-list').scrollTop = 0;
  }

  function renderPicker() {
    if (!picking.presets) {
      put($('#picker-list'), `<div class="songs">${setlists.lists.map((l) => listRow(l, 'picked')).join('')}<button class="song" data-lists="picked" data-id="new"><span class="song-text"><strong>New setlist</strong></span></button></div>`);
      return;
    }
    const query = $('#picker-search').value.trim().toLowerCase();
    const presets = snapshot().presets.map((p, i) => ({ ...p, number: i + 1 })).filter((p) => `${p.number} ${p.name}`.toLowerCase().includes(query));
    const kept = new Set(app.keptPresets().map((k) => k.preset_id));
    const row = (p) => `<button class="song" data-lists="picked" data-id="${p.preset_id}"><span class="entry-number">${p.number}</span><span class="song-text"><strong>${esc(displayName(p))}</strong></span></button>`;
    const group = (title, items) => (items.length ? `<h3>${title}</h3><div class="songs">${items.map(row).join('')}</div>` : '');
    const html = group('Kept songs', presets.filter((p) => kept.has(p.preset_id)))
      + group('My presets', presets.filter((p) => isUser(p.preset_id) && !kept.has(p.preset_id)))
      + group('Factory', presets.filter((p) => !isUser(p.preset_id)));
    put($('#picker-list'), html || '<p class="empty">No presets match.</p>');
  }

  const presetOf = (id) => snapshot().presets.find((p) => p.preset_id === Number(id));

  /** Put a preset that is on the amp into a setlist of the player's choice. */
  function addPreset(presetId, title) {
    const add = (id) => {
      if (!change(() => setlists.add(id, presetOf(presetId), title))) return;
      $('#picker-dialog').close();
      notify(`Added to “${setlists.get(id).name}”`, 'done');
      app.render();
    };
    const fresh = () => nameList('New setlist', '', (name) => { const id = change(() => setlists.create(name)); if (id) add(id); });
    if (!setlists.lists.length) { fresh(); return; }
    pick({ title: 'Add to which setlist?', picked: (id) => { if (id === 'new') { $('#picker-dialog').close(); fresh(); } else add(Number(id)); } });
  }

  const nameList = (title, value, submit) => openName('setlist', { title, value, label: 'Setlist name', submit });

  // ---- Play mode ----

  async function play(from) {
    // Asked once here, so that no question can interrupt a song later.
    if (panel.busy || !await app.confirmLoss()) return;
    app.clearDrafts();
    startPlayer(open);
    if (from && setlists.place?.list === open) player.current = setlists.place.entry;
    showStage();
  }

  function startPlayer(listId) {
    const load = async (entry) => { await panel.act('load', entry.preset_id, entry.preset_name); app.tried(); };
    player = new Player({ setlists, listId, load, inventory: () => panel.state.presets, onChange: renderStage });
  }

  function showStage() {
    notify('');
    $('#stage-dialog').showModal();
    renderStage();
    $('#stage-next').focus({ preventScroll: true });
    android.keepAwake(true);
    followStage();
  }

  function leaveStage() {
    if (!player) return;
    player = null;
    switching = null;
    following = null;
    $('#stage-now').classList.remove('confirmed');
    android.keepAwake(false);
  }

  const followStage = () => $('#stage-list [aria-current]')?.scrollIntoView({ block: 'nearest' });

  const bpmText = (bpm) => `${Math.round(bpm)} BPM`;

  /**
   * After a song is confirmed: give the metronome its tempo, when the setlist
   * says so. This runs on its own. The next song does not wait for it to finish,
   * and whatever happens here, the song itself stays loaded.
   */
  async function follow(entry) {
    if (!setlists.get(player.listId)?.follow) return;
    const mine = { entry: entry.id, text: '' };
    following = mine;
    await sleep(FOLLOW_AFTER);
    if (following !== mine) return;
    const { tempo } = app.factsOf(entry);
    const { bpm, problem } = tempo ? forAmp(tempo.bpm) : {};
    if (!tempo) mine.text = 'No tempo known';
    else if (problem) mine.text = `${bpm} BPM is out of range`;
    else {
      const result = await panel.followTempo(bpm, { cancelled: () => following !== mine });
      if (result === 'set') app.toolRead('metronome_bpm', { control: 'metronome_bpm', value: bpm, unit: 'bpm' });
      else if (result === 'failed') app.toolRead('metronome_bpm', null);
      mine.text = { set: `Metronome ${bpm} BPM`, loop: 'Looper in use, tempo kept', failed: 'Tempo not confirmed' }[result] ?? '';
    }
    if (following === mine) renderStage();
  }

  function renderNow(state, current, pending) {
    const { entries } = player;
    $('#stage-count').textContent = current ? '' : plural(entries.length, 'song');
    if (!current) {
      put($('#stage-now'), '<h2>Ready</h2><p class="stage-note">Tap Next to load the first song.</p>');
      return;
    }
    const onAmp = pending || !state.uncertain && state.current?.preset_id === current.preset_id;
    const position = pickup(state, current);
    const { tempo, key } = app.factsOf(current);
    const sounding = key ? `<span class="stage-key"><span class="unseen">Key: ${keySpoken(key.key)}</span><span aria-hidden="true">${keyText(key.key)}</span></span>` : '';
    put($('#stage-now'), `<p class="stage-label">${entries.indexOf(current) + 1} of ${entries.length}${tempo ? ` · ${bpmText(tempo.bpm)}` : ''}${onAmp ? '' : ' · not on the amp now'}</p><h2>${esc(current.title)}</h2>
      ${position ? `<div class="stage-pickup">${switchRow(position.position)}<p><span><b>${position.position}</b> ${position.name}</span>${sounding}</p></div>` : sounding}${current.note ? `<p class="stage-note">${esc(current.note)}</p>` : ''}`);
  }

  // The song's name as large as it fits, without breaking a word.
  function fitTitle() {
    const box = $('#stage-now');
    const title = box.querySelector('h2');
    const key = [box.clientWidth, box.clientHeight, box.textContent].join('|');
    if (!title || key === title.dataset.fit || !box.clientHeight) return;
    title.dataset.fit = key;
    title.classList.remove('tight');
    // The title goes first: the key is shown only where it costs no size.
    const sounding = box.querySelector('.stage-key');
    if (sounding) sounding.hidden = true;
    const done = () => { if (sounding) { sounding.hidden = false; if (box.scrollHeight > box.clientHeight || sounding.scrollWidth > sounding.clientWidth + 1) sounding.hidden = true; } };
    for (let size = 120; size >= 32; size -= 4) {
      title.style.setProperty('--fit', `${size}px`);
      if (box.scrollHeight <= box.clientHeight && title.scrollWidth <= title.clientWidth) { done(); return; }
    }
    title.classList.add('tight');
    done();
  }
  window.addEventListener('resize', () => { if (player) fitTitle(); });

  function renderStage() {
    if (!player) return;
    const state = snapshot();
    const { entries } = player;
    const find = (id) => entries.find((e) => e.id === id);
    // A quick switch stays on screen for a moment, so that the tap is seen to have worked.
    const current = find(switching ? switching.from : player.current);
    const pending = find(switching ? switching.to : player.pending);
    const failed = !pending && player.failed && find(player.failed.entry);
    $('#stage-title').textContent = setlists.get(player.listId).name;
    renderNow(state, current, pending);

    $('#stage-status').className = `stage-status${pending ? ' pending' : failed ? ' failed' : ''}`;
    const ready = current && !state.uncertain && state.current?.preset_id === current.preset_id;
    put($('#stage-status'), pending ? `<span class="spinner"></span><span>Switching to <b>${esc(pending.title)}</b></span>` : failed ? `${icon('warning')}<span>${esc(failed.title)} was not loaded. ${esc(player.failed.message)}</span>` : ready ? `${icon('check')}<span>${following?.entry === current.id && following.text ? `<span class="on-amp">On the amp · </span>${following.text}` : 'On the amp'}</span>` : '');

    $('#stage-dialog').classList.toggle('switching', !!pending);
    const { previous, next, skipped } = around(current);
    const skips = skipped ? ` <span>(skips ${skipped} that ${skipped === 1 ? 'needs' : 'need'} attention)</span>` : '';
    put($('#stage-after'), next ? `<strong>${esc(next.title)}</strong>${where(pickup(state, next)?.position)}${skips}` : current ? '<strong>Last song</strong>' : '');
    // Not the disabled attribute: a button that loses focus on every switch is hard to use without looking.
    for (const [id, target] of [['#stage-previous', previous], ['#stage-next', next]]) {
      $(id).dataset.id = target?.id ?? '';
      $(id).setAttribute('aria-disabled', String(!!pending || state.busy || !target));
      $(id).classList.toggle('target', !!pending && switching?.button === id.slice(1));
    }

    put($('#stage-list'), entries.map((e, i) => {
      const ok = statusOf(e, state.presets) === 'ok';
      const note = !ok ? 'Needs attention' : e === pending ? 'Switching' : e === failed ? 'Not loaded' : '';
      return `<li><button class="song" data-lists="go" data-id="${e.id}" data-focus="stage-${e.id}" aria-disabled="${!!pending || state.busy}"${e === current ? ' aria-current="true"' : ''}${e === pending ? ' data-target' : ''}><span class="entry-number">${i + 1}</span><span class="song-text"><strong>${esc(e.title)}</strong>${e.note ? `<small>${esc(e.note)}</small>` : ''}</span>${note ? `<span class="count${ok ? '' : ' warn'}">${note}</span>` : where(pickup(state, e)?.position)}</button></li>`;
    }).join(''));
    fitTitle();
  }

  /** The songs before and after the one that is shown. */
  function around(current) {
    if (player.current === (current?.id ?? null)) { const after = player.neighbour(1); return { previous: player.neighbour(-1).entry, next: after.entry, skipped: after.skipped }; }
    return beside; // the amp was faster than the screen: leave the buttons as they are until it changes
  }

  async function go(id, button) {
    if (!player || !id || panel.busy || switching) return;
    const mine = player;
    const to = Number(id);
    const from = mine.current;
    const at = performance.now();
    beside = around(mine.entries.find((e) => e.id === from));
    const done = mine.go(to);
    if (mine.pending !== to) { // not taken: the second half of a double tap, or a preset that is gone
      if (mine.failed?.entry === to) android.haptic('reject');
      return;
    }
    following = null;
    android.haptic('tick');
    const mark = { from, to, button };
    switching = mark;
    renderStage();
    const ok = await done;
    if (ok) await sleep(NOTICE - (performance.now() - at));
    if (player !== mine || switching !== mark) return;
    switching = null;
    renderStage();
    android.haptic(ok ? 'confirm' : 'reject');
    if (!ok) return;
    void follow(mine.entries.find((e) => e.id === to));
    followStage();
    const now = $('#stage-now').classList;
    now.remove('confirmed');
    void $('#stage-now').offsetWidth; // starts the highlight again
    now.add('confirmed');
    clearTimeout(glow);
    glow = setTimeout(() => now.remove('confirmed'), GLOW);
  }

  // ---- Actions ----

  function show(id) { open = id; app.render(); $('#main').scrollTop = 0; }

  function showEntryPreset() {
    const entry = setlists.entry(open, editing);
    const status = statusOf(entry, snapshot().presets);
    $('#entry-preset').textContent = `Preset: ${entry.preset_name.trim() || 'none'}`;
    $('#entry-trouble').textContent = status === 'gone' ? 'This preset is not on the amp. Choose one below.' : status === 'renamed' ? 'The amp has another preset in this place now. Choose one below.' : '';
  }

  const DO = {
    open: (d) => show(Number(d.id)),
    new: () => nameList('New setlist', '', (name) => { const id = change(() => setlists.create(name)); if (id) show(id); }),
    rename: () => nameList('Rename setlist', setlists.get(open).name, (name) => { change(() => setlists.rename(open, name)); app.render(); }),
    duplicate: () => { const id = change(() => setlists.duplicate(open)); if (id) { show(id); notify('Duplicated', 'done'); } },
    delete: async () => {
      if (!await ask('Delete this setlist?', `“${setlists.get(open).name}” is removed from this phone. The presets on the amp stay as they are.`, 'Delete')) return;
      if (change(() => setlists.remove(open))) show(null);
    },
    share: () => android.share(setlists.share(open, snapshot().pickups, app.corrected)),
    follow: () => { change(() => setlists.setFollow(open, !setlists.get(open).follow)); app.render(); },
    add: () => pick({ title: 'Add songs', presets: true, picked: (id) => {
      const preset = presetOf(id);
      if (!change(() => setlists.add(open, preset, displayName(preset)))) return;
      picking.count += 1;
      $('#picker-title').textContent = `Added ${plural(picking.count, 'song')}`;
      app.render();
    } }),
    picked: (d) => picking.picked(d.id),
    move: (d) => { change(() => setlists.move(open, Number(d.id), Number(d.by))); app.render(); },
    entry: (d) => {
      editing = Number(d.id);
      const entry = setlists.entry(open, editing);
      fillField($('#entry-title'), entry.title);
      fillField($('#entry-note'), entry.note);
      fillField($('#entry-tempo'), entry.tempo ? String(entry.tempo) : '');
      const { songTempo } = app.factsOf(entry);
      $('#entry-tempo').placeholder = songTempo ? `The song’s: ${Math.round(songTempo.bpm)}` : 'Not known';
      $('#entry-tempo-error').textContent = '';
      showEntryPreset();
      $('#entry-dialog').showModal();
    },
    'entry-preset': () => pick({ title: 'Choose the preset', presets: true, picked: (id) => {
      if (!change(() => setlists.edit(open, editing, { preset: presetOf(id) }))) return;
      $('#picker-dialog').close();
      showEntryPreset();
      app.render();
    } }),
    'entry-remove': () => { change(() => setlists.removeEntry(open, editing)); $('#entry-dialog').close(); app.render(); },
    play: (d) => play(d.from),
    go: (d, button) => go(d.id, button?.id),
  };

  $('#entry-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = $('#entry-tempo').value.trim();
    const tempo = typedBpm(text);
    if (text && !tempo) { $('#entry-tempo-error').textContent = 'Type a tempo from 20 to 400 BPM, or leave it empty.'; $('#entry-tempo').focus(); return; }
    change(() => setlists.edit(open, editing, { tempo, title: $('#entry-title').value, note: $('#entry-note').value }));
    $('#entry-dialog').close();
    app.render();
  });
  $('#picker-search').addEventListener('input', renderPicker);
  $('#stage-dialog').addEventListener('close', () => {
    if ($('#stage-dialog').open) return; // opened again meanwhile
    leaveStage();
    app.render();
  });

  return {
    render, renderStage, addPreset,
    /** The setlist song whose preset is on the amp now, or null. */
    onAmp(state) {
      const { place } = setlists;
      const entry = place && setlists.entry(place.list, place.entry);
      return entry && state.current?.preset_id === entry.preset_id && statusOf(entry, state.presets) === 'ok' ? entry : null;
    },
    /** Throws when the phone cannot store it. */
    setTempo(entryId, tempo) { setlists.edit(setlists.place.list, entryId, { tempo }); },
    up() { if (open === null) return false; open = null; return true; },
    click(d, button) { void DO[d.lists](d, button); },
    presetRenamed(id, before, after) { change(() => setlists.presetRenamed(id, before, after)); },
    import(data) { open = setlists.import(data, snapshot().presets); },
    connected(demo) { inDemo = demo; setlists = new Setlists(demo ? undefined : android.store('setlists')); if (!setlists.get(open)) open = null; },
    /** Remember play mode, unless the player disconnected on purpose. */
    disconnected(unexpected) {
      if (inDemo) return; // the real amp's place waits while the demo is open
      if (!unexpected) resume = null;
      else if (player) resume = { list: player.listId, name: setlists.get(player.listId).name, current: player.current, pending: player.pending };
      leaveStage();
    },
    resuming: () => resume?.name,
    playing: () => !!player || !!resume,
    /** After reading the amp again: back to the same song. Nothing is loaded without a tap. */
    resume() {
      if (inDemo) return;
      const from = resume;
      resume = null;
      if (!from || !setlists.get(from.list)) return;
      open = from.list;
      startPlayer(from.list);
      // The switch that was cut off did happen if the amp is on that preset now.
      const cut = setlists.entry(from.list, from.pending);
      player.current = cut && cut.preset_id === panel.state.current?.preset_id ? cut.id : from.current;
      showStage();
    },
  };
}
