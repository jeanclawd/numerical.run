/* numerical.run: the page.
 *
 * One Python notebook (.nb.md), two views of it: Notebook to write, App to use.
 *
 * Everything is in the URL:
 *   #code=<base64> | ?gist=<id> | ?doc=<url>   the document; none of them: the gallery
 *   ?new                                       a blank notebook
 *   ?edit                                      open in the notebook, not the app
 *   ?editor=classic                            edit the whole file in one editor
 */

const V = document.body.dataset.v || String(Date.now());
const APP_VERSION = 'v0.7.0';   // numerical.run release — bump on each release
const CFG = window.NUMCFG || {};
const MONACO = CFG.monaco || './monaco';
const PYODIDE = (CFG.pyodide && !CFG.pyodide.startsWith('__')) ? CFG.pyodide : 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
const PYC = (CFG.pyc && !CFG.pyc.startsWith('__')) ? CFG.pyc : null;   // precompiled wheels + stdlib (scripts/build-pyc.mjs)
const q = (s) => document.querySelector(s);
const status = (t) => { for (const s of document.querySelectorAll('#status2, .nr-loading-text')) s.textContent = t; };
const b64encode = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

const MATLAB_BRANCH = 'https://github.com/jeanclawd/numerical.run/tree/matlab';
const DEFAULT_DOC = `# Untitled

A Python notebook that runs in your browser. Edit a cell and hit **▸ Run**
(⌘/Ctrl+Enter), then switch to **App** to use it.

\`\`\`python {jupyter.code-cell}
import numpy as np
import matplotlib.pyplot as plt

f = nr.slider("frequency", 1, 8, 3)
x = np.linspace(0, 2 * np.pi, 400)
plt.plot(x, np.sin(f * x))
\`\`\`
`;

// ---------------------------------------------------------------- imports + kernel
const { createKernel } = await import(`./kernel.js?v=${V}`);
const { renderElements } = await import(`./render.js?v=${V}`);
const { parseNbMd, serializeNbMd, newCell, isPython, savedElements } = await import('./nbmd.js');
const { mdToHtml } = await import(`./md.js?v=${V}`);
const { toNbMd } = await import(`./importers.js?v=${V}`);

const isCode = (c) => c.kind === 'code';
const canRun = (c) => isCode(c) && isPython(c.lang);

// One Python, started when a document first needs it: the gallery starts none.
let kernel = null, starting = null;
function startKernel() {
  return starting ??= createKernel({
    status, pyodideUrl: PYODIDE, pycUrl: PYC, nrUrl: `./nr.py?v=${V}`, workerUrl: `./worker.js?v=${V}`,
    code: doc.cells.filter(canRun).map((c) => c.source).join('\n'), appVersion: APP_VERSION,
  }).then((k) => (kernel = k), (err) => { starting = null; throw err; });
}

// ---------------------------------------------------------------- state
let editorMode = 'notebook';          // 'notebook' | 'classic'  (URL: ?editor=)
let editing = false;                  // authoring vs. App view  (URL: ?edit)
let doc = { frontmatter: null, cells: [] };
let source = '';
let lastByCell = new Map();           // cell index -> elements of its last run
let ran = false;                      // has Python run this document yet?
let blobEditor = null, monacoReady = false;
const cellEditors = new Map();
const mdEditing = new Set();          // markdown cell ids currently open in an editor
let pendingFocus = null;              // code cell id to focus after the next render
let rendering = false;                // guard: ignore blur events fired during a re-render
const counters = {};

// ---------------------------------------------------------------- run + render
function currentSource() { return editing && editorMode === 'notebook' ? serializeNbMd(doc) : (blobEditor ? blobEditor.getValue() : source); }
async function runAll() {
  if (!doc.cells.some(canRun)) { ran = true; status('ready'); render(); return; }
  render();                                        // prose and saved results first, then Python
  try { await startKernel(); }
  catch (err) { ran = true; lastByCell = new Map([[doc.cells.findIndex(canRun), [{ type: 'error', text: `Python did not start: ${err.message}\nCheck the connection, then reload the page.` }]]]); render(); return; }
  status('running…'); const t0 = performance.now();
  const first = !ran;                              // the first run shows each cell as it finishes
  lastByCell = await kernel.runAll(doc.cells, (i, byCell) => { if (first) { lastByCell = byCell; render(); } }); ran = true;
  const e = q('#dev-time'); if (e) e.textContent = `${Math.round(performance.now() - t0)} ms`;
  status('ran'); render();
}
async function loadText(text) { source = text; doc = parseNbMd(text); syncEditors(); runAll(); }
function render() { (editing && editorMode === 'notebook') ? renderCellsOutputs() : renderApp(); }

