// The update note and the Updates part of About. Java (Updater.java) does all
// the work and networking; this file shows its state and asks for the next
// step. It never passes an address, a path or a version to Java.
const bridge = window.AmpUpdate;
const QUIET = 2000; // ms without a touch before the note may appear
const LOADING = ['downloading', 'verifying'];

let hooks;
let state = { phase: 'idle' };
let revealed = false; // the note moves the page down, so it waits for a quiet moment
let warning = ''; // why Install did not go ahead: '', 'unsaved' or a sentence
let discard = false; // the user chose to lose unsaved changes
let lastTouch = 0;
let timer;
let note;
let about;

export const sizeText = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** What the panel says and offers: [title, text, [action, label, primary]...] */
function content() {
  const { phase, version, message } = state;
  const size = sizeText(state.size);
  const later = ['cancel', 'Later'];
  switch (phase) {
    case 'available': return [`Version ${version} is available`, `Download size: ${size}`, ['download', 'Update', true], later, ['skip', 'Skip this version']];
    case 'metered': return ['Use mobile data?', `This connection may cost money. The download is ${size}.`, ['download', `Download ${size}`, true], ['cancel', 'Not now']];
    case 'downloading': return [`Downloading version ${version}`, `${state.percent}% of ${size}`, ['cancel', 'Cancel']];
    case 'verifying': return [`Checking version ${version}`, 'Making sure that the file is genuine.', ['cancel', 'Cancel']];
    case 'ready':
      if (warning === 'unsaved') return ['You have unsaved changes', 'After the update they can no longer be saved from this app. Save them first, or discard them.', ['back', 'Go back', true], ['discard', 'Discard and install']];
      return [`Version ${version} is ready`, warning || message || 'Installing closes the app and disconnects the amp. Your settings are kept.', ['install', 'Install', true], later];
    case 'permission': return ['Allow installing updates', message || 'Android needs your permission before this app can install its own updates.', ['allow', 'Open settings', true], later];
    case 'installing': return [`Installing version ${version}`, 'Android asks you to confirm.'];
    case 'error': return ['The update did not work', message, ['download', 'Try again', true], later];
    default: return null;
  }
}

function element(tag, className, text) {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text !== undefined) made.textContent = text; // never HTML: release notes come from the internet
  return made;
}

function button([action, label, primary]) {
  const made = element('button', `button${primary ? ' primary' : ''}`, label);
  made.type = 'button';
  made.dataset.update = action;
  return made;
}

function drawPanel(host) {
  const key = JSON.stringify([state.phase, state.version, state.message, warning]);
  const parts = state.version && content();
  host.hidden = !parts;
  if (!parts) { host.replaceChildren(); host.dataset.key = ''; return; }
  const [title, text, ...actions] = parts;
  if (host.dataset.key === key) { // only the progress changed, so keep the buttons
    host.querySelector('.update-text').textContent = text;
    const bar = host.querySelector('progress');
    if (bar) bar.value = state.percent;
    return;
  }
  const focused = host.contains(document.activeElement);
  host.dataset.key = key;
  const heading = element('strong', 'update-title', title);
  heading.setAttribute('role', 'status');
  const children = [heading, element('p', 'update-text', text)];
  if (state.phase === 'available' && state.notes) children.push(element('p', 'update-notes', state.notes));
  if (LOADING.includes(state.phase)) {
    const bar = element('progress');
    bar.max = 100;
    if (state.phase === 'downloading') bar.value = state.percent;
    bar.setAttribute('aria-label', title);
    children.push(bar);
  }
  if (actions.length) {
    const row = element('div', 'update-actions');
    row.append(...actions.map(button));
    children.push(row);
  }
  host.replaceChildren(...children);
  if (focused) host.querySelector('button')?.focus({ preventScroll: true });
}

