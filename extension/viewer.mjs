// Relative imports resolve to the stable extension ID after Chrome serves a dynamic URL.
const [json, { styles }] = await Promise.all([
  import(chrome.runtime.getURL('lib/json.mjs')),
  import(chrome.runtime.getURL('styles.mjs'))
]);
const { JsonLimitError, MAX_QUERY_CHARS, indexJson, inSlices, searchNodes, visibleNodes } = json;

const ROW_HEIGHT = 34;
const PAGE_ROWS = 20_000;
const RAW_CHARS = 48_000;
const number = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const message = (key, ...args) => chrome.i18n.getMessage(key, args.map(String));

const markup = `
  <div class="frame">
  <header class="masthead">
    <div class="masthead-content">
      <div class="brand">
        <span class="brand-icon" aria-hidden="true">{ }</span>
        <h1 data-message="productName"></h1>
      </div>
      <button id="theme" type="button" data-message="defaultTheme" data-title="themeDescription"></button>
    </div>
  </header>
  <main>
    <div class="heading">
      <h2 data-message="jsonDocument"></h2>
      <span id="size"></span>
    </div>
    <section class="panel" aria-labelledby="controls">
      <span id="controls" class="sr-only" data-message="viewerControls"></span>
      <div class="toolbar">
        <div class="segmented">
          <button id="pretty" type="button" aria-pressed="true" data-message="pretty"></button>
          <button id="raw" type="button" aria-pressed="false" data-message="raw"></button>
        </div>
        <div class="actions" id="expansion">
          <button id="expand" type="button" data-message="expandAll"></button>
          <button id="collapse" type="button" data-message="collapseAll"></button>
        </div>
        <div class="search" id="find">
          <label for="query" class="sr-only" data-message="search"></label>
          <input id="query" type="search" autocomplete="off" spellcheck="false" data-placeholder="search">
          <span id="search-status" role="status"></span>
          <button id="previous" class="symbol" type="button" data-label="findPrevious" disabled>↑</button>
          <button id="next" class="symbol" type="button" data-label="findNext" disabled>↓</button>
        </div>
      </div>
      <div id="selection" class="selection">
        <code id="path"></code>
        <span id="copy-status" role="status"></span>
        <button id="copy-value" type="button" data-message="copyValue" data-title="copyDescription"></button>
        <button id="copy-path" type="button" data-message="copyPath" data-title="copyDescription"></button>
      </div>
      <p id="error" class="error" role="alert" hidden></p>
      <div id="tree" role="tree" tabindex="0" data-label="tree"><div id="rows" role="none"></div></div>
      <pre id="source" tabindex="0" data-label="rawSource" hidden></pre>
      <footer class="panel-footer">
        <span id="range"></span>
        <div id="paging" class="actions" hidden>
          <button id="page-prev" type="button" data-message="previousPage"></button>
          <button id="page-next" type="button" data-message="nextPage"></button>
        </div>
      </footer>
    </section>
    <p class="local-handling" data-message="localHandling"></p>
  </main>
  </div>`;

function formatSize(bytes) {
  if (bytes < 1000) return message('bytes', number.format(bytes));
  if (bytes < 1_000_000) return message('kilobytes', decimal.format(bytes / 1000));
  return message('megabytes', decimal.format(bytes / 1_000_000));
}

function* errorLocation(source, offset) {
  let line = 1;
  let column = 1;
  let start = source.charCodeAt(0) === 0xFEFF ? 1 : 0;
  while (start < offset) {
    let end = Math.min(start + 8192, offset);
    if (end < offset && source[end - 1] === '\r' && source[end] === '\n') end++;
    const lines = source.slice(start, end).split(/\r\n|[\r\n]/);
    if (lines.length > 1) column = 1;
    line += lines.length - 1;
    column += lines.at(-1).length;
    start = end;
    yield;
  }
  return [number.format(line), number.format(column)];
}

function buildRawPages(source) {
  const offsets = [0];
  let start = 0;
  while (start + RAW_CHARS < source.length) {
    let end = start + RAW_CHARS;
    const line = source.slice(end - 4096, end).lastIndexOf('\n');
    if (line !== -1) end += line - 4095;
    const last = source.charCodeAt(end - 1);
    if (last >= 0xD800 && last <= 0xDBFF) end--;
    offsets.push(end);
    start = end;
  }
  offsets.push(source.length);
  return offsets;
}

async function writeClipboard(text, shadow) {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // HTTP endpoints and restricted clipboard contexts can use the user-gesture fallback.
  }
  const previous = shadow.activeElement;
  const field = document.createElement('textarea');
  field.className = 'clipboard';
  field.value = text;
  field.readOnly = true;
  shadow.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    previous?.focus();
  }
}