// What a code cell shows: its last run, or before the first one its saved results.
function outputs(cell, i = doc.cells.indexOf(cell)) {
  if (!canRun(cell)) return [{ type: 'caption', text: `${cell.lang} cell, shown but not run: numerical.run runs Python` }];
  return lastByCell.get(i) ?? (ran ? [] : savedElements(cell));
}
function renderApp() {
  const elements = [];
  if (doc.cells.some((c) => isCode(c) && c.lang === 'matlab')) elements.push({ type: 'text', html: mdToHtml(`> This notebook is written in MATLAB. numerical.run now runs Python; the MATLAB version is kept on [its own branch](${MATLAB_BRANCH}).`) });
  let waiting = !ran && doc.cells.some(canRun);
  doc.cells.forEach((cell, i) => {
    if (!isCode(cell)) { elements.push({ type: 'text', html: mdToHtml(cell.source) }); return; }
    if (!canRun(cell)) elements.push({ type: 'code', text: cell.source });
    if (waiting && canRun(cell) && !lastByCell.has(i)) { elements.push({ type: 'loading', text: q('#status2').textContent || 'loading Python…' }); waiting = false; }
    elements.push(...outputs(cell, i));
  });
  renderElements(q('#pv-app'), elements, appSetState);
}
function appSetState(label, value, opts = {}) { kernel.markWidget(label, value, opts.once); kernel.runAll(doc.cells).then((byCell) => { lastByCell = byCell; render(); }); }
function cellSetState(cell) { return (label, value, opts = {}) => { kernel.markWidget(label, value, opts.once); kernel.runCell(cell).then((els) => { lastByCell.set(doc.cells.indexOf(cell), els); updateCellOut(cell); }); }; }

// ---------------------------------------------------------------- Monaco
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(src)); document.head.appendChild(s); }); }
async function ensureMonaco() {
  if (monacoReady) return;
  const BASE = /^https?:/.test(MONACO) ? MONACO : new URL(MONACO, location.href).href.replace(/\/$/, '');
  await loadScript(`${BASE}/vs/loader.js`);
  self.MonacoEnvironment = { getWorkerUrl() { return URL.createObjectURL(new Blob([`self.MonacoEnvironment={baseUrl:'${BASE}/'};importScripts('${BASE}/vs/base/worker/workerMain.js');`], { type: 'text/javascript' })); } };
  require.config({ paths: { vs: `${BASE}/vs` } });
  await new Promise((res) => require(['vs/editor/editor.main'], res));
  monacoReady = true;
}
const theme = () => (matchMedia('(prefers-color-scheme: dark)').matches ? 'vs-dark' : 'vs');
const CELL_OPTS = (cell) => ({
  language: isCode(cell) ? cell.lang : 'markdown', theme: theme(), fontSize: 13, lineHeight: 19, minimap: { enabled: false },
  lineNumbers: 'off', wordWrap: 'on', folding: false, tabSize: 4, automaticLayout: true, scrollBeyondLastLine: false,
  overviewRulerLanes: 0, hideCursorInOverviewRuler: true, renderLineHighlight: 'none', contextmenu: false,
  scrollbar: { vertical: 'hidden', horizontal: 'hidden', handleMouseWheel: false, verticalScrollbarSize: 0, horizontalScrollbarSize: 0 },
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
});

