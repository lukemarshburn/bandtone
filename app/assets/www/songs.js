// The Songs tab: find a song, put its tone on the amp, adjust it, keep it.
// Trying a tone only makes unsaved changes. Keeping it always makes a new preset.
import * as android from './android.js';
import { Library, plain, songKey, toneNames } from './core/library.js';
import { PICKUPS } from './core/pickups.js';
import { KeptTones, Songbook } from './core/songbook.js';
import { isSetlist, readMessage } from './core/setlists.js';
import { blocksOf, describe, LABELS, PARTS, readShared, shareText, SLOTS, tweak } from './core/tones.js';
import { createSetlists } from './setlists.js';
import { $, $$, esc, icon, pageHead, put } from './view.js';


const ABOUT = { hand: 'Set by hand for the Solo.', ear: 'Set for the Solo and checked by ear.', researched: 'Based on the sources listed below.',
  estimated: 'A best guess. No sources are given for it.', imported: 'Someone shared this tone with you.' };
const CONVERTED = 'These settings were converted automatically for the Solo and have not been checked by ear.';
const TWEAKS = [['treble', 'Brighter', 'Darker'], ['drive', 'More drive', 'Less drive'], ['volume', 'Louder', 'Quieter'], ['reverb', 'More reverb', 'Less reverb']];
/** `app` gives this file the shared helpers of app.js. */
export function createSongs(app) {
  const { effects, panel, snapshot, run, ask, notify, blockNames, pickupDrawing } = app;
  const library = new Library([]);
  let songbook = new Songbook(undefined, effects);
  let kept = new KeptTones();
  const setlists = createSetlists({ ...app, keptPresets: () => kept.on(snapshot().presets), tried: () => ended() });
  const ui = { view: 'find', browse: null, key: null, id: null, scroll: 0 };
  // The tone that is on the amp as unsaved changes: { id, key, base, state, changed }.
  // base is the preset it was tried on; state is 'ok', or 'partial' after a problem.
  let trial = null;
  let trying = null; // { id, stop, done, left } while a tone is being sent
  let forSetlist = false; // a setlist was asked for, and the tone has to be kept first

  // ---- Small helpers ----

  function store(action) { try { action(); return true; } catch { notify('The phone could not store this.', 'error'); return false; } }
  const songOf = (key) => library.get(key);
  const currentTone = () => songOf(ui.key)?.tones.find((t) => t.id === ui.id);
  const keptAs = (state, tone) => kept.on(state.presets).filter((k) => k.tone === tone.id);
  const keptAnywhere = (state, key) => kept.on(state.presets).some((k) => k.key === key);
  /** The preset on the amp is a kept copy of this tone. */
  const playing = (state, tone) => state.editable && keptAs(state, tone).some((k) => k.preset_id === state.current?.preset_id);

  // ---- Lists ----

  function row(song, state) {
    const marks = `${songbook.isFavourite(song.key) ? `<span class="mark star" role="img" aria-label="Favourite">${icon('star')}</span>` : ''}${keptAnywhere(state, song.key) ? '<span class="mark">Kept</span>' : ''}`;
    return `<button class="song" data-song="${esc(song.key)}" data-focus="song-${esc(song.key)}"><span class="song-text"><strong>${esc(song.song)}</strong><small>${esc(song.artist)}</small></span>${marks}<span class="tag ${song.tones[0].label}">${LABELS[song.tones[0].label]}</span></button>`;
  }
  const rows = (songs, state) => `<div class="songs">${songs.map((s) => row(s, state)).join('')}</div>`;
  const section = (title, songs, state) => (songs.length ? `<h2>${title}</h2>${rows(songs, state)}` : '');

  function renderFind(state) {
    const query = $('#song-search').value;
    const { browse } = ui;
    let html;
    if (plain(query)) {
      const found = library.search(query);
      html = found.length ? `${rows(found, state)}${found.length === 40 ? '<p class="fine">These are the first 40. Type more to narrow it down.</p>' : ''}`
        : '<p class="empty">No song or artist matches. Check the spelling, or try only one word.</p>';
    } else if (browse) {
      const artist = browse.artist && library.byArtist().find((a) => a.key === browse.artist);
      const title = artist ? artist.name : browse.genre ?? 'Artists';
      const list = artist ? rows(artist.songs, state) : browse.genre ? rows(library.inGenre(browse.genre), state)
        : `<div class="songs">${library.byArtist().map((a) => `<button class="song" data-artist="${esc(a.key)}"><span class="song-text"><strong>${esc(a.name)}</strong></span><span class="count">${a.songs.length}</span></button>`).join('')}</div>`;
      html = `${pageHead(title)}${list}`;
    } else {
      const favourites = songbook.favourites.map(songOf).filter(Boolean);
      const mine = [...new Set(kept.on(state.presets).map((k) => k.key))].map(songOf).filter((s) => s && !favourites.includes(s));
      const recent = songbook.recent.map(songOf).filter((s) => s && !favourites.includes(s) && !mine.includes(s));
      html = `${section('Favourites', favourites, state)}${section('Kept on the amp', mine, state)}${section('Recent', recent, state)}<h2>Browse</h2><div class="chips"><button class="chip" data-artists>All artists</button>${library.genres().map((g) => `<button class="chip" data-genre="${esc(g.name)}">${esc(g.name)} <small>${g.count}</small></button>`).join('')}</div>
        <button class="button wide" data-songs="import">Import a shared tone or setlist</button><p class="fine">${library.songs.size} songs, stored in the app. No internet needed.</p>`;
    }
    put($('#song-list'), html);
  }

  // ---- One tone ----

  function actions(state, tone) {
    const button = (what, label, kind = '', off = false) => `<button class="button ${kind}" data-request data-songs="${what}" data-focus="songs-${what}" data-off="${off}">${label}</button>`;
    const mine = trial?.id === tone.id;
    if (trying?.id === tone.id) {
      return `<p id="try-text" class="try-text">Putting the tone on the amp</p><progress id="try-progress" max="100" aria-label="Progress"></progress><button class="button wide" data-songs="stop" data-focus="songs-stop">Stop</button>`;
    }
    const tweaks = () => `<div class="tweaks" role="group" aria-label="Quick changes">${[1, -1].flatMap((direction) => TWEAKS.map(([what, up, down]) => `<button data-request data-tweak="${what}" data-direction="${direction}" data-focus="tweak-${what}-${direction}" data-off="${!tweak(effects, state.current, what, direction)}">${direction > 0 ? up : down}</button>`)).join('')}</div>`;
    if (mine && trial.state === 'partial') {
      return `<p class="warn">Only part of this tone may be on the amp.</p><div class="row-actions">${button('back', 'Back to my sound', 'primary')}${button('try', 'Try again')}</div>`;
    }
    if (mine) return `<p class="ok">On the amp now, not saved yet.</p><div class="row-actions">${button('keep', 'Keep it', 'primary', !state.editable)}${button('back', 'Back to my sound')}</div>${tweaks()}`;
    if (playing(state, tone)) return `<p class="ok">Your preset “${esc(state.current.name.trim())}” is on the amp.</p>${tweaks()}`;
    const saved = keptAs(state, tone)[0];
    const reload = state.current && !state.editable && !trial;
    return `${saved ? `<p>You kept this as “${esc(saved.name.trim())}”.</p><div class="row-actions">${button('load', 'Load it', 'primary')}${button('try', 'Try it new')}</div>`
      : button('try', 'Try it', 'primary big')}${trial ? button('back', 'Back to my sound', 'big') : ''}
      <p class="fine">${reload ? `“${esc(app.displayName(state.current))}” is loaded again first. Changes made with the amp’s knobs are lost unless you saved them.` : 'This does not overwrite any preset.'}</p>`;
  }

  function renderPage(state) {
    const song = songOf(ui.key);
    const tone = currentTone();
    const names = toneNames(song, PARTS);
    const favourite = songbook.isFavourite(song.key);
    const converted = ['researched', 'estimated'].includes(tone.label);
    const choice = PICKUPS.find((p) => p.position === tone.pickup);
    const settings = SLOTS.filter((key) => tone.blocks[key]).map((key) => {
      const [model, values] = tone.blocks[key];
      const list = Object.entries(values).map(([name, value]) => `${esc(name)} ${value}`).join(', ');
      return `<li><b>${blockNames[key]}:</b> ${esc(model)}${list ? `<br><small>${list}</small>` : ''}</li>`;
    }).join('');
    const gear = [tone.gear && `Amp: ${esc(tone.gear)}`, tone.guitar && `Guitar: ${esc(tone.guitar)}`].filter(Boolean);
    put($('#song-head'), `${pageHead(song.song, { text: song.artist, extra: `<button class="icon-button favourite" data-songs="favourite" data-focus="favourite" aria-pressed="${favourite}" aria-label="Favourite">${icon('star')}</button>` })}
      ${song.tones.length > 1 ? `<div class="segments parts" role="group" aria-label="Part">${song.tones.map((t, i) => `<button data-tone="${esc(t.id)}" data-focus="tone-${i}" aria-pressed="${t === tone}">${esc(names[i])}</button>`).join('')}</div>` : ''}
      <p class="about-tone"><span class="tag ${tone.label}">${LABELS[tone.label]}</span> ${ABOUT[tone.label]}${tone.doubt ? ' The exact gear is not confirmed.' : ''}</p>`);
    put($('#tone-actions'), actions(state, tone));
    showProgress();
    put($('#tone-details'), `<p class="describe">${describe(tone.blocks)}</p>
      <div class="card pickup-card"><div class="pickup-top"><div><strong>Position ${tone.pickup}</strong><p>${choice.name}</p></div>${pickupDrawing(choice)}</div>${tone.tip ? `<p class="fine">${esc(tone.tip)}</p>` : ''}</div>
      ${tone.cannot?.length ? `<div class="card cannot"><strong>What the Solo cannot do here</strong><ul>${tone.cannot.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
      <details><summary>Settings</summary><ul class="plain">${settings}</ul></details>
      ${gear.length || tone.sources?.length || tone.credit ? `<details><summary>${tone.sources?.length ? 'Original gear and sources' : 'Original gear'}</summary><ul class="plain">${gear.map((g) => `<li>${g}</li>`).join('')}${(tone.sources ?? []).map((s) => `<li class="source">${esc(s)}</li>`).join('')}</ul>${converted ? '<p class="fine">From the Guitar Tone Dataset by GuitarToneAdapt, CC BY 4.0.</p>' : tone.credit ? `<p class="fine">${esc(tone.credit)}</p>` : ''}</details>` : ''}
      ${converted ? `<p class="fine">${CONVERTED}</p>` : ''}
      <button class="button wide" data-request data-songs="setlist">Add to a setlist</button>
      ${android.available ? '<button class="button wide" data-songs="share">Share this tone</button>' : ''}${tone.label === 'imported' ? '<button class="button wide" data-songs="remove">Remove this imported tone</button>' : ''}`);
  }

  function showProgress() {
    const bar = $('#try-progress');
    if (!bar || !trying) return;
    const { done, left, stop } = trying;
    if (done) { bar.value = (100 * done) / (done + left); $('#try-text').textContent = stop ? 'Stopping' : left ? `Setting ${done} of about ${done + left}` : 'Checking'; }
    else bar.removeAttribute('value');
  }

  function render(state) {
    // The amp has moved on to another preset, so the tried tone is gone.
    if (trial && !trying && state.current && state.current.preset_id !== trial.base) trial = null;
    if (trial?.state === 'ok' && !trying && (!state.current || state.uncertain)) trial = state.uncertain ? { ...trial, state: 'partial' } : null;
    const page = !!currentTone();
    $('#songs-home').hidden = page;
    $('#song-page').hidden = !page;
    if (page) { renderPage(state); return; }
    $$('[data-songs-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.songsView === ui.view)));
    $('#songs-find').hidden = ui.view !== 'find';
    $('#setlists').hidden = ui.view !== 'lists';
    if (ui.view === 'find') renderFind(state); else setlists.render(state);
  }

  // ---- Moving around ----

  function open(key, id) {
    const song = songOf(key);
    if (!song) return;
    if (!ui.key) ui.scroll = $('#main').scrollTop;
    // Prefer the part that is on the amp, then the best one.
    const tone = song.tones.find((t) => t.id === (id ?? trial?.id)) ?? song.tones[0];
    Object.assign(ui, { key, id: tone.id });
    app.render();
    $('#main').scrollTop = 0;
  }

  /** One step back inside the tab. False when already at the start. */
  function up() {
    if (ui.key) {
      const { scroll } = ui;
      const { key } = ui;
      Object.assign(ui, { key: null, id: null });
      app.render();
      $('#main').scrollTop = scroll;
      $(`[data-focus="${CSS.escape(`song-${key}`)}"]`)?.focus({ preventScroll: true });
      return true;
    }
    if (ui.view === 'lists') { if (!setlists.up()) ui.view = 'find'; }
    else if ($('#song-search').value) $('#song-search').value = '';
    else if (ui.browse) ui.browse = ui.browse.artist ? { artists: true } : null;
    else return false;
    app.render();
    $('#main').scrollTop = 0;
    return true;
  }

  // ---- Actions ----

  /** Unsaved changes that nobody would miss: a tried tone that was not adjusted. */
  const disposable = () => !!trial && !trial.changed;

  async function tryTone() {
    const tone = currentTone();
    const song = songOf(ui.key);
    if (panel.busy) return;
    if ((panel.state.dirty && !disposable()) || app.draftCount()) {
      if (!await ask('Lose your changes?', 'The changes you made to this sound are not saved. Trying a song replaces them.', 'Try anyway')) return;
    }
    store(() => songbook.used(song.key));
    const before = trial;
    trying = { id: tone.id, stop: false, done: 0, left: 0 };
    await run(`Setting up ${song.song}`, async () => {
      let started = false;
      try {
        let state = snapshot();
        if (!state.current || state.uncertain) { await panel.act('refresh'); state = snapshot(); }
        const listed = before && state.presets.some((p) => p.preset_id === before.base);
        const base = listed ? before.base : state.current.preset_id;
        if (!state.editable || state.uncertain) { await panel.act('load', base); trial = null; }
        app.clearDrafts();
        started = true;
        const result = await panel.act('applyTone', base, tone.blocks, {
          cancelled: () => trying.stop,
          onStep: (progress) => {
            trial = { id: tone.id, key: song.key, base, state: 'partial', changed: false };
            Object.assign(trying, progress);
            showProgress();
          },
        });
        trial = { id: tone.id, key: song.key, base, state: 'ok', changed: false };
        if (result.differences.length) {
          notify(`The tone is on the amp, but the amp reports something else for: ${result.differences.map((k) => blockNames[k]).join(', ')}.`, 'error');
          return {};
        }
        return { message: `On the amp. Set your guitar to position ${tone.pickup}.` };
      } catch (error) {
        if (error.partial) trial = { id: tone.id, key: song.key, base: trial?.base ?? before?.base ?? snapshot().current?.preset_id, state: 'partial', changed: false };
        else if (error.cancelled) error.message = 'Stopped. Nothing was changed.';
        else if (started && !panel.snapshot().editable) trial = null;
        throw error;
      } finally { trying = null; }
    });
  }

  async function goBack() {
    const { base } = trial;
    if (!await app.confirmLoss()) return;
    await run('Loading your sound', async () => {
      await panel.act('load', base);
      ended();
      return { message: `“${app.displayName(snapshot().current)}” is back` };
    });
  }

  async function change(what, direction) {
    const state = snapshot();
    const step = tweak(effects, state.current, what, direction);
    const [, up, down] = TWEAKS.find(([name]) => name === what);
    if (!step) return;
    await run(direction > 0 ? up : down, async () => {
      try { await panel.act('applyTone', state.current.preset_id, step.blocks, { partial: true }); } finally { if (trial) trial.changed = true; }
      return { message: `${direction > 0 ? up : down}. ${step.name} is now ${step.value}.` };
    });
  }

  /** A short name that is not on the amp yet. */
  function suggestName() {
    const song = songOf(trial.key);
    const part = song.tones.find((t) => t.id === trial.id)?.part;
    const suffix = song.tones.length > 1 && part !== 'main' ? ` ${PARTS[part].replace(' part', '')}` : '';
    const names = new Set(snapshot().presets.map((p) => p.name.trim().toLowerCase()));
    const base = `${song.song.slice(0, 30 - suffix.length).trim()}${suffix}`;
    let name = base;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    return name;
  }

  function askKeep(reason = '') {
    const already = kept.on(snapshot().presets).find((k) => k.tone === trial.id);
    app.openName('keep', { title: 'Keep this tone', value: suggestName(), action: 'Keep it', submit: keep,
      text: `${reason}Makes a new preset on the amp with the sound you hear now. Nothing is overwritten.${already ? ` You already kept this as “${already.name.trim()}”.` : ''}` });
  }

  async function keep(name) {
    const { id, key, base } = trial;
    const next = forSetlist;
    const tone = library.tone(id);
    const { current } = snapshot();
    const live = JSON.stringify(blocksOf(effects, current));
    const done = await run('Keeping the tone', async () => {
      let stored = true;
      const onCreated = (presetId) => {
        try { kept.set(presetId, { tone: id, key, name }); } catch { stored = false; }
        ended();
      };
      await panel.act('saveAs', base, name, current.genre < 255 ? current.genre : 0, { pickup: tone.pickup, onCreated });
      app.clearDrafts();
      if (JSON.stringify(blocksOf(effects, snapshot().current)) !== live) throw new Error('The new preset was saved, but the amp stored some settings differently. Listen to it before you rely on it.');
      return { message: stored ? 'Kept as a new preset' : 'Kept on the amp, but the phone could not remember which song it is.' };
    });
    if (done && next) setlists.addPreset(snapshot().current.preset_id, songOf(key).song);
  }

  /** Setlists use presets that are saved on the amp, so a tone has to be kept first. */
  async function addToSetlist() {
    const tone = currentTone();
    const saved = keptAs(snapshot(), tone)[0];
    if (saved) { setlists.addPreset(saved.preset_id, songOf(ui.key).song); return; }
    const reason = 'A setlist uses presets saved on the amp, so keep this tone first. ';
    const onAmp = () => trial?.id === tone.id && trial.state === 'ok';
    if (!onAmp()) {
      if (!await ask('Keep this tone first?', `${reason}It is put on the amp now, so you can hear it.`, 'Try it')) return;
      await tryTone();
      if (!onAmp()) return;
    }
    forSetlist = true;
    askKeep(reason);
  }

  function ended() { trial = null; }

  function share() {
    const tone = currentTone();
    const state = snapshot();
    const live = state.editable && (trial?.id === tone.id && trial.state === 'ok' || playing(state, tone));
    // Share what is heard, including quick changes.
    android.share(shareText({ ...tone, song: songOf(ui.key).song }, live ? blocksOf(effects, state.current) : tone.blocks));
  }

  function addImport(text) {
    try {
      const data = readMessage(text);
      if (isSetlist(data)) {
        setlists.import(data);
        $('#import-dialog').close();
        Object.assign(ui, { view: 'lists', key: null, id: null });
        app.render();
        notify('Setlist imported. Songs without a matching preset are marked.');
        return;
      }
      const { tone, lowered } = readShared(effects, text);
      const added = songbook.import(tone);
      library.addAll([added]);
      $('#import-dialog').close();
      ui.view = 'find';
      open(songKey(added.song, added.artist), added.id);
      notify(lowered ? 'Imported. Its amp volume was very high, so it was turned down.' : 'Imported', lowered ? 'info' : 'done');
    } catch (error) { $('#import-error').textContent = error.message; }
  }

  const DO = {
    up, try: tryTone, back: goBack, keep: () => { forSetlist = false; askKeep(); }, share, setlist: addToSetlist,
    stop: () => { if (trying) { trying.stop = true; $('#try-text').textContent = 'Stopping'; } },
    load: () => app.load(keptAs(snapshot(), currentTone())[0].preset_id),
    favourite: () => { store(() => songbook.toggleFavourite(ui.key)); app.render(); },
    import: () => {
      $('#import-text').value = '';
      $('#import-error').textContent = '';
      $('#import-file').hidden = !android.available;
      $('#import-dialog').showModal();
    },
    remove: () => {
      const { id } = ui;
      if (!store(() => songbook.removeImport(id))) return;
      library.remove(id);
      if (trial?.id === id) ended();
      up();
    },
    file: () => android.openFile(),
    add: () => addImport($('#import-text').value),
  };

  return {
    render, up, disposable, ended,
    askKeep: () => DO.keep(),
    stage: () => setlists.renderStage(),
    /** The tone that is on the amp but not saved, for the dock. */
    trial: () => (trial ? { ...trial, song: songOf(trial.key)?.song ?? '' } : null),
    touched: () => { if (trial) trial.changed = true; },
    renamed: (presetId, before, name) => { store(() => kept.renamed(presetId, name)); setlists.presetRenamed(presetId, before, name); },
    fileOpened: (event) => {
      if (event.error) $('#import-error').textContent = event.error;
      else if ($('#import-dialog').open) { $('#import-text').value = event.text; addImport(event.text); }
    },
    async start() {
      library.addAll(await (await fetch('tones/library.json')).json());
      songbook = new Songbook(android.store('songs'), effects);
      library.addAll(songbook.imported);
    },
    /** Presets belong to one amp, so the demo gets its own empty list. */
    connected(demo) {
      kept = new KeptTones(demo ? undefined : android.store('kept'));
      trial = null;
      setlists.connected(demo);
    },
    disconnected: (unexpected) => { trial = null; setlists.disconnected(unexpected); },
    resuming: () => setlists.resuming(),
    resume: () => setlists.resume(),
    click(button) {
      const d = button.dataset;
      if (d.lists) setlists.click(d);
      else if (d.songs) void DO[d.songs]();
      else if (d.songsView) { ui.view = d.songsView; ui.browse = null; app.render(); $('#main').scrollTop = 0; }
      else if (d.song) open(d.song);
      else if (d.tone) { ui.id = d.tone; app.render(); }
      else if (d.artist || d.genre || d.artists !== undefined) { ui.browse = d.artist ? { artist: d.artist } : d.genre ? { genre: d.genre } : { artists: true }; app.render(); $('#main').scrollTop = 0; }
      else if (d.tweak) void change(d.tweak, Number(d.direction));
      else return false;
      return true;
    },
    searched() { app.render(); $('#main').scrollTop = 0; },
  };
}
