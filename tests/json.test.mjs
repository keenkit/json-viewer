import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { indexJson, searchNodes, visibleNodes, inSlices } from '../extension/lib/json.mjs';

const require = createRequire(import.meta.url);
const { documentKind, documentSource } = require('../extension/detect.js');

function finish(iterator) {
  let step;
  do {
    step = iterator.next();
  } while (!step.done);
  return step.value;
}

test('distinguishes JSON and text MIME types from ordinary HTML and other formats', () => {
  for (const mime of ['application/json', ' Text/Json; charset=utf-8 ', 'application/problem+json']) {
    assert.equal(documentKind(mime), 'json');
  }
  assert.equal(documentKind('text/plain'), 'plain');
  for (const mime of ['text/html', 'text/javascript', 'application/jsonp', 'image/svg+xml']) {
    assert.equal(documentKind(mime), null);
  }
});

test('takes text/plain only from the browser text document shape', () => {
  const text = '{"ready":true}';
  const node = { nodeType: 3, length: text.length, substringData: (offset, count) => text.slice(offset, offset + count) };
  const pre = { tagName: 'PRE', textContent: text, childNodes: [node] };
  const textPage = { body: { firstElementChild: pre, childNodes: [pre] } };
  assert.equal(documentSource(textPage, 'plain'), text);
  assert.equal(documentSource(textPage, 'json'), text);
  assert.equal(documentSource({ body: { ...textPage.body, childNodes: [pre, {}] } }, 'plain'), null);
  const foreign = { ...pre, childNodes: [node, { nodeType: 1 }] };
  assert.equal(documentSource({ body: { firstElementChild: foreign, childNodes: [foreign] } }, 'plain'), null);
  assert.equal(documentSource({ body: { textContent: 'null' } }, 'json'), null);
  assert.equal(documentSource({ body: null }, 'json'), null);
});

test('indexes scalar roots, nested values, empty containers and MIME JSON with a BOM', () => {
  for (const source of ['null', ' false ', '"😀"', '9.0e+308', '{}', '[]']) {
    const index = finish(indexJson(source));
    assert.equal(index.length, 1, source);
    assert.equal(index.value(0), source.trim(), source);
    assert.equal(index.path(0), '$');
  }
  const index = finish(indexJson('\uFEFF{"x":[{"a":"☃"},true],"y":null}'));
  assert.equal(index.length, 6);
  assert.equal(index.type(1), 'array');
  assert.equal(index.childCount(1), 2);
  assert.equal(index.depth(3), 3);
  assert.equal(index.parent(3), 2);
  assert.equal(index.path(3), '$.x[0].a');
  assert.equal(index.next(1), 5);
  assert.equal(index.value(3), '"☃"');
});

test('rejects invalid JSON and provides a source offset', () => {
  for (const source of ['', ' ', '[1,]', '{"a":1,}', '"\\q"', '"\\u123z"', '"a\nb"', 'nul', '01', '+0', '1e-', '1.','{} {}', '\u00a0true', '[\uFEFF1]', '1,2', '{"a" 0}']) {
    assert.throws(() => finish(indexJson(source)), error =>
      error instanceof SyntaxError && Number.isInteger(error.offset) && error.offset <= source.length, source);
  }
  assert.throws(() => finish(indexJson('{\n"a": bad}')), { offset: 7 });
});

test('preserves duplicate keys and exact numeric source, and escapes JSONPath keys', () => {
  const source = String.raw`{"a":9007199254740993,"a":-0,"a.b":{"q\"\\":[],"":{},"\u96ea":"\u2603"}}`;
  const index = finish(indexJson(source));
  assert.equal(index.value(1), '9007199254740993');
  assert.equal(index.value(2), '-0');
  assert.equal(index.path(4), String.raw`$["a.b"]["q\"\\"]`);
  assert.equal(index.path(5), '$["a.b"][""]');
  assert.equal(index.path(6), '$["a.b"]["雪"]');
  assert.equal(index.keyPreview(5), '""');
  assert.deepEqual(finish(searchNodes(index, '☃')).matches, [6]);
});