// ---------------------------------------------------------------- classic (Monaco blob)
async function ensureBlob() {
  await ensureMonaco();
  if (!blobEditor) {
    blobEditor = monaco.editor.create(q('#editor'), {
      value: source, language: 'markdown', theme: theme(), fontSize: 13, minimap: { enabled: false },
      automaticLayout: true, scrollBeyondLastLine: false, wordWrap: 'on', tabSize: 4,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    });
    blobEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => loadText(blobEditor.getValue()));
  } else { blobEditor.setValue(source); }
  requestAnimationFrame(() => blobEditor.layout());
}

// ---------------------------------------------------------------- notebook (cells)
function autoHeight(ed, el) { el.style.height = (ed.getContentHeight() + 2) + 'px'; ed.layout(); }

// Insert a cell at any position. Empty code/text cells open focused; a prefilled
// (widget) cell does not steal focus.
function insertAt(index, kind, src = '') {
  const cell = newCell(kind, src);
  doc.cells.splice(index, 0, cell);
  if (kind === 'markdown') mdEditing.add(cell.id);
  else if (!src) pendingFocus = cell.id;
  renderCells();
  return cell;
}
function insertWidgetAt(index, w) {
  const { name, label } = uniq(w.kind);
  const cell = insertAt(index, 'code', w.py(name, label));
  runCellById(cell);                       // render the widget immediately
}
// A gap control: a subtle "+" that expands to Code / Text / Widget▸ and inserts
// at `index`. Widgets land here as their own cell — same gesture as adding a cell.
function insertControl(index) {
  const wrap = document.createElement('div'); wrap.className = 'nb-ins';
  const plus = document.createElement('button'); plus.className = 'plus'; plus.textContent = '+'; plus.title = 'Insert here';
  const mk = (cls, label, fn) => { const b = document.createElement('button'); if (cls) b.className = cls; b.textContent = label; b.onclick = fn; return b; };
  plus.onclick = () => {
    plus.remove();
    const choice = document.createElement('div'); choice.className = 'choice';
    choice.append(
      mk(null, '＋ Code', () => insertAt(index, 'code')),
      mk(null, '＋ Text', () => insertAt(index, 'markdown')),
      mk(null, '＋ Widget ▸', () => { choice.remove(); wrap.appendChild(widgetMenu(index)); }),
    );
    wrap.appendChild(choice);
    setTimeout(() => {
      // isConnected guard: a button removed mid-handling (Code/Text/Widget) must
      // not be treated as an "outside" click and collapse the freshly-opened menu.
      const off = (e) => { if (e.target.isConnected && !wrap.contains(e.target)) { document.removeEventListener('click', off); wrap.replaceChildren(plus); } };
      document.addEventListener('click', off);
    }, 0);
  };
  wrap.appendChild(plus);
  return wrap;
}
function widgetMenu(index) {
  const m = document.createElement('div'); m.className = 'wchoice';
  for (const w of WIDGETS) { const b = document.createElement('button'); b.textContent = w.label; b.onclick = () => insertWidgetAt(index, w); m.appendChild(b); }
  return m;
}
function renderCells() {
  rendering = true;
  const root = q('#cells'), top = root.scrollTop;
  cellEditors.forEach((ed) => { try { ed.dispose(); } catch {} });
  cellEditors.clear(); root.innerHTML = '';
  root.appendChild(insertControl(0));
  doc.cells.forEach((cell, i) => { root.appendChild(cellNode(cell)); root.appendChild(insertControl(i + 1)); });
  rendering = false;
  const focus = cellEditors.get(pendingFocus); pendingFocus = null;
  requestAnimationFrame(() => { root.scrollTop = top; focus?.focus(); });   // after the editors got their height: stay in place
}
function cellNode(cell) {
  const box = document.createElement('div'); box.className = `nbc ${cell.kind}`;
  const head = document.createElement('div'); head.className = 'nbc-head';
  const badge = document.createElement('span'); badge.className = 'nbc-badge'; badge.textContent = cell.kind === 'code' ? 'code' : 'md';
  const sp = document.createElement('span'); sp.style.flex = '1';
  const del = document.createElement('button'); del.className = 'nbc-btn'; del.textContent = '✕'; del.title = 'delete'; del.onclick = () => { doc.cells = doc.cells.filter((c) => c !== cell); renderCells(); };
  if (canRun(cell)) { const r = document.createElement('button'); r.className = 'nbc-btn'; r.textContent = '▸ Run'; r.onclick = () => runCellById(cell); head.append(r); }
  head.append(badge, sp, del); box.appendChild(head);

  if (cell.kind === 'code') {
    const edEl = document.createElement('div'); edEl.className = 'cell-ed'; box.appendChild(edEl);
    const ed = monaco.editor.create(edEl, { value: cell.source, ...CELL_OPTS(cell) });
    cellEditors.set(cell.id, ed);
    ed.onDidChangeModelContent(() => { cell.source = ed.getValue(); doc.cells.forEach((c) => delete c.outputs); });   // saved results are now out of date
    ed.onDidContentSizeChange(() => autoHeight(ed, edEl));
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runCellById(cell));
    requestAnimationFrame(() => autoHeight(ed, edEl));
    const out = document.createElement('div'); out.className = 'cell-out'; out.dataset.cellOut = cell.id; box.appendChild(out);
    const els = cellElements(cell); if (els.length) renderElements(out, els, cellSetState(cell));
  } else if (mdEditing.has(cell.id)) {
    // text cell open in an editor (freshly inserted, or after tapping ✎ Edit)
    const doneBtn = document.createElement('button'); doneBtn.className = 'nbc-btn'; doneBtn.textContent = '✓ Done';
    doneBtn.onclick = () => { mdEditing.delete(cell.id); renderCells(); };
    head.insertBefore(doneBtn, head.firstChild);
    const edEl = document.createElement('div'); edEl.className = 'cell-ed'; box.appendChild(edEl);
    const ed = monaco.editor.create(edEl, { value: cell.source, ...CELL_OPTS(cell) });
    cellEditors.set(cell.id, ed);
    requestAnimationFrame(() => { autoHeight(ed, edEl); ed.focus(); });
    ed.onDidChangeModelContent(() => { cell.source = ed.getValue(); });
    ed.onDidContentSizeChange(() => autoHeight(ed, edEl));
    ed.onDidBlurEditorWidget(() => { if (rendering) return; if (mdEditing.has(cell.id)) { mdEditing.delete(cell.id); renderCells(); } });
  } else {
    const view = document.createElement('div'); view.className = 'md-view';
    view.innerHTML = mdToHtml(cell.source) || '<span class="nbc-badge">empty text cell — tap ✎ Edit</span>';
    const enterEdit = () => { mdEditing.add(cell.id); renderCells(); };
    view.addEventListener('dblclick', enterEdit);
    const editBtn = document.createElement('button'); editBtn.className = 'nbc-btn'; editBtn.textContent = '✎ Edit'; editBtn.onclick = enterEdit;
    head.insertBefore(editBtn, head.firstChild);
    box.appendChild(view);
  }
  return box;
}
async function runCellById(cell) { if (!canRun(cell)) return; await startKernel(); ran = true; status('running cell…'); kernel.runCell(cell).then((els) => { lastByCell.set(doc.cells.indexOf(cell), els); updateCellOut(cell); status('ran cell'); }); }
// Per-cell output renders INLINE: drop nr.sidebar/nr.main region routing, which
// only makes sense for the whole-app view (a full-height sticky sidebar inside a
// single cell's output looks broken).
function cellElements(cell) { return outputs(cell).filter((e) => e.type !== 'region'); }
function updateCellOut(cell) { const out = document.querySelector(`[data-cell-out="${cell.id}"]`); if (!out) return; out.innerHTML = ''; const els = cellElements(cell); if (els.length) renderElements(out, els, cellSetState(cell)); }
function renderCellsOutputs() { doc.cells.forEach((cell) => { if (cell.kind === 'code') updateCellOut(cell); }); }

