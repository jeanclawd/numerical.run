/* numerical.run: the page.
 *
 * One Python notebook (.nb.md) in two views: App and Code. There is no edit mode.
 * Whoever types in Code changes their own copy; the document in the link stays as it is.
 *
 * Everything is in the URL:
 *   #z=<deflate, base64url> | #code=<base64> | ?gist=<id> | ?doc=<url>
 *                    the document; none of them: the gallery
 *   ?new             a blank notebook
 *   ?view=code       open on the code (?edit does the same)
 *   ?editor=classic  edit the whole file in one editor
 */

const V = document.body.dataset.v || String(Date.now());
const APP_VERSION = 'v0.7.0';   // numerical.run release — bump on each release
const CFG = window.NUMCFG || {};
const MONACO = CFG.monaco || './monaco';
const PYODIDE = (CFG.pyodide && !CFG.pyodide.startsWith('__')) ? CFG.pyodide : 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
const PYC = (CFG.pyc && !CFG.pyc.startsWith('__')) ? CFG.pyc : null;   // precompiled wheels + stdlib (scripts/build-pyc.mjs)
const q = (s) => document.querySelector(s);
const status = (t) => { for (const s of document.querySelectorAll('#status2, .nr-loading-text')) s.textContent = t; };
const bytesToB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64encode = (s) => bytesToB64(new TextEncoder().encode(s));
const b64decode = (s) => new TextDecoder().decode(b64ToBytes(s));
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const pack = async (s) => bytesToB64(await through(new TextEncoder().encode(s), new CompressionStream('deflate-raw'))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpack = async (s) => new TextDecoder().decode(await through(b64ToBytes(s.replace(/-/g, '+').replace(/_/g, '/')), new DecompressionStream('deflate-raw')));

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
const { codeEditor } = await import(`./editor.js?v=${V}`);
const { highlight, plain } = await import(`./highlight.js?v=${V}`);
const { parseNbMd, serializeNbMd, newCell, isPython, savedElements, toOutputs, WIDGETS: INPUTS } = await import('./nbmd.js');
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
let editing = false;                  // Code vs. App view  (URL: ?view=code)
let doc = { frontmatter: null, cells: [] };
let source = '';
let last = new Map();                 // cell id -> elements of its last run
let ran = false;                      // has Python run this document yet?
let original = null;                  // the text that was opened; null for a new notebook
let touched = false;                  // does the document differ from it?
let aside = null;                     // the changes that Undo took out, to bring them back
let catchingUp = false;               // the App runs code that was changed in Code
let isGallery = false;
let failed = null;                    // why Python did not start
let version = 0, cleanVersion = -1;   // equal when `last` is one run, top to bottom, of the code as it is
let blobEditor = null, monacoReady = false;
const cellEditors = new Map();        // cell id -> its code box, in Code
const mdEditing = new Set();          // markdown cell ids currently open in an editor
let pendingFocus = null;              // code cell id to focus after the next render
const counters = {};

// ---------------------------------------------------------------- run + render
function currentSource() { return editing && editorMode === 'notebook' ? serializeNbMd(doc) : (blobEditor ? blobEditor.getValue() : source); }
const hasSaved = () => doc.cells.some((c) => canRun(c) && c.outputs?.length);
const saved = (cell) => (cell.saved ??= savedElements(cell));
function touch() { touched = true; aside = null; showCopy(); }
function edited() {                     // saved results no longer match the code
  version++; touch();
  for (const c of doc.cells) if (canRun(c)) { delete c.outputs; delete c.saved; }
}

// Runs wait for each other. A widget's value is given to Python when its run starts,
// and several moves during one run of the app lead to a single new run.
let busy = Promise.resolve(), marks = [], queued = false;
const inTurn = (fn) => (busy = busy.then(fn, fn));
function applyMarks() { for (const m of marks) kernel.markWidget(...m); marks = []; }
function runDoc(onCell) {
  return inTurn(async () => {
    queued = false; applyMarks();
    const cells = [...doc.cells], v = version;
    cells.filter(canRun).forEach((c) => { c.running = true; showState(c); });
    const code = cells.map((c) => c.source);
    const byId = (byCell) => new Map([...byCell].map(([i, els]) => [cells[i].id, els]));
    const done = (i) => { cells[i].running = false; if (cells[i].source === code[i]) cells[i].stale = false; showState(cells[i]); };
    last = byId(await kernel.runAll(cells, (i, byCell) => { done(i); onCell?.(byId(byCell)); }));
    cleanVersion = v;
  });
}
async function runAll() {
  document.title = [/^#\s+(.+)$/m.exec(doc.cells.find((c) => !isCode(c))?.source)?.[1], 'numerical.run'].filter(Boolean).join(' · ');
  if (!doc.cells.some(canRun)) { ran = true; status('ready'); render(); return; }
  failed = null; render();                         // prose and saved results first, then Python
  try { await startKernel(); }
  catch (err) { failed = err.message; status('Python did not start'); render(); return; }
  const first = !ran;
  if (first) {                                     // start from the inputs the saved results were made with
    const inputs = doc.cells.filter(canRun).flatMap(saved).filter((e) => INPUTS.has(e.type) && e.type !== 'button');
    marks.unshift(...inputs.map((e) => [e.label, e.value]));
  }
  status('running…'); const t0 = performance.now();
  await runDoc((sofar) => { if (first) { last = sofar; render(); } });   // the first run shows each cell as it finishes
  ran = true;
  const e = q('#dev-time'); if (e) e.textContent = `${Math.round(performance.now() - t0)} ms`;
  status('ran'); render();
  await catchUp();
}
// The app always shows a run of the code as it is.
async function catchUp() {
  if (editing || !ran || catchingUp || cleanVersion === version || !doc.cells.some(canRun)) return;
  catchingUp = true; render();
  try { while (!editing && cleanVersion !== version) await runDoc(); }
  finally { catchingUp = false; render(); }
}
async function loadText(text) { source = text; doc = parseNbMd(text); last = new Map(); version++; await syncEditors(); await runAll(); }
function render() {
  (editing && editorMode === 'notebook') ? renderCellsOutputs() : renderApp();
  const pill = q('#pill'), waiting = !ran && hasSaved();
  pill.hidden = !waiting && !catchingUp; pill.classList.toggle('failed', !!failed);
  if (catchingUp) q('#pill-text').textContent = 'Running the changed code…';
  if (waiting) q('#pill-text').textContent = failed ? 'Saved results. Python did not start: reload to try again.' : 'Saved results. Python is starting…';
}

// What a code cell shows: its last run, or before the first one its saved results.
function outputs(cell) {
  if (!canRun(cell)) return [{ type: 'caption', text: `${cell.lang} cell, shown but not run: numerical.run runs Python` }];
  return last.get(cell.id) ?? (ran ? [] : saved(cell));
}
function renderApp() {
  const elements = [];
  if (doc.cells.some((c) => isCode(c) && c.lang === 'matlab')) elements.push({ type: 'text', html: mdToHtml(`> This notebook is written in MATLAB. numerical.run now runs Python; the MATLAB version is kept on [its own branch](${MATLAB_BRANCH}).`) });
  let waiting = !ran && !hasSaved() && doc.cells.some(canRun);
  for (const cell of doc.cells) {
    if (!isCode(cell)) { elements.push({ type: 'text', html: mdToHtml(cell.source) }); continue; }
    if (!canRun(cell)) elements.push({ type: 'code', text: cell.source, lang: cell.lang });
    if (waiting && canRun(cell) && !last.has(cell.id)) {
      elements.push(failed ? { type: 'error', text: `Python did not start: ${failed}\nCheck the connection, then reload the page.` } : { type: 'loading', text: q('#status2').textContent || 'loading Python…' });
      waiting = false;
    }
    elements.push(...outputs(cell));
  }
  try { renderElements(q('#pv-app'), elements, appSetState); }
  catch (err) {                                    // saved results this version cannot draw: do without them
    if (!hasSaved()) throw err;
    doc.cells.forEach((c) => { if (canRun(c)) { delete c.outputs; delete c.saved; } }); renderApp();
  }
}
// A widget moved. Before Python is there, its new value waits for the first run.
async function setWidget(label, value, opts, run) {
  marks.push([label, value, opts.once]);
  if (!ran) for (const c of doc.cells) for (const e of c.saved || []) if (e.label === label && INPUTS.has(e.type) && !opts.once) e.value = value;
  try { await startKernel(); } catch { return; }
  await run();
}
function appSetState(label, value, opts = {}) {
  setWidget(label, value, opts, async () => { if (queued) return; queued = true; await runDoc(); render(); });
}
// In Code, a run starts at the cell that changed and goes on to the end, in the same
// session: what is above keeps its values, and every result below follows.
const from = new Set(); let fromQueued = false;
function runFrom(cell) {
  from.add(cell.id);
  const wait = doc.cells.slice(doc.cells.indexOf(cell)).filter(canRun);
  wait.forEach((c) => { c.running = true; showState(c); });
  if (fromQueued) return busy;
  fromQueued = true;
  return inTurn(async () => {
    fromQueued = false; applyMarks(); version++;
    const at = doc.cells.findIndex((c) => from.has(c.id)); from.clear();
    if (at < 0) return;
    for (const c of doc.cells.slice(at).filter(canRun)) {
      c.running = true; showState(c);
      const code = c.source;
      last.set(c.id, await kernel.runCell(c));
      c.running = fromQueued; if (c.source === code) c.stale = false;
      updateCellOut(c); showState(c);
    }
  });
}
function cellSetState(cell) { return (label, value, opts = {}) => setWidget(label, value, opts, () => runFrom(cell)); }

// ---------------------------------------------------------------- Monaco (?editor=classic)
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

// ---------------------------------------------------------------- Code (cells)
// Insert a cell at any position. Empty code/text cells open focused; a prefilled
// (widget) cell does not steal focus.
function insertAt(index, kind, src = '') {
  const cell = newCell(kind, src);
  edited(); doc.cells.splice(index, 0, cell);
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
  const root = q('#cells'), top = root.scrollTop;
  cellEditors.clear(); root.innerHTML = '';
  if (original !== null) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Select any code or text to change it.'; root.appendChild(p); }
  root.appendChild(insertControl(0));
  doc.cells.forEach((cell, i) => { root.appendChild(cellNode(cell)); root.appendChild(insertControl(i + 1)); });
  root.scrollTop = top;                    // stay in place
  cellEditors.get(pendingFocus)?.focus(); pendingFocus = null;
}
const button = (label, title, fn) => { const b = document.createElement('button'); b.className = 'nbc-btn'; b.textContent = label; b.title = title; b.onclick = fn; return b; };
function cellNode(cell) {
  const box = document.createElement('div'); box.className = `nbc ${cell.kind}`; box.dataset.cell = cell.id;
  const bar = document.createElement('div'); bar.className = 'nbc-bar';
  const note = document.createElement('span'); note.className = 'nbc-note'; note.setAttribute('role', 'status');
  const del = button('✕', 'Delete this cell', () => { edited(); doc.cells = doc.cells.filter((c) => c !== cell); renderCells(); });
  del.setAttribute('aria-label', 'Delete this cell');
  bar.append(note, del);

  if (isCode(cell)) {
    const ed = codeEditor({
      value: cell.source, label: 'Code', color: canRun(cell) ? highlight : plain,
      onInput: (src) => { cell.source = src; cell.stale = true; edited(); showState(cell); },
      onRun: () => runCellById(cell),
    });
    cellEditors.set(cell.id, ed);
    if (canRun(cell)) bar.append(button('▸ Run', 'Run this cell and the ones below it (Ctrl/⌘+Enter)', () => runCellById(cell)));
    const out = document.createElement('div'); out.className = 'cell-out'; out.dataset.cellOut = cell.id;
    box.append(ed, bar, out);
    const els = cellElements(cell); if (els.length) renderElements(out, els, cellSetState(cell));
    showState(cell, box);
  } else if (mdEditing.has(cell.id)) {
    const close = () => { if (!mdEditing.delete(cell.id) || !box.isConnected) return; box.replaceWith(cellNode(cell)); };
    const ed = codeEditor({ value: cell.source, label: 'Text, in Markdown', color: plain, onInput: (src) => { cell.source = src; touch(); }, onRun: close });
    ed.addEventListener('focusout', () => setTimeout(() => { if (!box.contains(document.activeElement)) close(); }, 150));   // a click elsewhere lands first
    box.append(ed, bar);
    requestAnimationFrame(() => ed.focus());
  } else {
    const view = document.createElement('div'); view.className = 'md-view'; view.tabIndex = 0;
    view.setAttribute('role', 'group'); view.setAttribute('aria-label', 'Text. Press Enter to change it');
    view.innerHTML = mdToHtml(cell.source) || '<span class="tag">Empty text</span>';
    const open = () => { mdEditing.add(cell.id); box.replaceWith(cellNode(cell)); };
    view.addEventListener('click', (e) => { if (!e.target.closest('a') && getSelection().isCollapsed) open(); });
    view.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === view) { e.preventDefault(); open(); } });
    box.append(view);
  }
  return box;
}
// Next to the code: is its result from before the change, or on its way?
function showState(cell, box = document.querySelector(`[data-cell="${cell.id}"]`)) {
  if (!box) return;
  box.classList.toggle('stale', !!cell.stale); box.classList.toggle('running', !!cell.running);
  box.querySelector('.nbc-note').textContent = cell.running ? (kernel ? 'Running…' : 'Python is starting…') : cell.stale ? 'Changed: run it to update the result' : '';
}
// Under the header: whose document this is, once it was changed.
function showCopy() {
  q('#copy').hidden = original === null || editorMode === 'classic' || !(touched || aside !== null);
  q('#copy-text').innerHTML = touched ? '<b>Your copy.</b> The original is unchanged.' : 'This is the original again.';
  q('#copy-undo').textContent = touched ? 'Undo' : 'Bring back my changes';
  document.body.classList.toggle('touched', touched);
}
async function undo() {
  const next = touched ? original : aside;
  aside = touched ? serializeNbMd(doc) : null; touched = !touched;
  marks = []; mdEditing.clear(); ran = false;
  await inTurn(async () => kernel?.state.clear());
  showCopy(); await loadText(next);
}
async function runCellById(cell) {
  if (!canRun(cell)) return;
  cell.running = true; showState(cell);
  try { await startKernel(); } catch { cell.running = false; showState(cell); return; }
  status('running…'); await runFrom(cell); status('ran');
}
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
  q('#nav-seg').hidden = isGallery && !editing;
  q('#nav-edit').textContent = editorMode === 'classic' ? 'Editor' : 'Code';
  for (const [id, on] of [['#nav-edit', editing], ['#nav-app', !editing]]) { q(id).classList.toggle('on', on); q(id).setAttribute('aria-pressed', on); }
  q('#open-btn').hidden = !isGallery;
  showCopy();
  // header Run only makes sense in the classic editor; notebook cells each have ▸ Run
  q('#run-btn').hidden = !(editing && editorMode === 'classic');
}
async function syncEditors() {
  if (editing && editorMode === 'classic') await ensureBlob();
  if (editing && editorMode === 'notebook') renderCells();
}
function updateURL() {
  const p = new URLSearchParams(location.search);
  p.delete('edit'); if (editing) p.set('view', 'code'); else p.delete('view');
  if (editorMode === 'classic') p.set('editor', 'classic'); else p.delete('editor');
  const qs = p.toString();
  history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
}
async function setEditing(on) {
  if (!on && editing) source = currentSource();     // keep edits when leaving
  editing = on;
  setStage(); updateURL();
  await syncEditors();
  render(); await catchUp();
}

