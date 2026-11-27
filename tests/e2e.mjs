import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const extension = join(root, 'extension');
const small = JSON.stringify({
  service: 'KeenKit Status API',
  environment: 'production',
  available: true,
  updatedAt: '2026-11-26T09:30:00Z',
  limits: { requestsPerMinute: 120, burst: 30, retryAfter: null },
  regions: [
    { code: 'eu-west', name: 'Coastal Europe', status: 'healthy', latencyMs: 42 },
    { code: 'us-east', name: 'Atlantic Coast', status: 'healthy', latencyMs: 57 },
    { code: 'ap-south', name: 'Pacific South', status: 'maintenance', latencyMs: 96 }
  ],
  'support.url': 'https://example.invalid/support'
}, null, 2);
const record = JSON.stringify({
  region: 'north', kind: 'observation', available: true, reading: 12.5,
  note: 'Synthetic sensor observation for a sparse large-document fixture. '.repeat(5)
});
const minimumBytes = 10 * 1024 * 1024;
const records = Math.ceil(minimumBytes / (record.length + 2));
const large = '{"entries":[\n' + (record + ',\n').repeat(records - 1) + record + '],"tail":"end of document"}';
const dense = '[\n' + ('0,'.repeat(100) + '\n').repeat(2001) + '1\n]';
const deep = '['.repeat(129) + 'true' + ']'.repeat(129);
const oversized = '[\n' + (' '.repeat(2047) + '\n').repeat(6144) + 'true\n]';
const largePlain = 'ordinary text\n'.repeat(10_000);
const searchLimits = JSON.stringify({ ['k'.repeat(2048)]: 'z'.repeat(16_385), many: Array(1001).fill(true) });
const html = '<html lang="en"><head><title>Fixture</title></head><body><main><h1>Ordinary page</h1><pre>{"look":"JSON"}</pre><p>End of original page.</p></main></body></html>';
const badPlain = '[ordinary text]';
const unchangedRoutes = ['/html', '/ordinary-text', '/large-plain', '/dense-plain', '/oversized-plain', '/oversized-json'];
const strictCsp = "default-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'";
const routes = new Map([
  ['/small', ['application/json', small, strictCsp]],
  ['/plain', ['text/plain', '{"plain": [true, 2]}']],
  ['/scalar', ['text/plain', '\uFEFF"Unicode ☃"']],
  ['/problem', ['application/problem+json', '{"status": 400}']],
  ['/invalid', ['application/json', '{\n  "broken": ]\n}']],
  ['/large', ['application/json', large]],
  ['/dense', ['application/json', dense]],
  ['/changed-json', ['application/json', dense]],
  ['/deep', ['application/json', deep]],
  ['/dense-plain', ['text/plain', dense]],
  ['/oversized-json', ['application/json', oversized]],
  ['/oversized-plain', ['text/plain', oversized]],
  ['/large-plain', ['text/plain', largePlain]],
  ['/search-limits', ['application/json', searchLimits]],
  ['/html', ['text/html', '<!doctype html>' + html]],
  ['/ordinary-text', ['text/plain', badPlain]]
]);
for (const [name, type] of Object.entries({
  'index.html': 'text/html', 'privacy.html': 'text/html', 'site.css': 'text/css',
  'formatter.mjs': 'text/javascript', 'icon.svg': 'image/svg+xml'
})) {
  const body = await readFile(join(root, 'site', name));
  routes.set('/site/' + name, [type, body]);
  if (name === 'index.html') routes.set('/site/', [type, body]);
}