function aboutText() {
  if (state.unsupported === 'off') return 'Updates are switched off in this build.';
  if (state.unsupported === 'key') return 'This copy is signed with a different key from the published releases, so it cannot update itself. Install new versions by hand.';
  if (state.phase === 'checking') return 'Checking GitHub…';
  if (state.version) return '';
  return ['current', 'error'].includes(state.phase) ? state.message : '';
}

function draw() {
  clearTimeout(timer);
  if (!state.version) revealed = false;
  if (state.version && !revealed) {
    revealed = hooks.canInterrupt() && Date.now() - lastTouch > QUIET;
    if (!revealed) timer = setTimeout(draw, 500);
  }
  if (revealed) drawPanel(note); else note.hidden = true;
  drawPanel(about.querySelector('.update-panel'));
  const line = about.querySelector('.update-line');
  line.textContent = aboutText();
  line.hidden = !line.textContent;
  about.querySelectorAll('.update-settings').forEach((e) => { e.hidden = !!state.unsupported; });
  about.querySelector('[data-update="check"]').disabled = !['idle', 'current', 'available', 'metered', 'error'].includes(state.phase);
  about.querySelector('[data-update="automatic"]').setAttribute('aria-checked', String(!!state.automatic));
}

function receive(next) {
  const before = state.phase;
  state = next;
  if (state.phase !== before) warning = '';
  if (!['ready', 'permission', 'installing'].includes(state.phase)) discard = false;
  // Back from Android's settings: go on with the install the user asked for.
  if (state.phase === 'ready' && state.goOn && before !== 'ready') ACTIONS.install(); else draw();
}

/** True if nothing would be lost or cut off by closing the app now. */
function mayClose() {
  const reason = hooks.installBlock();
  warning = reason === 'unsaved' && discard ? '' : reason;
  return !warning;
}

const ACTIONS = {
  check: () => bridge.check(),
  download: () => bridge.download(),
  cancel: () => bridge.cancel(),
  skip: () => bridge.skip(),
  install: () => { if (mayClose()) bridge.install(); draw(); },
  allow: () => {
    if (mayClose()) { bridge.allow(); return; }
    state = { ...state, phase: 'ready' }; // Install asks for the permission again
    draw();
  },
  back: () => { warning = ''; draw(); },
  discard: () => { discard = true; ACTIONS.install(); },
  automatic: () => bridge.setAutomatic(!state.automatic),
};

/**
 * hooks.canInterrupt(): may a note appear on the main screen now?
 * hooks.installBlock(): '' if the app may close, 'unsaved' if changes would be
 * lost, or a sentence that tells the user what to finish first.
 */
export function startUpdates(given) {
  about = document.querySelector('#about-updates');
  if (!bridge) { about.hidden = true; return; } // a desktop browser
  hooks = given;
  note = element('aside', 'card update-panel');
  note.id = 'update-note';
  note.hidden = true;
  note.setAttribute('aria-label', 'App update');
  document.querySelector('#main').prepend(note);

  const toggle = element('button', 'switch update-settings');
  toggle.type = 'button';
  toggle.dataset.update = 'automatic';
  toggle.setAttribute('role', 'switch');
  toggle.append(element('span', '', 'Check once a day'), element('i'));
  const check = button(['check', 'Check for updates']);
  check.classList.add('update-settings');
  const line = element('p', 'update-line');
  line.setAttribute('role', 'status');
  about.append(element('h3', '', 'Updates'), line, element('div', 'card update-panel'), check, toggle);

  const touched = (event) => {
    if (event.target.closest?.('.update-panel')) return;
    lastTouch = Date.now();
    discard = false; // there may be new changes
  };
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'input']) document.addEventListener(type, touched, true);
  document.addEventListener('click', (event) => {
    const pressed = event.target.closest('[data-update]');
    if (pressed && !pressed.disabled) ACTIONS[pressed.dataset.update]();
  });
  window.ampUpdate = { event: receive };
  receive(JSON.parse(bridge.state()));
}
