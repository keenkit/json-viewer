import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

test('J1 discloses automatic access, local text handling and system clipboard use', async () => {
  const [privacy, locale] = await Promise.all([
    read('site/privacy.html'),
    read('extension/_locales/en/messages.json').then(JSON.parse)
  ]);
  assert.match(privacy, /(?:top-level HTTP and HTTPS|top-level HTTP\(S\))/i);
  assert.match(privacy, /plain.text/i);
  assert.match(privacy, /KeenKit receives no (?:page content|document content) or search terms/i);
  assert.match(privacy, /no persistent copy/i);
  assert.match(privacy, /system clipboard/i);
  assert.match(locale.productDescription.message, /plain text.*clipboard/i);
  assert.ok(locale.productDescription.message.length <= 132);
  assert.match(locale.localHandling.message, /top-level.*plain-text.*KeenKit receives no.*no persistent copy/i);
  assert.match(locale.copyDescription.message, /system clipboard/i);
});

test('S1 includes an affirmative Limited Use statement on the linked privacy page', async () => {
  assert.match(await read('site/index.html'), /href="privacy\.html">Privacy</);
  const privacy = await read('site/privacy.html');
  assert.match(privacy, /KeenKit JSON Viewer’s use of website content complies with the Chrome Web Store User Data Policy, including its Limited Use requirements/);
  const url = 'https://keenkit.app/json-viewer/privacy';
  assert.ok(privacy.includes(`rel="canonical" href="${url}"`));
});

test('J4 declares no stable URL for web-accessible resources', async () => {
  const manifest = JSON.parse(await read('extension/manifest.json'));
  assert.ok((manifest.web_accessible_resources ?? []).every(entry => entry.use_dynamic_url === true));
  assert.equal(manifest.minimum_chrome_version, '133');
});