// ---------------------------------------------------------------- mode / layout
function setStage() {
  const stage = q('#stage');
  stage.className = !editing ? 'view' : editorMode;      // 'view' | 'classic' | 'notebook'
  document.body.classList.toggle('is-edit', editing);
  // reflect the Notebook|App toggle (gradient on the selected mode)
  q('#nav-edit').textContent = editorMode === 'classic' ? 'Editor' : 'Notebook';
  q('#nav-edit').classList.toggle('on', editing);
  q('#nav-app').classList.toggle('on', !editing);
  // header Run only makes sense in the classic editor; notebook cells each have ▸ Run
  q('#run-btn').hidden = !(editing && editorMode === 'classic');
}
async function syncEditors() {
  if (editing && editorMode === 'classic') await ensureBlob();
  if (editing && editorMode === 'notebook') { await ensureMonaco(); renderCells(); }
}
function updateURL() {
  const p = new URLSearchParams(location.search);
  if (editing) p.set('edit', '1'); else p.delete('edit');
  if (editorMode === 'classic') p.set('editor', 'classic'); else p.delete('editor');
  const qs = p.toString();
  history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
}
async function setEditing(on) {
  if (!on && editing) source = currentSource();     // keep edits when leaving
  editing = on; setStage(); updateURL();
  await syncEditors();
  render();
}