// A file from this device, opened as a reader would see it.
async function openFile(file) {
  const text = toNbMd(await file.text(), file.name);
  history.replaceState(null, '', location.pathname);
  original = text; aside = null;
  editing = isGallery = ran = touched = false; marks = []; kernel?.state.clear();
  setStage(); await loadText(text);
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
  (q('dialog[open]') || document.body).appendChild(layer);
  setTimeout(() => layer.remove(), 1200);
}

// ---------------------------------------------------------------- share
// What leaves, said before it leaves. The results in it come from one clean run of
// the code as it is, except when a reader passes on what they received.
function shared(results) {
  return serializeNbMd({ ...doc, cells: doc.cells.map((c) => {
    if (!canRun(c)) return c;
    const outputs = !results ? undefined : last.has(c.id) ? toOutputs(last.get(c.id)) : c.outputs;
    return { ...c, outputs };
  }) });
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const kb = (n) => (n < 1000 ? `${n} characters` : `${Math.round(n / 1000)} kB`);
let shareState = null;
async function openShare() {
  if (editing && editorMode === 'classic' && blobEditor.getValue() !== source) await loadText(blobEditor.getValue());
  const dlg = q('#share');
  q('#share-results').checked = doc.cells.some(canRun);
  q('#share-results').disabled = !doc.cells.some(canRun);
  if (!dlg.open) dlg.showModal();
  await prepareShare();
}
async function prepareShare() {
  const results = q('#share-results').checked, me = (shareState = {});
  const say = (text, warn = '') => { q('#share-what').textContent = text; q('#share-warn').textContent = warn; q('#share-warn').hidden = !warn; };
  const buttons = [q('#share-copy'), q('#share-save')];
  buttons.forEach((b) => { b.disabled = true; }); q('#share-copy').textContent = 'Copy link';
  if (results && cleanVersion !== version && !(!ran && hasSaved())) {
    say('Running it once from the top, so the results match the code…');
    try { await startKernel(); await runDoc(); ran = true; render(); }
    catch (err) { if (shareState === me) { q('#share-results').checked = false; await prepareShare(); say(q('#share-what').textContent, `Python did not start, so there are no results to add: ${err.message}`); } return; }
    if (shareState !== me) return;
  }
  const text = shared(results);
  const packed = self.CompressionStream ? `#z=${await pack(text)}` : `#code=${b64encode(text)}`;
  if (shareState !== me) return;
  me.text = text; me.url = `${location.origin}${location.pathname}${packed}`;
  const els = results ? doc.cells.filter(canRun).flatMap(outputs) : [];
  const n = (...types) => els.filter((e) => types.includes(e.type)).length;
  const parts = [[n('figure', 'image'), 'figure'], [n('dataframe'), 'table'], [n('metric'), 'number']].filter(([k]) => k).map(([k, w]) => plural(k, w));
  const errors = n('error');
  say(`In it: the text, the code${results ? `, and the results${parts.length ? ` (${parts.join(', ')})` : ''}` : ''}. The link is ${kb(me.url.length)} long.`,
    [errors && `${plural(errors, 'cell')} ended with an error, and the reader will see it.`,
      me.url.length > 8000 && 'Some chat and mail apps cut a link this long. If it does not open, send the file.'].filter(Boolean).join(' '));
  buttons.forEach((b) => { b.disabled = false; });
}
async function copyLink() {
  const btn = q('#share-copy');
  try { await navigator.clipboard.writeText(shareState.url); btn.textContent = 'Copied'; fireworks(btn); }
  catch { prompt('share link:', shareState.url); }
}
function saveFile() {
  const name = (document.title.replace(/ · numerical\.run$/, '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'notebook').slice(0, 60);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([shareState.text], { type: 'text/markdown' })); a.download = `${name}.nb.md`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------------------------------------------------------------- shell wiring
// Load a notebook from a URL (relative to the app, or absolute) — the mechanism
// the gallery notebook uses to link to the other notebooks.
async function fetchDoc(url) { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.text(); }

function wire() {
  q('#run-btn').addEventListener('click', () => loadText(currentSource()));
  q('#nav-edit').addEventListener('click', () => setEditing(true));
  q('#nav-app').addEventListener('click', () => setEditing(false));
  q('#copy-undo').addEventListener('click', undo);
  q('#open-btn').addEventListener('click', () => q('#open-file').click());
  q('#open-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f).catch((err) => alert(`Could not open ${f.name}: ${err.message}`)); });
  q('#share-btn').addEventListener('click', openShare);
  q('#share-results').addEventListener('change', prepareShare);
  q('#share-copy').addEventListener('click', copyLink);
  q('#share-save').addEventListener('click', saveFile);
  q('#share').addEventListener('click', (e) => { if (e.target === q('#share')) q('#share').close(); });   // a click outside
  addEventListener('hashchange', () => location.reload());   // another shared link pasted in this tab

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
  const wantEdit = hash.has('edit') || params.has('edit') || params.get('view') === 'code';
  const packed = hash.get('z');
  const code = hash.get('code') || params.get('code');
  const gist = hash.get('gist') || params.get('gist');
  const docUrl = hash.get('doc') || params.get('doc');   // load a notebook by URL
  const blank = params.has('new');
  try {
    if (packed) source = await unpack(packed);
    else if (code) source = b64decode(code);
    else if (gist) source = await fetchGist(gist);
    else if (docUrl && (/^https?:\/\//i.test(docUrl) || /\.(nb\.md|ipynb|qmd|rmd|md|py)(?:[?#]|$)/i.test(docUrl))) source = toNbMd(await fetchDoc(docUrl), docUrl);
    else if (blank) source = DEFAULT_DOC;
    else { source = await fetchDoc(`./examples/gallery.nb.md?v=${V}`); isGallery = true; }   // bare URL → the gallery notebook
  } catch (e) {
    source = `# This notebook could not be opened\n\n${packed || code ? 'The link is damaged or was cut short. Ask for it again, or for the file.' : `The file could not be loaded (${e.message}). Check the address and the connection.`}\n`;
  }

  doc = parseNbMd(source);
  original = blank ? null : source;
  // A document opens on its app; a blank notebook opens on its code.
  editing = wantEdit || blank;
  setStage(); updateURL();
  if (doc.cells.some(canRun)) startKernel().catch(() => {});   // runAll shows the error
  if (!editing) render();
  await syncEditors();
  runAll();
}
await boot();
window.__numerical = { get source() { return currentSource(); }, setEditing, shared, get kernel() { return kernel; } };