const server = createServer((request, response) => {
  const entry = routes.get(request.url);
  if (!entry) {
    response.writeHead(404).end();
    return;
  }
  const [type, body, csp] = entry;
  response.setHeader('Content-Type', type + '; charset=utf-8');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (csp) response.setHeader('Content-Security-Policy', csp);
  response.end(body);
});
const profile = await mkdtemp(join(root, '.qa-profile-'));
const previousTmp = process.env.TMPDIR;
process.env.TMPDIR = profile;
let context;
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--disable-dev-shm-usage'
    ]
  });
  await context.grantPermissions(['clipboard-read'], { origin });
  const page = context.pages()[0];
  page.setDefaultTimeout(8000);
  const devtools = await context.newCDPSession(page);
  const { product: browserVersion } = await devtools.send('Browser.getVersion');
  const worlds = new Map();
  const errors = [];
  devtools.on('Runtime.executionContextCreated', ({ context }) => worlds.set(context.id, context));
  devtools.on('Runtime.executionContextDestroyed', ({ executionContextId }) => worlds.delete(executionContextId));
  devtools.on('Runtime.executionContextsCleared', () => worlds.clear());
  devtools.on('Runtime.consoleAPICalled', event => {
    if (event.type === 'error' && event.args[0]?.value?.startsWith?.('KeenKit JSON Viewer')) {
      errors.push(event.args.map(arg => arg.description ?? arg.value).join(' '));
    }
  });
  await devtools.send('Runtime.enable');
  const requested = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/^https?:/.test(request.url())) requested.push(request.url());
  });
  await page.addInitScript(unchangedRoutes => {
    window.longTasks = [];
    new PerformanceObserver(list => window.longTasks.push(...list.getEntries().map(entry => ({
      start: entry.startTime, duration: entry.duration
    })))).observe({ type: 'longtask', buffered: true });
    if (location.pathname === '/changed-json') {
      const observer = new MutationObserver(records => {
        const pre = records.find(({ target }) => target.tagName === 'PRE' && target.hidden)?.target;
        if (!pre) return;
        observer.disconnect();
        pre.textContent = 'The original document changed during viewer preparation.';
      });
      observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    }
    window.addEventListener('DOMContentLoaded', () => {
      if (!unchangedRoutes.includes(location.pathname)) return;
      if (location.pathname === '/html' || location.pathname === '/ordinary-text') {
        window.initialDom = document.documentElement.outerHTML;
      }
      window.domMutations = 0;
      new MutationObserver(records => { window.domMutations += records.length; })
        .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    });
  }, unchangedRoutes);

  const hostSelector = '[data-keenkit-json-viewer]';
  const host = page.locator(hostSelector);
  async function viewerRoot() {
    await host.waitFor({ state: 'attached' }).catch(error => {
      if (errors.length) throw new Error(errors.join('\n'), { cause: error });
      throw error;
    });
    const { root } = await devtools.send('DOM.getDocument');
    const { nodeId } = await devtools.send('DOM.querySelector', {
      nodeId: root.nodeId, selector: hostSelector
    });
    const { node } = await devtools.send('DOM.describeNode', { nodeId, depth: 1, pierce: true });
    const shadow = node.shadowRoots[0];
    // Keep the closed-root reference in Playwright's isolated selector world.
    const world = [...worlds.values()].find(world => world.name.startsWith('__playwright_utility_world_'));
    assert.ok(world, 'Playwright selector world is available');
    const { object } = await devtools.send('DOM.resolveNode', {
      backendNodeId: shadow.backendNodeId, executionContextId: world.id
    });
    const { exceptionDetails } = await devtools.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `function () {
        globalThis.testViewerHost = this.host;
        Object.defineProperty(testViewerHost, "shadowRoot", { value: this });
      }`
    });
    assert.equal(exceptionDetails, undefined);
    return object.objectId;
  }
  async function goto(path, viewer = false) {
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    if (viewer) return viewerRoot();
  }
  const waitText = (selector, text) => page.locator(selector).and(page.getByText(text, { exact: true })).waitFor();
  const control = name => page.getByRole('button', { name, exact: true });
  const tree = page.getByRole('tree', { name: 'JSON tree' });
  const selected = () => page.getByRole('treeitem', { selected: true });
  const item = text => page.getByRole('treeitem').filter({ hasText: text });
  const search = page.getByRole('searchbox', { name: 'Search keys and values' });

  const shadowId = await goto('/small', true);
  await tree.waitFor({ timeout: 5000 });
  assert.match(await page.locator('.local-handling').textContent(), /eligible plain-text.*no persistent copy/, 'J1 viewer disclosure');
  assert.match(await control('Copy value').getAttribute('title'), /system clipboard/, 'J1 copy disclosure');
  assert.match(await item('"service"').textContent(), /KeenKit Status API/);
  await control('Expand all').click();
  await item('"requestsPerMinute"').waitFor();
  await item('"requestsPerMinute"').click();
  assert.equal(await selected().getAttribute('id'), await item('"requestsPerMinute"').getAttribute('id'));
  await test('J3 hides viewer state and copies only on trusted pointer or keyboard clicks', async () => {
    const pageCanSeeShadow = await page.evaluate(selector => Boolean(document.querySelector(selector).shadowRoot), hostSelector);
    assert.equal(pageCanSeeShadow, false);

    async function assertSyntheticCopyIgnored(id, status, clipboard) {
      const { exceptionDetails } = await devtools.send('Runtime.callFunctionOn', {
        objectId: shadowId, functionDeclaration: 'function (id) { this.getElementById(id).click(); }',
        arguments: [{ value: id }]
      });
      assert.equal(exceptionDetails, undefined);
      assert.equal(await page.locator('#copy-status').textContent(), status, `Ignore synthetic ${id} clicks`);
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), clipboard, 'Clipboard stays unchanged');
    }

    await control('Copy path').click();
    await waitText('#copy-status', 'Path copied');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '$.limits.requestsPerMinute');
    await assertSyntheticCopyIgnored('copy-value', 'Path copied', '$.limits.requestsPerMinute');
    await control('Copy value').press('Enter');
    await waitText('#copy-status', 'Value copied');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '120');
    await assertSyntheticCopyIgnored('copy-path', 'Value copied', '120');
  });
  await search.fill('coast');
  await waitText('#search-status', '1 of 2 matches');
  await waitText('#path', '$.regions[0].name');
  await search.press('Enter');
  await waitText('#search-status', '2 of 2 matches');
  await waitText('#path', '$.regions[1].name');
  await control('Previous match').click();
  await waitText('#path', '$.regions[0].name');
  await search.fill('xyz-no-match');
  await waitText('#search-status', 'No matches');
  await search.fill('');
  await control('Collapse all').click();
  await waitText('#range', 'Rows 1–1 of 1');
  await tree.focus();
  await tree.press('ArrowRight');
  await item('"regions"').waitFor();
  await tree.press('ArrowDown');
  await waitText('#path', '$.service');
  await control('Raw').click();
  assert.equal(await page.locator('#source').textContent(), small);
  await control('Pretty').click();
  await waitText('#path', '$.service');
  await item('"limits"').locator('[data-toggle]').click();
  await item('"requestsPerMinute"').waitFor();
  await item('"regions"').locator('[data-toggle]').click();
  await item('[0]').locator('[data-toggle]').click();
  await item('"latencyMs"').waitFor();
  await item('"status"').click();
  await page.mouse.move(5, 5);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('.frame[data-theme=dark]').waitFor();
  await search.fill('coast');
  await waitText('#path', '$.regions[0].name');
  await search.press('Enter');
  await waitText('#path', '$.regions[1].name');
  await search.press('Tab');
  await page.mouse.move(5, 5);
  await control('Theme: System').click();
  await page.locator('.frame[data-theme=light]').waitFor();
  await control('Theme: Light').click();
  await page.locator('.frame[data-theme=dark]').waitFor();
  await page.emulateMedia({ colorScheme: 'light' });

  await goto('/plain', true);
  await item('"plain"').waitFor();
  await goto('/scalar', true);
  await item('Unicode ☃').waitFor();
  await goto('/problem', true);
  await item('"status"').waitFor();
  await goto('/invalid', true);
  await waitText('#error', 'Invalid JSON at line 2, column 13.');
  assert.equal(await page.locator('#source').textContent(), '{\n  "broken": ]\n}');

  for (const path of unchangedRoutes) {
    await goto(path);
    await page.waitForLoadState('load');
    // Allow the content script and any queued parse slices to run.
    await page.waitForFunction(() => performance.now() -
      performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd > 150);
    const unchanged = await page.evaluate(() => ({
      initial: window.initialDom, after: window.initialDom === undefined ? undefined : document.documentElement.outerHTML,
      mutations: window.domMutations
    }));
    assert.equal(unchanged.mutations, 0, `J2 ${path} has no DOM mutations`);
    assert.equal(await host.count(), 0, `J2 ${path} has no viewer`);
    if (unchanged.initial !== undefined) assert.equal(unchanged.after, unchanged.initial, path);
    if (path === '/html') assert.equal(unchanged.after, html);
    else {
      const expected = routes.get(path)[1];
      const original = page.locator('body > pre');
      await original.waitFor();
      assert.deepEqual(await original.evaluate(pre => [pre.textContent.length, pre.textContent.slice(-16)]),
        [expected.length, expected.slice(-16)], `J2 ${path} retains readable browser text`);
    }
  }

  await goto('/dense', true);
  await waitText('#error', 'This document has too many values for the tree. Showing raw text.');
  assert.ok(dense.startsWith(await page.locator('#source').textContent()), 'J2 dense JSON starts at the first raw page');
  await control('Next page').click();
  assert.match(await page.locator('#range').textContent(), /^Page 2 of /, 'J2 dense JSON raw fallback can be paged');
  await goto('/deep', true);
  await waitText('#error', 'This document is too deeply nested for the tree. Showing raw text.');
  assert.equal(await page.locator('#source').textContent(), deep, 'J2 deep JSON stays readable');

  await test('J3 leaves a document modified during preparation in Chrome’s text view', async () => {
    await goto('/changed-json');
    const original = page.locator('body > pre').filter({ hasText: 'The original document changed during viewer preparation.' });
    await original.waitFor();
    assert.equal(await host.count(), 0);
  });

  await goto('/search-limits', true);
  await search.fill('zzz');
  await waitText('#search-status', 'No matches · Long keys or values skipped');
  await search.fill('true');
  await waitText('#search-status', '1 of 1,000 matches · Showing the first 1,000 matches · Long keys or values skipped');
  await search.fill('q'.repeat(257));
  await waitText('#search-status', 'Search is limited to 256 characters');
  await item('"kkkk').click();
  await waitText('#path', 'Path is too long to display or copy');
  assert.equal(await control('Copy path').isDisabled(), true, 'J2 oversized paths cannot be copied');

  await goto('/large', true);
  await tree.waitFor({ timeout: 5000 });
  await item('"entries"').waitFor();
  const measurement = await page.evaluate(() => {
    const ready = performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd;
    return {
      elapsed: performance.now() - ready,
      longest: Math.max(0, ...window.longTasks.filter(task => task.start >= ready).map(task => task.duration))
    };
  });
  const size = Buffer.byteLength(large);
  assert.ok(size >= minimumBytes);
  assert.ok(measurement.elapsed < 3000, `10 MB render took ${measurement.elapsed.toFixed(0)} ms`);
  assert.ok(measurement.longest < 150, `Longest task: ${measurement.longest} ms`);
  assert.equal(await page.getByRole('treeitem').count(), 3);
  await control('Expand all').click();
  const total = new Intl.NumberFormat('en-US').format(records * 6 + 3);
  await waitText('#range', `Rows 1–20,000 of ${total}`);
  assert.ok(await page.getByRole('treeitem').count() < 50, 'Only viewport rows are rendered');
  await control('Next page').click();
  await waitText('#range', `Rows 20,001–40,000 of ${total}`);
  await tree.press('End');
  await waitText('#path', '$.tail');
  await control('Raw').click();
  await control('Next page').click();
  assert.match(await page.locator('#range').textContent(), /^Page 2 of /);
  console.log(`Large fixture: ${size.toLocaleString('en-US')} bytes, tree ready in ${measurement.elapsed.toFixed(0)} ms, longest observed post-DOM task ${measurement.longest} ms`);

  await goto('/site/');
  const input = page.getByRole('textbox', { name: 'Input JSON' });
  const output = page.getByRole('textbox', { name: 'Output' });
  await input.fill(String.raw` {"id":9007199254740993, "id":-0, "hello": [ "x\"y", {}, true ]}`);
  await control('Format').click();
  assert.equal(await output.inputValue(), '{\n  "id": 9007199254740993,\n  "id": -0,\n  "hello": [\n    "x\\"y",\n    {},\n    true\n  ]\n}');
  await control('Minify').click();
  assert.equal(await output.inputValue(), String.raw`{"id":9007199254740993,"id":-0,"hello":["x\"y",{},true]}`);
  await control('Copy output').click();
  await page.getByRole('status').filter({ hasText: 'Output copied.' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await output.inputValue());
  await control('Validate').click();
  await page.getByRole('status').filter({ hasText: /^Valid JSON\.$/ }).waitFor();
  await input.fill('{"missing": }');
  await control('Validate').click();
  await page.getByRole('status').filter({ hasText: /^Invalid JSON/ }).waitFor();
  await page.getByRole('link', { name: 'Privacy', exact: true }).click();
  await page.getByRole('heading', { name: 'Privacy policy' }).waitFor();
  await page.getByText(/complies with the Chrome Web Store User Data Policy, including its Limited Use requirements/).waitFor();

  await test('J4 ordinary sites cannot load packaged modules using the stable extension ID', async () => {
    await page.goto('chrome://extensions/');
    const installed = page.locator('extensions-item').filter({ hasText: 'KeenKit JSON Viewer' });
    const extensionId = await installed.getAttribute('id');
    assert.match(extensionId, /^[a-p]{32}$/);
    await goto('/html');
    const exposed = await page.evaluate(async extensionId => {
      const paths = ['viewer.mjs', 'styles.mjs', 'lib/json.mjs'];
      return Promise.all(paths.map(async path => {
        try {
          const response = await fetch(`chrome-extension://${extensionId}/${path}`);
          return response.ok;
        } catch {
          return false;
        }
      }));
    }, extensionId);
    assert.deepEqual(exposed, [false, false, false]);
  });
  assert.deepEqual(errors, []);
  assert.ok(requested.every(url => url.startsWith(origin + '/')), 'All observed HTTP(S) requests used the local fixture origin');
  console.log(`Completed ${browserVersion} end-to-end run.`);
} finally {
  await context?.close();
  await new Promise(resolve => server.close(resolve));
  if (previousTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = previousTmp;
  await rm(profile, { recursive: true, force: true });
}