// ---------------------------------------------------------------- gist
async function fetchGist(ref) {
  if (/^https?:\/\//.test(ref)) { const r = await fetch(ref); if (!r.ok) throw new Error(`gist url HTTP ${r.status}`); return await r.text(); }
  const id = ref.split('/').pop();
  const r = await fetch(`https://api.github.com/gists/${id}`); if (!r.ok) throw new Error(`gist API HTTP ${r.status}`);
  const files = Object.values((await r.json()).files || {}); if (!files.length) throw new Error('gist has no files');
  const pick = files.find((f) => /\.nb\.md$/.test(f.filename)) || files.find((f) => /\.(md|ipynb|qmd|rmd|py)$/i.test(f.filename)) || files[0];
  const content = (pick.truncated && pick.raw_url) ? await (await fetch(pick.raw_url)).text() : pick.content;
  return toNbMd(content, pick.filename);   // convert foreign formats to .nb.md
}

// ---------------------------------------------------------------- WYSIWYG palette
const WIDGETS = [
  { kind: 'slider', bind: true, label: 'Slider', py: (n, l) => `${n} = nr.slider('${l}', 0, 10, 5)` },
  { kind: 'number_input', bind: true, label: 'Number', py: (n, l) => `${n} = nr.number_input('${l}', 1)` },
  { kind: 'checkbox', bind: true, label: 'Checkbox', py: (n, l) => `${n} = nr.checkbox('${l}', True)` },
  { kind: 'selectbox', bind: true, label: 'Select', py: (n, l) => `${n} = nr.selectbox('${l}', ['one', 'two', 'three'])` },
  { kind: 'radio', bind: true, label: 'Radio', py: (n, l) => `${n} = nr.radio('${l}', ['a', 'b', 'c'])` },
  { kind: 'text_input', bind: true, label: 'Text input', py: (n, l) => `${n} = nr.text_input('${l}', '')` },
  { kind: 'button', bind: false, label: 'Button', py: (n, l) => `if nr.button('${l}'):\n    print('${l} clicked')` },
  { kind: 'metric', bind: false, label: 'Metric', py: (n, l) => `nr.metric('${l}', 42)` },
  { kind: 'figure', bind: false, label: 'Figure', py: () => `import matplotlib.pyplot as plt\nplt.plot([i ** 2 for i in range(20)])` },
  { kind: 'text', bind: false, label: 'Text', py: (n, l) => `nr.text('${l}')` },
];
function uniq(kind) { counters[kind] = (counters[kind] || 0) + 1; return { name: `${kind}${counters[kind]}`, label: `${kind} ${counters[kind]}` }; }
// (widgets are inserted via the between-cell "+" — see insertControl/widgetMenu)

// ---------------------------------------------------------------- share flourish
const FX_COLORS = ['#3b82f6', '#6366f1', '#8b5cf6', '#a855f7'];
function fireworks(originEl) {
  const r = originEl.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const layer = document.createElement('div'); layer.className = 'fx-layer';
  const N = 30;
  for (let i = 0; i < N; i++) {
    const p = document.createElement('span'); p.className = 'fx';
    const ang = (Math.PI * 2 * i) / N + Math.random() * 0.4;
    const dist = 55 + Math.random() * 80;
    p.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
    p.style.setProperty('--dy', `${Math.sin(ang) * dist}px`);
    p.style.left = `${cx}px`; p.style.top = `${cy}px`;
    p.style.background = FX_COLORS[i % FX_COLORS.length];
    p.style.animationDelay = `${Math.random() * 60}ms`;
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 1200);
}
function showLinkToast(url) {
  let t = document.getElementById('link-toast');
  if (!t) { t = document.createElement('div'); t.id = 'link-toast'; document.body.appendChild(t); }
  const short = url.length > 62 ? `${url.slice(0, 36)}…${url.slice(-18)}` : url;
  t.innerHTML = `<span>🔗</span><span class="lt-txt"></span><span class="lt-tag">copied</span>`;
  t.querySelector('.lt-txt').textContent = short;
  t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
  clearTimeout(t._timer); t._timer = setTimeout(() => t.classList.remove('show'), 3400);
}

// ---------------------------------------------------------------- shell wiring
function shareLink() { return `${location.origin}${location.pathname}#code=${b64encode(currentSource())}`; }
// ---------------------------------------------------------------- shell wiring
// Load a notebook from a URL (relative to the app, or absolute) — the mechanism
// the gallery notebook uses to link to the other notebooks.
async function fetchDoc(url) { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.text(); }

function wire() {
  q('#run-btn').addEventListener('click', () => loadText(currentSource()));
  q('#nav-edit').addEventListener('click', () => setEditing(true));
  q('#nav-app').addEventListener('click', () => setEditing(false));
  q('#share-btn').addEventListener('click', async () => {
    const btn = q('#share-btn');          // capture before await (currentTarget nulls out)
    const url = shareLink();
    let copied = true;
    try { await navigator.clipboard.writeText(url); } catch { copied = false; }
    btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
    fireworks(btn); showLinkToast(url);
    status(copied ? `link copied (${url.length} chars)` : 'link ready');
    if (!copied) prompt('share link:', url);
  });

  // Figures follow the page's colors by themselves; only Monaco needs telling.
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (monacoReady && window.monaco) monaco.editor.setTheme(theme());
  });
}

