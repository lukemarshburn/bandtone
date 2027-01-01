// Compiles the updater's Android-free Java and runs tests/java against a local
// HTTPS server. Needs a JDK (17 or newer), like the build. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const tool = (name) => (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', name) : name);
const run = (name, ...args) => {
  const result = spawnSync(tool(name), args, { cwd: root, encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 0, `${name}: ${result.error ?? ''}${result.stdout}${result.stderr}`);
  return result.stdout;
};
const noJdk = spawnSync(tool('javac'), ['-version']).status !== 0 && 'no JDK found: set JAVA_HOME';

test('updater rules and networking', { skip: noJdk }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'amp-updater-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const source = 'app/src/app/ampremote/';
  run('javac', '-Xlint:all', '-Werror', '-encoding', 'UTF-8', '-d', folder, `${source}Json.java`, `${source}UpdateException.java`,
    `${source}UpdateRules.java`, `${source}UpdateClient.java`, 'tests/java/app/ampremote/UpdaterTest.java');
  run('keytool', '-genkeypair', '-keystore', join(folder, 'keys'), '-storetype', 'PKCS12', '-storepass', 'local-test', '-alias', 'local',
    '-keyalg', 'EC', '-dname', 'CN=localhost', '-ext', 'san=dns:localhost', '-validity', '2');
  const lines = run('java', '-Dfile.encoding=UTF-8', '-cp', folder, 'app.ampremote.UpdaterTest', join(folder, 'keys'), 'local-test').trim().split('\n');
  assert.equal(lines.length, 32, 'every test reported');
  for (const line of lines) {
    const [, failed, name, problem] = /^(not )?ok ([^|]*)(.*)$/.exec(line);
    await t.test(name.trim(), () => assert.ok(!failed, problem));
  }
});

test('the page stays offline and cannot name an address', () => {
  const activity = read('app/src/app/ampremote/MainActivity.java');
  assert.match(activity, /settings\.setBlockNetworkLoads\(true\)/);
  assert.match(activity, /getServiceWorkerWebSettings\(\)\.setBlockNetworkLoads\(true\)/);
  assert.match(read('app/assets/www/index.html'), /default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'/);
  const exposed = [...read('app/src/app/ampremote/Updater.java').matchAll(/@JavascriptInterface\s+public (\w+ \w+\([^)]*\))/g)].map((m) => m[1]);
  assert.deepEqual(exposed, ['String state()', 'void check()', 'void download()', 'void cancel()', 'void skip()', 'void install()',
    'void allow()', 'void setAutomatic(boolean on)']);
  assert.match(read('app/res/xml/network_security_config.xml'), /<base-config cleartextTrafficPermitted="false">/);
  assert.match(read('app/AndroidManifest.xml'), /android:networkSecurityConfig="@xml\/network_security_config"/);
  assert.match(read('app/AndroidManifest.xml'), /android:name="\.UpdateReceiver"\s+android:exported="false"/);
});
