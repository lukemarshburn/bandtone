// What ships in the page: every file can be served, nothing needs an inline
// style, and the drawings are up to date.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const www = 'app/assets/www';
const files = readdirSync(join(root, www), { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name).slice(join(root, www).length + 1));

test('Android can serve every bundled file', () => {
  const activity = read('app/src/app/ampremote/MainActivity.java');
  const pattern = new RegExp(`^(?:${/path\.matches\("([^"]+)"\)/.exec(activity)[1].replaceAll('\\\\', '\\')})$`);
  const types = new Map([.../Map\.of\(("html"[^;]+)\);/.exec(activity)[1].matchAll(/"(\w+)",\s*"([\w/]+)"/g)].map((m) => [m[1], m[2]]));
  assert.equal(types.get('woff2'), 'font/woff2');
  assert.ok(files.length > 30);
  for (const file of files) {
    assert.match(file, pattern);
    assert.ok(types.has(file.split('.').pop()), file);
  }
});

test('the content policy allows the fonts, and nothing needs an inline style', () => {
  const page = read(`${www}/index.html`);
  assert.match(page, /default-src 'none';.* font-src 'self';/);
  assert.ok(!/unsafe/.test(page));
  for (const file of files.filter((f) => /\.(js|html)$/.test(f))) assert.ok(!/\sstyle="|<style/.test(read(`${www}/${file}`)), file);
  for (const [, font] of read(`${www}/tokens.css`).matchAll(/url\('([^']+)'\)/g)) assert.ok(files.includes(font), font);
});

test('the logo files match tools/make_logo.mjs', () => {
  const result = spawnSync(process.execPath, ['tools/make_logo.mjs', '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('each drawing has its own IDs', async () => {
  const { guitar } = await import(`../${www}/guitar.js`);
  const { mark } = await import(`../${www}/logo.js`);
  const page = [guitar({ position: 1, id: 'a-' }), guitar({ position: 4, size: 'small', id: 'b-' }), mark('c'), mark('d')].join('');
  const ids = [...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, used] of page.matchAll(/(?:url\(|href=")#([^)"]+)/g)) assert.ok(ids.includes(used), used);
});

test('touch signals follow the phone’s setting and need no permission', () => {
  assert.match(read('app/src/app/ampremote/MainActivity.java'), /performHapticFeedback\(signal\)/);
  assert.ok(!/FLAG_IGNORE|Vibrator/.test(read('app/src/app/ampremote/MainActivity.java')));
  assert.ok(!/VIBRATE/.test(read('app/AndroidManifest.xml')));
});

test('songs still go by the stored pickup choices of version 0.1.0', () => {
  const activity = read('app/src/app/ampremote/MainActivity.java');
  assert.match(activity, /getSharedPreferences\("notes", MODE_PRIVATE\)/);
  assert.match(activity, /getString\("pickups", null\)/);
});