// ---------------------------------------------------------------- boot
async function boot() {
  wire();
  const hash = new URLSearchParams(location.hash.slice(1));
  const params = new URLSearchParams(location.search);
  editorMode = (hash.get('editor') || params.get('editor')) === 'classic' ? 'classic' : 'notebook';
  const wantEdit = hash.has('edit') || params.has('edit');
  const code = hash.get('code') || params.get('code');
  const gist = hash.get('gist') || params.get('gist');
  const docUrl = hash.get('doc') || params.get('doc');   // load a notebook by URL
  const blank = params.has('new');
  let isGallery = false;
  try {
    if (code) source = b64decode(code);
    else if (gist) source = await fetchGist(gist);
    else if (docUrl && (/^https?:\/\//i.test(docUrl) || /\.(nb\.md|ipynb|qmd|rmd|md|py)(?:[?#]|$)/i.test(docUrl))) source = toNbMd(await fetchDoc(docUrl), docUrl);
    else if (blank) source = DEFAULT_DOC;
    else { source = await fetchDoc(`./examples/gallery.nb.md?v=${V}`); isGallery = true; }   // bare URL → the gallery notebook
  } catch (e) { source = DEFAULT_DOC; status(`bad source: ${e.message}`); }
  const shared = !!(code || gist || docUrl);

  doc = parseNbMd(source);
  // The gallery + shared docs open as the rendered App (links clickable); a blank
  // notebook opens in the editor. ?edit always forces the editor.
  editing = wantEdit || (!shared && !isGallery);
  setStage(); updateURL();
  if (doc.cells.some(canRun)) startKernel().catch(() => {});   // runAll shows the error
  if (!editing) render();
  await syncEditors();
  runAll();
}
await boot();
window.__numerical = { get source() { return currentSource(); }, setEditing, get kernel() { return kernel; } };
