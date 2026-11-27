const CHUNK_SIZE = 4096;
const STRIDE = 9;
const START = 0;
const END = 1;
const KEY_START = 2;
const KEY_END = 3;
const PARENT = 4;
const POSITION = 5;
const DEPTH = 6;
const NEXT = 7;
const CHILDREN = 8;

// Keep the source budget in sync with the pre-read gate in detect.js.
const MAX_SOURCE_CHARS = 12 * 1024 * 1024;
const MAX_NODES = 200_000;
const MAX_DEPTH = 128;
const MAX_PATH_CHARS = 2048;
const MAX_SEARCH_SPAN = 16_384;
const MAX_MATCHES = 1000;
export const MAX_QUERY_CHARS = 256;

const whitespace = /[\t\n\r ]{1,8192}/y;
const stringText = /[^"\\\u0000-\u001f]{1,8192}/y;
const escapeText = /(?:["\\/bfnrt]|u[\da-fA-F]{4})/y;
const scalarText = /(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;
const simpleKey = /^[A-Za-z_][A-Za-z0-9_]*$/;

class JsonError extends SyntaxError {
  constructor(offset) {
    super(`Invalid JSON at character ${offset + 1}`);
    this.offset = offset;
  }
}

export class JsonLimitError extends RangeError {
  constructor(limit) {
    super(`JSON exceeds the ${limit} limit`);
    this.name = 'JsonLimitError';
    this.limit = limit;
  }
}

export class JsonIndex {
  chunks = [];
  length = 0;

  constructor(source) {
    this.source = source;
  }

  add(start, keyStart, keyEnd, parent, position, depth) {
    const id = this.length++;
    const offset = (id % CHUNK_SIZE) * STRIDE;
    if (offset === 0) this.chunks.push(new Int32Array(CHUNK_SIZE * STRIDE));
    const chunk = this.chunks.at(-1);
    chunk[offset + START] = start;
    chunk[offset + KEY_START] = keyStart;
    chunk[offset + KEY_END] = keyEnd;
    chunk[offset + PARENT] = parent;
    chunk[offset + POSITION] = position;
    chunk[offset + DEPTH] = depth;
    return id;
  }

  finish(id, end, children) {
    const chunk = this.chunks[Math.floor(id / CHUNK_SIZE)];
    const offset = (id % CHUNK_SIZE) * STRIDE;
    chunk[offset + END] = end;
    chunk[offset + NEXT] = this.length;
    chunk[offset + CHILDREN] = children;
  }

  field(id, field) {
    return this.chunks[Math.floor(id / CHUNK_SIZE)][(id % CHUNK_SIZE) * STRIDE + field];
  }

  parent(id) { return this.field(id, PARENT); }
  next(id) { return this.field(id, NEXT); }
  position(id) { return this.field(id, POSITION); }
  depth(id) { return this.field(id, DEPTH); }
  childCount(id) { return this.field(id, CHILDREN); }

  key(id) {
    const start = this.field(id, KEY_START);
    return start === -1 ? null : JSON.parse(this.source.slice(start, this.field(id, KEY_END)));
  }

  keyLength(id) { return this.field(id, KEY_END) - this.field(id, KEY_START); }
  valueLength(id) { return this.field(id, END) - this.field(id, START); }

  keyPreview(id, limit = 120) {
    const start = this.field(id, KEY_START);
    if (start === -1) return '';
    return this.preview(start, this.field(id, KEY_END), limit);
  }

  value(id) {
    return this.source.slice(this.field(id, START), this.field(id, END));
  }

  type(id) {
    switch (this.source[this.field(id, START)]) {
      case '{': return 'object';
      case '[': return 'array';
      case '"': return 'string';
      case 't':
      case 'f': return 'boolean';
      case 'n': return 'null';
      default: return 'number';
    }
  }

  valuePreview(id, limit = 140) {
    return this.preview(this.field(id, START), this.field(id, END), limit);
  }

  preview(start, end, limit) {
    if (end - start <= limit) return this.source.slice(start, end);
    let cut = start + limit;
    const tail = this.source.charCodeAt(cut - 1);
    if (tail >= 0xD800 && tail <= 0xDBFF) cut--;
    return `${this.source.slice(start, cut)}…`;
  }

  path(id) {
    const parts = [];
    let remaining = MAX_PATH_CHARS - 1;
    for (let node = id; this.parent(node) !== -1; node = this.parent(node)) {
      // A decoded code unit uses at most six characters as a JSON escape.
      if (this.keyLength(node) > remaining * 6 + 2) return null;
      const key = this.key(node);
      const part = key === null ? `[${this.position(node)}]`
        : simpleKey.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
      remaining -= part.length;
      if (remaining < 0) return null;
      parts.push(part);
    }
    return '$' + parts.reverse().join('');
  }
}

function advance(pattern, source, offset) {
  pattern.lastIndex = offset;
  return pattern.test(source) ? pattern.lastIndex : offset;
}

function* skipSpace(source, offset) {
  while (true) {
    const end = advance(whitespace, source, offset);
    if (end - offset < 8192) return end;
    offset = end;
    yield;
  }
}

function* readString(source, offset) {
  let slices = 0;
  while (true) {
    const end = advance(stringText, source, offset);
    if (end - offset === 8192) {
      offset = end;
      yield;
    } else {
      if (source[end] === '"') return end + 1;
      if (source[end] !== '\\') throw new JsonError(end);
      offset = advance(escapeText, source, end + 1);
      if (offset === end + 1) throw new JsonError(offset);
      if (++slices % 1024 === 0) yield;
    }
  }
}

export function* indexJson(source) {
  if (source.length > MAX_SOURCE_CHARS) throw new JsonLimitError('source');
  const index = new JsonIndex(source);
  const stack = [];
  let offset = yield* skipSpace(source, source.charCodeAt(0) === 0xFEFF ? 1 : 0);

  function* readValue(parent, position, keyStart = -1, keyEnd = -1) {
    const start = offset;
    const first = source[offset];
    if (index.length >= MAX_NODES) throw new JsonLimitError('nodes');
    if (stack.length > MAX_DEPTH) throw new JsonLimitError('depth');
    const node = index.add(start, keyStart, keyEnd, parent, position, stack.length);
    if (first === '{' || first === '[') {
      stack.push({ node, close: first === '{' ? '}' : ']', count: 0 });
      offset++;
      return;
    }
    offset = first === '"' ? yield* readString(source, start + 1) : advance(scalarText, source, start);
    if (offset === start) throw new JsonError(offset);
    index.finish(node, offset, 0);
  }

  yield* readValue(-1, 0);
  let steps = 0;
  while (stack.length) {
    if (++steps % 2048 === 0) yield;
    const frame = stack.at(-1);
    offset = yield* skipSpace(source, offset);
    if (source[offset] === frame.close) {
      index.finish(frame.node, ++offset, frame.count);
      stack.pop();
      continue;
    }
    if (frame.count) {
      if (source[offset] !== ',') throw new JsonError(offset);
      offset = yield* skipSpace(source, offset + 1);
    }
    let keyStart = -1;
    let keyEnd = -1;
    if (frame.close === '}') {
      if (source[offset] !== '"') throw new JsonError(offset);
      keyStart = offset;
      keyEnd = yield* readString(source, offset + 1);
      offset = yield* skipSpace(source, keyEnd);
      if (source[offset] !== ':') throw new JsonError(offset);
      offset = yield* skipSpace(source, offset + 1);
    }
    yield* readValue(frame.node, frame.count++, keyStart, keyEnd);
  }

  offset = yield* skipSpace(source, offset);
  if (offset !== source.length) throw new JsonError(offset);
  return index;
}

export function* visibleNodes(index, expandAll, exceptions) {
  const nodes = [];
  for (let id = 0; id < index.length;) {
    nodes.push(id);
    const expanded = expandAll !== exceptions.has(id);
    id = expanded ? id + 1 : index.next(id);
    if (nodes.length % 4096 === 0) yield;
  }
  return nodes;
}

export function* searchNodes(index, term) {
  if (term.length > MAX_QUERY_CHARS) throw new RangeError('Search query exceeds the length limit');
  const matches = [];
  const query = term.toLowerCase();
  let skipped = false;
  for (let id = 0; id < index.length; id++) {
    if (id && id % 2048 === 0) yield;
    const keyLength = index.keyLength(id);
    if (keyLength > 8192) yield;
    let match = false;
    if (keyLength > MAX_SEARCH_SPAN) skipped = true;
    else match = Boolean(index.key(id)?.toLowerCase().includes(query));
    const type = index.type(id);
    if (!match && type !== 'array' && type !== 'object') {
      const valueLength = index.valueLength(id);
      if (valueLength > 8192) yield;
      if (valueLength > MAX_SEARCH_SPAN) skipped = true;
      else {
        const value = index.value(id);
        const text = type === 'string' ? JSON.parse(value) : value;
        match = text.toLowerCase().includes(query);
      }
    }
    if (match) {
      if (matches.length === MAX_MATCHES) return { matches, skipped, truncated: true };
      matches.push(id);
    }
  }
  return { matches, skipped, truncated: false };
}

export async function inSlices(iterator, signal) {
  while (!signal?.aborted) {
    const deadline = performance.now() + 8;
    do {
      const step = iterator.next();
      if (step.done) return step.value;
    } while (performance.now() < deadline);
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
  }
  return undefined;
}
