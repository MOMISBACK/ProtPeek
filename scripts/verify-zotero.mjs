// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(join(root, 'zotero/manifest.json'), 'utf8'));
const output = join(root, '.output/zotero');
assert.equal(manifest.applications.zotero.id, 'protpeek-zotero@momisback.github.io');
assert.equal(new URL(manifest.applications.zotero.update_url).protocol, 'https:');
const bootstrap = await readFile(join(output, 'bootstrap.js'), 'utf8');
for (const hook of ['startup', 'shutdown', 'onMainWindowLoad', 'onMainWindowUnload']) {
  assert.ok(bootstrap.includes(hook), `Missing lifecycle hook: ${hook}`);
}
for (const size of [16, 32]) {
  const image = await readFile(join(root, 'public', `icon-toolbar-${size}.png`));
  assert.ok(bootstrap.includes(`data:image/png;base64,${image.toString('base64')}`),
    `Missing embedded ${size}px reader toolbar icon`);
}
const html = await readFile(join(output, 'app/index.html'), 'utf8');
assert.ok(html.includes('Content-Security-Policy'), 'Viewer CSP missing');
assert.ok(!/<script[^>]+src=["']https?:/i.test(html), 'Remote executable code');
for (const match of html.matchAll(/(?:src|href)="(\.\/assets\/[^"#]+)"/g)) {
  await stat(join(output, 'app', match[1]));
}
const viewerScript = [...html.matchAll(/<script[^>]+src="(\.\/assets\/[^"#]+\.js)"/g)]
  .map(match => join(output, 'app', match[1]));
assert.ok(viewerScript.length > 0, 'Bundled Zotero viewer entry point missing');
const viewerCode = (await Promise.all(viewerScript.map(path => readFile(path, 'utf8')))).join('\n');
for (const control of ['top-nav', 'structure-tab', 'structure-count', 'auto-rotate-button', 'expand-button', 'reset-view-button', 'Join Android Beta']) {
  assert.ok(viewerCode.includes(control), `Missing shared browser UI control: ${control}`);
}
assert.ok(viewerCode.includes('https://groups.google.com/g/protpeek-android-app'), 'Android beta destination missing from Zotero viewer');
assert.ok(bootstrap.includes('https://groups.google.com/g/protpeek-android-app'), 'Native Zotero beta destination differs');
assert.ok(!viewerCode.includes('Share & feedback'), 'Obsolete footer label in Zotero package');
assert.ok(viewerCode.includes('saveStructure') && viewerCode.includes('saveImage'), 'Native export callbacks missing from Zotero viewer');
assert.ok(bootstrap.includes('chrome://zotero/content/modules/filePicker.mjs'), 'Native Zotero Save As wrapper missing');
assert.ok(bootstrap.includes('IOUtils.write'), 'Native Zotero file writer missing');
assert.ok(!bootstrap.includes('chromewebstore.google.com') && !bootstrap.includes('forms.gle'), 'Zotero links must not open browser-store reviews or the old form');

const archive = join(root, 'release', `protpeek-zotero-${manifest.version}.xpi`);
const result = execFileSync('python3', ['-c', `
import json,sys,zipfile,xml.etree.ElementTree as ET
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None, 'ZIP corruption'
 names=z.namelist()
 for required in [
  'manifest.json','bootstrap.js','window.xhtml','app/index.html','LICENSE',
  'THIRD_PARTY_NOTICES.txt','locale/en-US/protpeek.ftl',
  'icon-toolbar-16.png',
 ]:
  assert required in names, 'Missing '+required
 assert json.loads(z.read('manifest.json')) == json.load(open(sys.argv[2])), 'Packaged manifest differs from source'
 for icon in ['icon-toolbar-16.png','icon-48.png','icon-96.png']:
  assert z.read(icon) == open(sys.argv[3]+'/'+icon,'rb').read(), 'Packaged icon differs from approved source: '+icon
 ET.fromstring(z.read('window.xhtml'))
 assert not any(n.startswith('/') or '..' in n.split('/') for n in names)
 assert any('MolstarViewer' in n for n in names), 'Mol* is not bundled'
 assert not any('node_modules' in n or '.map' == n[-4:] for n in names)
 print(json.dumps({'files':len(names),'bytes':sum(i.file_size for i in z.infolist())}))
`, archive, join(root, 'zotero/manifest.json'), join(root, 'public')], { encoding: 'utf8' });
process.stdout.write(`Verified Zotero package: ${result}`);
