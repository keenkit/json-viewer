(() => {
  // Keep the source budget in sync with the parser in lib/json.mjs.
  const MAX_SOURCE_CHARS = 12 * 1024 * 1024;
  const MAX_TEXT_NODES = 8192;
  const PLAIN_PREFIX_CHARS = 4096;

  function documentKind(contentType) {
    const mime = contentType.split(';', 1)[0].trim().toLowerCase();
    if (mime === 'text/plain') return 'plain';
    if (mime === 'application/json' || mime === 'text/json' || /^[^/]+\/[^/]+\+json$/.test(mime)) {
      return 'json';
    }
    return null;
  }

  function documentSource(document, kind) {
    const body = document.body;
    const pre = body?.firstElementChild;
    if (pre?.tagName !== 'PRE' || pre.childNodes.length > MAX_TEXT_NODES) return null;
    // Chrome can append its own JSON formatting control after the text.
    const nativeControl = kind === 'json' && body.childNodes.length === 2 &&
      body.firstChild === pre && body.lastChild.tagName === 'DIV' && body.lastChild.className === 'json-formatter-container';
    if (body.childNodes.length !== 1 && !nativeControl) return null;
    let size = 0;
    let plausible = kind === 'json';
    for (const node of pre.childNodes) {
      if (node.nodeType !== 3) return null;
      if (!plausible) {
        if (size >= PLAIN_PREFIX_CHARS) return null;
        const sample = node.substringData(0, PLAIN_PREFIX_CHARS - size);
        const first = (size === 0 ? sample.replace(/^\uFEFF/, '') : sample).match(/[^\t\n\r ]/);
        if (first) {
          if (!/^[{"\[\-0-9tfn]$/.test(first[0])) return null;
          plausible = true;
        }
      }
      size += node.length;
      if (size > MAX_SOURCE_CHARS) return null;
    }
    return plausible ? pre.textContent : null;
  }

  // Chrome loads manifest content scripts as classic scripts. Node can exercise this gate directly.
  if (typeof module === 'object' && module.exports) {
    module.exports = { documentKind, documentSource };
    return;
  }

  const kind = documentKind(document.contentType);
  if (!kind) return;

  async function inspect() {
    const source = documentSource(document, kind);
    if (source === null) return;
    const body = document.body;
    const pre = body.firstElementChild;
    let documentChanged = false;
    const observer = new MutationObserver(() => { documentChanged = true; });
    observer.observe(body, { subtree: true, childList: true, characterData: true });
    // Avoid laying out a large JSON-typed document while preparing its viewer.
    const hideDuringLoad = kind === 'json' && source.length > 250_000 && !pre.hidden;
    if (hideDuringLoad) pre.hidden = true;
    try {
      const { start } = await import(chrome.runtime.getURL('viewer.mjs'));
      await start(source, kind, host => {
        if (documentChanged || observer.takeRecords().length || document.body !== body) return false;
        body.replaceChildren(host);
        return true;
      });
    } catch (error) {
      console.error('KeenKit JSON Viewer could not display this document.', error);
    } finally {
      observer.disconnect();
      if (hideDuringLoad && pre.isConnected) pre.hidden = false;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inspect, { once: true });
  } else {
    inspect();
  }
})();
