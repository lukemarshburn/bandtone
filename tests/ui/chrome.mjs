// Minimal Chrome driver over the DevTools protocol. Needs Node 22 and a Chrome
// binary in $CHROME. Clicks are real input events at the element's position.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../app/assets/www/', import.meta.url));
// The same substitution that build.sh makes.
const NAME = /^APP_NAME="(.*)"$/m.exec(readFileSync(new URL('../../app.conf', import.meta.url), 'utf8'))[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain', '.woff2': 'font/woff2' };
export const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

function serve() {
  const server = createServer((request, response) => {
    const path = normalize(new URL(request.url, 'http://x').pathname).replace(/^\/$/, '/index.html');
    try {
      let body = readFileSync(join(ROOT, path));
      if (path === '/index.html') body = body.toString().replaceAll('@APP_NAME@', NAME);
      response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise((done) => { server.listen(0, '127.0.0.1', () => done(server)); });
}

const RECORD = `window.__problems = [];
addEventListener('error', (e) => __problems.push('error: ' + e.message + ' @' + e.lineno));
addEventListener('unhandledrejection', (e) => __problems.push('rejection: ' + (e.reason && e.reason.stack || e.reason)));
addEventListener('securitypolicyviolation', (e) => __problems.push('csp: ' + e.violatedDirective + ' ' + e.blockedURI));
for (const k of ['error', 'warn']) { const f = console[k]; console[k] = (...a) => { __problems.push(k + ': ' + a.join(' ')); f.apply(console, a); }; }`;

export async function open() {
  const server = await serve();
  const profile = mkdtempSync(join(tmpdir(), 'amp-ui-'));
  const chrome = spawn(process.env.CHROME ?? 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((done, fail) => {
    let log = '';
    chrome.on('error', fail);
    chrome.stderr.on('data', (d) => { log += d; const m = /ws:\/\/[^\s]+/.exec(log); if (m) done(m[0]); });
    setTimeout(() => fail(new Error(`Chrome did not start: ${log}`)), 15000).unref();
  });
  const targets = await (await fetch(`http://${new URL(address).host}/json`)).json();
  const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((done) => { socket.onopen = done; });
  const waiting = new Map();
  let nextId = 1;
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const cdp = (method, params = {}) => new Promise((done, fail) => {
    const id = nextId++;
    waiting.set(id, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : done(m.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  const js = async (expression) => {
    const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await cdp('Page.enable');
  const preload = (source) => cdp('Page.addScriptToEvaluateOnNewDocument', { source });
  await preload(RECORD);

  const page = {
    cdp, js, preload,
    size: (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }),
    async load() {
      await cdp('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
      await page.until("document.querySelector('#status-label') && document.body.hasAttribute('aria-busy')");
    },
    async until(expression, ms = 12000) {
      const end = Date.now() + ms;
      while (!(await js(`!!(${expression})`))) {
        if (Date.now() > end) throw new Error(`Timed out waiting for ${expression}`);
        await sleep(25);
      }
    },
    idle: async () => { await sleep(60); await page.until("document.body.getAttribute('aria-busy') === 'false'"); },
    async tap(selector) {
      const at = await js(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
        if (!e) return 'missing'; if (e.disabled) return 'disabled';
        e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect();
        const x = b.x + b.width / 2, y = b.y + b.height / 2, hit = document.elementFromPoint(x, y);
        return hit && e.contains(hit) ? [x, y] : 'covered by ' + (hit && (hit.id || hit.className)); })()`);
      if (!Array.isArray(at)) throw new Error(`Cannot tap ${selector}: ${at}`);
      const mouse = (type) => cdp('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
      await mouse('mousePressed');
      await mouse('mouseReleased');
      await page.idle();
    },
    type: (text) => cdp('Input.insertText', { text }),
    text: (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.innerText.trim()`),
    set: (selector, value, event = 'input') => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('${event}', { bubbles: true })); })()`),
    notice: () => js("document.querySelector('#notice').hidden ? '' : document.querySelector('#notice-text').textContent"),
    problems: () => js('window.__problems'),
    /** Anything wider than the screen, and any visible control under 48 px. */
    layout: () => js(`(() => {
      const shown = (e) => e.offsetWidth && !e.closest('svg');
      const all = [...document.querySelectorAll('body *')].filter(shown);
      const name = (e) => e.id || e.className || e.innerText;
      const main = document.querySelector('main');
      return [
        ...(document.documentElement.scrollWidth > innerWidth || main.scrollWidth > main.clientWidth ? ['page scrolls sideways'] : []),
        ...(document.scrollingElement.scrollTop || document.documentElement.scrollHeight > innerHeight ? ['the whole page moves'] : []),
        ...all.filter((e) => { const b = e.getBoundingClientRect(); return b.right > innerWidth + 1 || b.left < -1; }).map((e) => 'off screen: ' + name(e)),
        ...all.filter((e) => e.matches('button, input, select') && (e.offsetHeight < 48 || e.offsetWidth < 48)).map((e) => 'small: ' + name(e) + ' ' + e.offsetWidth + 'x' + e.offsetHeight),
        ...all.filter((e) => e.matches('button, .segments, h1, h2, h3') && !e.matches('.unseen') && e.scrollWidth > e.clientWidth + 1).map((e) => 'text cut: ' + name(e)),
        ...all.filter((e) => e.childElementCount === 0 && e.innerText && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => 'tiny text: ' + name(e)),
      ]; })()`),
    /** Visible text under 4.5:1 against the colour behind it (3:1 for large text). Disabled controls do not count. */
    contrast: async () => { await page.until("!document.querySelector('.pressed, .confirmed')"); await js("document.getAnimations().forEach((a) => { if (a instanceof CSSTransition) a.finish(); })"); return js(`(() => {
      const rgb = (text) => { const [r, g, b, a = 1] = text.match(/[\\d.]+/g).map(Number); return { c: [r, g, b], a }; };
      const over = (top, under) => top.c.map((v, i) => v * top.a + under[i] * (1 - top.a));
      const light = (c) => c.map((v) => v / 255).map((v) => (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const behind = (e) => { const own = rgb(getComputedStyle(e).backgroundColor); return own.a === 1 ? own.c : over(own, e.parentElement ? behind(e.parentElement) : [0, 0, 0]); };
      const top = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
      return [...top.querySelectorAll('*')].filter((e) => e.offsetWidth && !e.closest('svg, :disabled, [aria-disabled="true"]') && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())).flatMap((e) => {
        const style = getComputedStyle(e), back = behind(e), [a, b] = [light(over(rgb(style.color), back)), light(back)].sort((x, y) => y - x);
        const ratio = (a + .05) / (b + .05);
        return ratio >= (parseFloat(style.fontSize) >= 24 ? 3 : 4.5) ? [] : [ratio.toFixed(1) + ' ' + e.textContent.trim().slice(0, 40)];
      }); })()`); },
    /** Text that is cut off at the bottom or the side of its box, except one-line names that end in an ellipsis. */
    clipped: () => js(`[...document.querySelectorAll('button, .head-text, .tool-head, .set-switch, .playing-text, .stage-status, .now-text, .update-panel, .box')].filter((e) => e.offsetWidth && getComputedStyle(e).overflowY !== 'auto' && (e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 1)).map((e) => 'clipped: ' + (e.id || e.className) + ' ' + e.innerText.slice(0, 40))`),
    async shot(path, { settle = true } = {}) { if (settle) await page.until("!document.querySelector('.pressed, .confirmed')"); const { data } = await cdp('Page.captureScreenshot', { format: 'png' }); writeFileSync(path, Buffer.from(data, 'base64')); },
    async close() { socket.close(); chrome.kill(); server.close(); await sleep(300); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); },
  };
  return page;
}
