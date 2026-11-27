export const styles = `
:host {
  position: fixed;
  z-index: 2147483647;
  inset: 0;
  overflow: auto;
}
.frame {
  --canvas: #edf2f8;
  --paper: #ffffff;
  --soft: #f5f8fc;
  --hover: #eff4fb;
  --selected: #e6effe;
  --ink: #17243a;
  --muted: #4d5e77;
  --line: #d2deed;
  --accent: #234ea5;
  --focus: #285bce;
  --key: #244e9f;
  --string: #076549;
  --number: #904012;
  --literal: #733e95;
  --error: #ab2637;
  display: flex;
  flex-direction: column;
  min-height: 100%;
  background: var(--canvas);
  color: var(--ink);
  color-scheme: light;
  font: 16px/1.5 system-ui, sans-serif;
}
.frame[data-theme="dark"] {
  --canvas: #111927;
  --paper: #192334;
  --soft: #202d42;
  --hover: #26354c;
  --selected: #2b4164;
  --ink: #eaf1ff;
  --muted: #adbed7;
  --line: #3b4c65;
  --accent: #b5cdff;
  --focus: #94b9ff;
  --key: #adcbff;
  --string: #8ce4c3;
  --number: #ffc492;
  --literal: #e3b6ff;
  --error: #ffadb7;
  color-scheme: dark;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.masthead { flex: 0 0 auto; background: #14233b; color: #f0f5ff; }
.masthead-content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 72px;
  max-width: 1360px;
  margin: auto;
  gap: 12px;
  padding: 12px clamp(16px, 5vw, 64px);
}
.brand, .heading, .actions, .segmented, .search { display: flex; align-items: center; gap: 8px; }
.brand { gap: 12px; }
.brand-icon {
  display: grid;
  place-items: center;
  flex: 0 0 36px;
  height: 36px;
  border-radius: 9px;
  background: #adf1d6;
  color: #14233b;
  font: 700 16px/1 ui-monospace, monospace;
}
h1, h2, p { margin: 0; }
h1 { font-size: 1rem; font-weight: 650; }
h2 { font-size: clamp(1.35rem, 3vw, 1.9rem); font-weight: 650; letter-spacing: -.036em; }
main {
  display: flex;
  flex-direction: column;
  flex: 1 0 auto;
  width: 100%;
  max-width: 1360px;
  margin-inline: auto;
  padding: 28px clamp(16px, 5vw, 64px);
}
.heading { gap: 14px; margin-bottom: 14px; }
#size {
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 2px 8px;
  background: var(--paper);
  color: var(--muted);
  font-size: .8125rem;
  white-space: nowrap;
}
.panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--paper);
}
.local-handling { margin-top: 12px; color: var(--muted); font-size: .8125rem; }
.toolbar, .selection, .panel-footer {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-height: 58px;
  padding: 9px 14px;
  background: var(--soft);
}
.toolbar, .selection { border-bottom: 1px solid var(--line); }
.toolbar { gap: 14px; }
.selection { background: var(--paper); }
.panel-footer { justify-content: space-between; border-top: 1px solid var(--line); }
button, input {
  min-height: 34px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--paper);
  color: var(--ink);
  font: inherit;
  font-size: .875rem;
}
button { cursor: pointer; padding: 4px 11px; white-space: nowrap; }
button:hover:not(:disabled), button[aria-pressed="true"] { background: var(--selected); color: var(--accent); }
button[aria-pressed="true"] { font-weight: 650; }
button:disabled { cursor: default; opacity: .5; }
#theme { border-color: #627794; background: #233654; color: #f0f5ff; }
#theme:hover { background: #334b70; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
#tree:focus-visible, #source:focus-visible { outline-offset: -3px; }
.segmented { gap: 0; }
.segmented button:first-child { border-radius: 6px 0 0 6px; }
.segmented button:last-child { border-left: 0; border-radius: 0 6px 6px 0; }
.search { flex-wrap: wrap; margin-inline-start: auto; }
input { width: min(230px, 60vw); padding: 4px 9px; }
input::placeholder { color: var(--muted); }
.symbol { min-width: 34px; padding: 4px; }
#path {
  flex: 1 1 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--accent);
  font-size: .875rem;
}
#copy-status, #search-status, #range { font-size: .8125rem; color: var(--muted); }
#tree, #source { flex: 1 1 0; min-height: 235px; overflow: auto; }
#tree { overflow-anchor: none; }
#source {
  margin: 0;
  padding: 14px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 2;
}
#source, #path, .row { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
#rows { position: relative; min-width: 100%; width: max-content; }
.row {
  position: absolute;
  inset-inline: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding-inline-end: 12px;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  font-size: .875rem;
}
.row:hover { background: var(--hover); }
.row[aria-selected="true"] { background: var(--selected); box-shadow: inset 3px 0 var(--focus); }
.row span:not(.caret) { overflow: hidden; text-overflow: ellipsis; }
.caret { flex: 0 0 22px; height: 100%; line-height: 34px; text-align: center; color: var(--muted); }
.caret[data-toggle]:hover { background: var(--line); }
.key, .root { color: var(--key); font-weight: 650; }
.separator, .array-index, .array, .object { color: var(--muted); }
.string { color: var(--string); }
.number { color: var(--number); }
.boolean, .null { color: var(--literal); }
.error { padding: 12px 14px; border-bottom: 1px solid var(--line); color: var(--error); }
.sr-only, .clipboard {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (max-width: 800px) {
  .search { flex: 1 0 100%; margin-inline-start: 0; }
}
`;
