const input = document.getElementById('input');
const output = document.getElementById('output');
const status = document.getElementById('status');
const copy = document.getElementById('copy');
const tokenStart = /["{}\[\]:,]|[^\t\n\r "{}\[\]:,]+/g;
const OUTPUT_LIMIT = 24_000_000;

function showStatus(text, error = false) {
  status.textContent = text;
  status.toggleAttribute('data-error', error);
}

function writeOutput(text = '') {
  output.value = text;
  copy.disabled = text.length === 0;
}

function* tokens(source) {
  tokenStart.lastIndex = 0;
  for (let match = tokenStart.exec(source); match; match = tokenStart.exec(source)) {
    if (match[0] !== '"') {
      yield match[0];
      continue;
    }
    let end = match.index;
    while (true) {
      end = source.indexOf('"', end + 1);
      let backslash = end - 1;
      while (source[backslash] === '\\') backslash--;
      if ((end - backslash) % 2 === 1) break;
    }
    tokenStart.lastIndex = end + 1;
    yield source.slice(match.index, end + 1);
  }
}

function formatSource(source, pretty) {
  let formatted = '';
  let previous;
  let depth = 0;
  let lineBreak = false;
  for (const token of tokens(source)) {
    if (token === '}' || token === ']') {
      depth--;
      lineBreak = previous !== '{' && previous !== '[';
    }
    if (pretty && lineBreak) {
      if (formatted.length + 1 + depth * 2 + token.length > OUTPUT_LIMIT) return null;
      formatted += '\n' + '  '.repeat(depth);
    }
    formatted += pretty && token === ':' ? ': ' : token;
    if (formatted.length > OUTPUT_LIMIT) return null;
    if (token === '{' || token === '[') depth++;
    lineBreak = token === '{' || token === '[' || token === ',';
    previous = token;
  }
  return formatted;
}

function run(mode) {
  writeOutput();
  const source = input.value.replace(/^\uFEFF/, '');
  try {
    JSON.parse(source);
  } catch (error) {
    showStatus(`Invalid JSON. ${error.message}`, true);
    return;
  }
  if (mode === 'validate') {
    showStatus('Valid JSON.');
    return;
  }
  const result = formatSource(source, mode === 'format');
  if (result === null) {
    showStatus('Valid JSON. The result exceeds the output size limit.', true);
    return;
  }
  writeOutput(result);
  showStatus(mode === 'format' ? 'JSON formatted.' : 'JSON minified.');
}

for (const mode of ['format', 'minify', 'validate']) {
  document.getElementById(mode).addEventListener('click', () => run(mode));
}

input.addEventListener('input', () => {
  writeOutput();
  showStatus('');
});

copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(output.value);
    showStatus('Output copied.');
  } catch {
    output.select();
    if (document.execCommand('copy')) {
      copy.focus();
      showStatus('Output copied.');
    } else {
      showStatus('Output selected. Use your keyboard shortcut to copy.');
    }
  }
});