test('filters visible nodes by expansion and searches closed branches for keys and values', () => {
  const index = finish(indexJson('{"top":[{"status":"Ready"},null],"readyFlag":false}'));
  assert.deepEqual(finish(visibleNodes(index, false, new Set())), [0]);
  assert.deepEqual(finish(visibleNodes(index, false, new Set([0, 1]))), [0, 1, 2, 4, 5]);
  assert.deepEqual(finish(visibleNodes(index, true, new Set([2]))), [0, 1, 2, 4, 5]);
  assert.deepEqual(finish(searchNodes(index, 'READY')).matches, [3, 5]);
  assert.deepEqual(finish(searchNodes(index, 'all missing')).matches, []);
});

test('handles very deep trees, wide arrays and long quoted values without recursion', async () => {
  const depth = 128;
  const nested = await inSlices(indexJson('['.repeat(depth) + 'true' + ']'.repeat(depth)));
  assert.equal(nested.depth(depth), depth);
  assert.equal(nested.path(depth), '$' + '[0]'.repeat(depth));
  assert.deepEqual(finish(visibleNodes(nested, false, new Set([0]))), [0, 1]);
  const wide = finish(indexJson('[' + 'null,'.repeat(10_000) + 'null]'));
  assert.equal(wide.childCount(0), 10_001);
  assert.equal(wide.path(10_001), '$[10000]');
  const long = '"' + '😀'.repeat(100_000) + '"';
  const scalar = finish(indexJson(long));
  assert.equal(scalar.value(0), long);
  assert.equal(scalar.valuePreview(0, 2), '"…');
});

test('stops an aborted sliced task', async () => {
  const run = new AbortController();
  run.abort();
  assert.equal(await inSlices(indexJson('null'), run.signal), undefined);
});

test('J2 caps the source, indexed values and nesting depth independently', () => {
  const cases = [
    [' '.repeat(12 * 1024 * 1024) + '0', 'source'],
    ['[' + '0,'.repeat(200_000) + '0]', 'nodes'],
    ['['.repeat(129) + '0' + ']'.repeat(129), 'depth']
  ];
  for (const [source, limit] of cases) {
    assert.throws(() => finish(indexJson(source)), { name: 'JsonLimitError', limit });
  }
});

test('J2 rejects over-budget or ineligible text before reading the full body', () => {
  for (const [kind, length, prefix] of [
    ['json', 12 * 1024 * 1024 + 1, '{'],
    ['plain', 12 * 1024 * 1024 + 1, '{'],
    ['plain', 100_000, 'x'],
    ['plain', 100_000, ' '.repeat(4096)]
  ]) {
    const node = { nodeType: 3, length, substringData: (offset, count) => prefix.slice(offset, offset + count) };
    const pre = {
      tagName: 'PRE', childElementCount: 0, childNodes: [node],
      get textContent() { assert.fail('The full body must not be read'); }
    };
    const body = { firstElementChild: pre, childNodes: [pre] };
    assert.equal(documentSource({ body }, kind), null);
  }
});

test('J2 bounds path output, query length, searchable spans and retained matches', () => {
  const longKey = 'k'.repeat(2048);
  const largeValue = 's'.repeat(16_385);
  const index = finish(indexJson(JSON.stringify({ [longKey]: largeValue, normal: 'short' })));
  assert.equal(index.path(1), null);
  assert.equal(index.path(2), '$.normal');
  assert.deepEqual(finish(searchNodes(index, 'sss')), { matches: [], skipped: true, truncated: false });
  assert.throws(() => finish(searchNodes(index, 'q'.repeat(257))), { name: 'RangeError' });
  const many = finish(indexJson('[' + 'true,'.repeat(1000) + 'true]'));
  assert.deepEqual(finish(searchNodes(many, 'true')), {
    matches: Array.from({ length: 1000 }, (_, id) => id + 1), skipped: false, truncated: true
  });
});
