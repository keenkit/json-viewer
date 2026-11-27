const webPages = ['http://*/*', 'https://*/*'];
const jsonSuffix = /^[a-z\d!#$%&'*+.^_`|~-]+\/[a-z\d!#$%&'*+.^_`|~-]+\+json$/i;

function displayJsonAsText({ tabId, statusCode, method, responseHeaders = [] }) {
  if (tabId < 0 || method === 'HEAD' || statusCode < 200 || [204, 205, 304].includes(statusCode)) return;

  const contentTypes = [];
  for (const [index, { name, value }] of responseHeaders.entries()) {
    switch (name.toLowerCase()) {
      case 'content-disposition':
        if (value === undefined || !/^\s*inline\s*(?:;|$)/i.test(value)) return;
        break;
      case 'location':
        if ([300, 301, 302, 303, 307, 308].includes(statusCode)) return;
        break;
      case 'content-type':
        contentTypes.push(index);
        break;
    }
  }
  if (contentTypes.length !== 1) return;
  const [index] = contentTypes;
  const header = responseHeaders[index];
  if (typeof header.value !== 'string') return;
  const semicolon = header.value.indexOf(';');
  const mime = (semicolon < 0 ? header.value : header.value.slice(0, semicolon)).trim().toLowerCase();
  if (mime !== 'application/json' && mime !== 'text/json' && !jsonSuffix.test(mime)) return;

  // Gecko renders text/*+json as inert text without its built-in JSON viewer.
  // Keep the +json suffix so the content script can still show malformed JSON.
  const parameters = semicolon < 0 ? '' : header.value.slice(semicolon);
  const hasCharset = /;\s*charset\s*=/i.test(parameters.replace(/"(?:[^"\\]|\\.)*"/g, '""'));
  const isText = mime.startsWith('text/');
  if (isText && hasCharset) return;
  const type = isText ? mime : 'text/keenkit+json';
  const charset = hasCharset ? '' : '; charset=UTF-8';
  const headers = responseHeaders.slice();
  headers[index] = { name: header.name, value: `${type}${parameters}${charset}` };
  return { responseHeaders: headers };
}

browser.webRequest.onHeadersReceived.addListener(
  displayJsonAsText,
  { urls: webPages, types: ['main_frame'] },
  ['blocking', 'responseHeaders']
);