export async function start(source, kind, display) {
  let index;
  let notice;
  try {
    index = await inSlices(indexJson(source));
  } catch (error) {
    const limited = error instanceof JsonLimitError;
    if (!limited && typeof error.offset !== 'number') throw error;
    if (kind === 'plain' || (limited && error.limit === 'source')) return;
    notice = limited ? message(error.limit === 'depth' ? 'depthLimit' : 'nodeLimit')
      : message('invalidJson', ...await inSlices(errorLocation(source, error.offset)));
  }
  return mount(source, index, notice, display);
}

function mount(source, index, notice, display) {
  const host = document.createElement('div');
  host.dataset.keenkitJsonViewer = '';
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles);
  shadow.adoptedStyleSheets = [sheet];
  shadow.innerHTML = markup;
  const get = id => shadow.getElementById(id);
  const tree = get('tree');
  const rows = get('rows');
  const query = get('query');
  const searchStatus = get('search-status');
  const copyStatus = get('copy-status');
  const copyPath = get('copy-path');
  const rawSource = get('source');
  const pathLabel = get('path');
  const range = get('range');
  const paging = get('paging');
  const pagePrev = get('page-prev');
  const pageNext = get('page-next');
  const pretty = get('pretty');
  const raw = get('raw');
  const previousMatch = get('previous');
  const nextMatch = get('next');
  const theme = get('theme');
  for (const element of shadow.querySelectorAll('[data-message]')) {
    element.textContent = message(element.dataset.message);
  }
  for (const element of shadow.querySelectorAll('[data-label]')) {
    const label = message(element.dataset.label);
    element.setAttribute('aria-label', label);
    if (element.tagName === 'BUTTON') element.title = label;
  }
  for (const element of shadow.querySelectorAll('[data-title]')) {
    element.title = message(element.dataset.title);
  }
  query.placeholder = message(query.dataset.placeholder);
  query.maxLength = MAX_QUERY_CHARS + 1;
  get('size').textContent = formatSize(new Blob([source]).size);

  const colorScheme = matchMedia('(prefers-color-scheme: dark)');
  const themes = ['defaultTheme', 'lightTheme', 'darkTheme'];
  const frame = shadow.querySelector('.frame');
  let themeChoice = 0;
  function setTheme() {
    frame.dataset.theme = (themeChoice === 2 || (themeChoice === 0 && colorScheme.matches)) ? 'dark' : 'light';
    theme.textContent = message(themes[themeChoice]);
  }
  theme.addEventListener('click', () => {
    themeChoice = (themeChoice + 1) % themes.length;
    setTheme();
  });
  setTheme();

  function connectViewer() {
    if (!display(host)) return false;
    colorScheme.addEventListener('change', setTheme);
    return true;
  }

  let rawMode = Boolean(notice);
  let rawPages;
  let rawPage = 0;
  let treePage = 0;
  let nodes = [];
  let expandedByDefault = false;
  let expansion = new Set([0]);
  let selected = 0;
  let selectedPath;
  let selectedRow = 0;
  let matches = [];
  let searchNote = '';
  let matchPosition = -1;
  let searchRun;
  let treeRun;
  let firstPaint = true;

  function isExpanded(id) {
    return expandedByDefault !== expansion.has(id);
  }

  function setExpanded(id, expanded) {
    if (expandedByDefault === expanded) expansion.delete(id);
    else expansion.add(id);
  }

  function valueSpan(text, type) {
    const span = document.createElement('span');
    span.className = type;
    span.textContent = text;
    return span;
  }

  function renderTree() {
    if (rawMode || !nodes.length) return;
    const offset = treePage * PAGE_ROWS;
    const count = Math.min(PAGE_ROWS, nodes.length - offset);
    const start = Math.max(0, Math.floor(tree.scrollTop / ROW_HEIGHT) - 6);
    const end = Math.min(count, Math.ceil((tree.scrollTop + tree.clientHeight) / ROW_HEIGHT) + 6);
    rows.style.height = `${count * ROW_HEIGHT}px`;
    const fragment = document.createDocumentFragment();
    for (let row = start; row < end; row++) {
      const id = nodes[offset + row];
      const depth = index.depth(id);
      const children = index.childCount(id);
      const type = index.type(id);
      const item = document.createElement('div');
      item.id = `node-${id}`;
      item.className = 'row';
      item.dataset.node = id;
      item.setAttribute('role', 'treeitem');
      item.setAttribute('aria-level', depth + 1);
      item.setAttribute('aria-selected', String(id === selected));
      item.style.top = `${row * ROW_HEIGHT}px`;
      item.style.paddingInlineStart = `${16 + Math.min(depth, 25) * 17}px`;
      const caret = valueSpan(children ? (isExpanded(id) ? '▾' : '▸') : '', 'caret');
      caret.setAttribute('aria-hidden', 'true');
      if (children) {
        caret.dataset.toggle = '';
        item.setAttribute('aria-expanded', String(isExpanded(id)));
      }
      item.append(caret);
      const key = index.keyPreview(id);
      if (id === 0) item.append(valueSpan(message('root'), 'root'));
      else if (key) item.append(valueSpan(key, 'key'), valueSpan(':', 'separator'));
      else item.append(valueSpan(`[${index.position(id)}]`, 'array-index'));
      const value = type === 'array' || type === 'object'
        ? message(type === 'array' ? 'arrayCount' : 'objectCount', number.format(children))
        : index.valuePreview(id);
      item.append(valueSpan(value, type));
      fragment.append(item);
    }
    rows.replaceChildren(fragment);
    if (selectedRow >= offset + start && selectedRow < offset + end) {
      tree.setAttribute('aria-activedescendant', `node-${selected}`);
    } else {
      tree.removeAttribute('aria-activedescendant');
    }
    range.textContent = message('range',
      number.format(offset + 1), number.format(offset + count), number.format(nodes.length));
    updatePaging(treePage, Math.ceil(nodes.length / PAGE_ROWS));
  }

  function updatePaging(page, count) {
    paging.hidden = count <= 1;
    pagePrev.disabled = page === 0;
    pageNext.disabled = page >= count - 1;
  }

  function setSelection(row, reveal = true) {
    const page = Math.floor(row / PAGE_ROWS);
    const changedPage = treePage !== page;
    treePage = page;
    selectedRow = row;
    selected = nodes[row];
    selectedPath = index.path(selected);
    pathLabel.textContent = selectedPath ?? message('pathLimit');
    copyPath.disabled = selectedPath === null;
    copyStatus.textContent = '';
    // A new page can have a different scroll height, so establish it before scrolling.
    rows.style.height = `${Math.min(PAGE_ROWS, nodes.length - page * PAGE_ROWS) * ROW_HEIGHT}px`;
    if (changedPage) tree.scrollTop = 0;
    if (reveal && !rawMode) {
      const top = (row % PAGE_ROWS) * ROW_HEIGHT;
      if (top < tree.scrollTop) tree.scrollTop = top;
      else if (top + ROW_HEIGHT > tree.scrollTop + tree.clientHeight) {
        tree.scrollTop = top + ROW_HEIGHT - tree.clientHeight;
      }
    }
    renderTree();
  }

  function rowFor(id) {
    let low = 0;
    let high = nodes.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      if (nodes[mid] === id) return mid;
      if (nodes[mid] < id) low = mid + 1;
      else high = mid - 1;
    }
    return -1;
  }

  async function rebuild(target) {
    treeRun?.abort();
    const run = new AbortController();
    treeRun = run;
    tree.setAttribute('aria-busy', 'true');
    const nextNodes = await inSlices(visibleNodes(index, expandedByDefault, expansion), run.signal);
    if (run.signal.aborted) return;
    nodes = nextNodes;
    let row = rowFor(target);
    while (row === -1) {
      target = index.parent(target);
      row = rowFor(target);
    }
    setSelection(row);
    tree.removeAttribute('aria-busy');
    if (firstPaint) {
      firstPaint = false;
      if (connectViewer()) {
        new ResizeObserver(renderTree).observe(tree);
        renderTree();
      }
    }
  }

  function showRaw() {
    rawPages ??= buildRawPages(source);
    rawSource.textContent = source.slice(rawPages[rawPage], rawPages[rawPage + 1]);
    rawSource.scrollTop = 0;
    range.textContent = message('pageCount', number.format(rawPage + 1), number.format(rawPages.length - 1));
    updatePaging(rawPage, rawPages.length - 1);
  }

  function setMode(showingRaw) {
    rawMode = showingRaw;
    pretty.setAttribute('aria-pressed', String(!rawMode));
    raw.setAttribute('aria-pressed', String(rawMode));
    tree.hidden = get('find').hidden = get('expansion').hidden = get('selection').hidden = rawMode;
    rawSource.hidden = !rawMode;
    if (rawMode) showRaw();
    else setSelection(selectedRow);
  }

  function toggle(id) {
    if (!index.childCount(id)) return;
    setExpanded(id, !isExpanded(id));
    void rebuild(id);
  }

  function goToMatch(position) {
    if (!matches.length) return;
    matchPosition = (position + matches.length) % matches.length;
    searchStatus.textContent = message('matchCount', number.format(matchPosition + 1), number.format(matches.length)) + searchNote;
    const id = matches[matchPosition];
    for (let ancestor = index.parent(id); ancestor !== -1; ancestor = index.parent(ancestor)) {
      setExpanded(ancestor, true);
    }
    void rebuild(id);
  }

  async function search() {
    searchRun?.abort();
    const run = new AbortController();
    searchRun = run;
    matches = [];
    matchPosition = -1;
    previousMatch.disabled = nextMatch.disabled = true;
    const term = query.value.trim();
    if (!term) {
      searchStatus.textContent = '';
      return;
    }
    if (term.length > MAX_QUERY_CHARS) {
      searchStatus.textContent = message('queryLimit');
      return;
    }
    searchStatus.textContent = message('searching');
    const found = await inSlices(searchNodes(index, term), run.signal);
    if (run.signal.aborted) return;
    matches = found.matches;
    searchNote = '';
    if (found.truncated) searchNote += ` · ${message('matchLimit')}`;
    if (found.skipped) searchNote += ` · ${message('spanLimit')}`;
    if (!matches.length) {
      searchStatus.textContent = message('noMatches') + searchNote;
      return;
    }
    previousMatch.disabled = nextMatch.disabled = false;
    goToMatch(0);
  }

  function changePage(direction) {
    const nextPage = (rawMode ? rawPage : treePage) + direction;
    if (rawMode) {
      rawPage = nextPage;
      showRaw();
    } else {
      setSelection(nextPage * PAGE_ROWS);
    }
    if (shadow.activeElement?.disabled) (rawMode ? rawSource : tree).focus();
  }

  pagePrev.addEventListener('click', () => changePage(-1));
  pageNext.addEventListener('click', () => changePage(1));
  if (notice) {
    const error = get('error');
    error.textContent = notice;
    error.hidden = false;
    pretty.disabled = true;
    setMode(true);
    connectViewer();
    return;
  }
  pretty.addEventListener('click', () => setMode(false));
  raw.addEventListener('click', () => setMode(true));
  get('expand').addEventListener('click', () => {
    expandedByDefault = true;
    expansion = new Set();
    void rebuild(selected);
  });
  get('collapse').addEventListener('click', () => {
    expandedByDefault = false;
    expansion = new Set();
    void rebuild(0);
  });
  get('copy-value').addEventListener('click', async event => {
    if (!event.isTrusted || !host.isConnected) return;
    copyStatus.textContent = message(await writeClipboard(index.value(selected), shadow) ? 'copiedValue' : 'clipboardError');
  });
  copyPath.addEventListener('click', async event => {
    if (!event.isTrusted || !host.isConnected || selectedPath === null) return;
    copyStatus.textContent = message(await writeClipboard(selectedPath, shadow) ? 'copiedPath' : 'clipboardError');
  });
  query.addEventListener('input', search);
  query.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    goToMatch(matchPosition + (event.shiftKey ? -1 : 1));
  });
  previousMatch.addEventListener('click', () => goToMatch(matchPosition - 1));
  nextMatch.addEventListener('click', () => goToMatch(matchPosition + 1));
  tree.addEventListener('click', event => {
    const row = event.target.closest('[data-node]');
    if (!row) return;
    const id = Number(row.dataset.node);
    tree.focus({ preventScroll: true });
    if (event.target.closest('[data-toggle]')) toggle(id);
    else setSelection(rowFor(id), false);
  });
  tree.addEventListener('scroll', renderTree, { passive: true });
  tree.addEventListener('keydown', event => {
    const children = index.childCount(selected);
    switch (event.key) {
      case 'ArrowDown': setSelection(Math.min(nodes.length - 1, selectedRow + 1)); break;
      case 'ArrowUp': setSelection(Math.max(0, selectedRow - 1)); break;
      case 'Home': setSelection(0); break;
      case 'End': setSelection(nodes.length - 1); break;
      case 'ArrowRight':
        if (children && isExpanded(selected) && nodes[selectedRow + 1] === selected + 1) {
          setSelection(selectedRow + 1);
        } else if (children && !isExpanded(selected)) toggle(selected);
        break;
      case 'ArrowLeft':
        if (children && isExpanded(selected)) toggle(selected);
        else if (selected !== 0) setSelection(rowFor(index.parent(selected)));
        break;
      case 'Enter':
      case ' ': toggle(selected); break;
      default: return;
    }
    event.preventDefault();
  });
  return rebuild(0);
}
