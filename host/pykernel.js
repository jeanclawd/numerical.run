/* numerical.run Python kernel — the same interface as kernel.js (RunMat), backed
 * by Pyodide in a Web Worker (pyworker.js).
 *
 *   Notebook mode : runCell(cell) runs one cell against the persistent namespace.
 *   App mode      : runAll(cells) starts a fresh namespace and runs every cell
 *                   top-to-bottom. Imported modules stay loaded, so a rerun only
 *                   costs the cells' own compute.
 *
 * Widgets come from the nr module (nr.py); they return element dicts in the same
 * shapes lib.m prints as %%NR%% markers, so render.js draws both kernels alike.
 * Widget state lives here (label -> value) and is handed to Python on each run.
 */

export const PY_LANGS = new Set(['python', 'py', 'python3', 'pyodide']);
export const isPython = (lang) => PY_LANGS.has(String(lang || '').toLowerCase());

export async function createPyKernel({ statusEl = null, pyodideUrl, pycUrl = null, code = '', nrUrl, workerUrl, renderUrl, appVersion = null }) {
  const status = (t) => { if (statusEl) statusEl.textContent = t; };
  const app = appVersion ? `numerical.run ${appVersion} · ` : '';
  const indexURL = pyodideUrl.replace(/\/?$/, '/');
  const pyVer = (indexURL.match(/\/v([\d.]+)\//) || [, ''])[1];

  const { renderElements } = await import(/* @vite-ignore */ renderUrl);
  const worker = new Worker(workerUrl, { type: 'module' });
  let nextId = 0;
  const pending = new Map();
  worker.onmessage = ({ data }) => {
    if (data.type === 'status') { status(`${app}${data.text}`); return; }
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    data.ok ? p.resolve(data) : p.reject(new Error(data.error));
  };
  const call = (msg) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...msg, id });
  });

  status(`${app}loading Python (Pyodide ${pyVer})…`);
  const nr = await (await fetch(nrUrl)).text();
  const t0 = performance.now();
  let info;
  const pycURL = pycUrl ? new URL(pycUrl, location.href).href.replace(/\/?$/, '/') : null;
  try { info = await call({ type: 'init', indexURL, nr, pycURL, code }); }
  catch (err) { status(`${app}Python failed to load: ${err.message}`); throw err; }
  const readyMs = Math.round(performance.now() - t0);
  status(`${app}Python ${info.version} ready in ${(readyMs / 1000).toFixed(1)} s${info.bytecode ? ' (bytecode)' : ''}`);

  // ---------------------------------------------------------------- state
  const state = new Map();      // widget label -> value
  const oneShot = new Set();    // button labels cleared after their run
  const stateObj = () => Object.fromEntries(state);

  function applyStateSets(elements) {
    const rest = [];
    for (const e of elements) {
      if (e.type === 'set_state') state.set(e.key, e.value);
      else rest.push(e);
    }
    return rest;
  }

  const pageTheme = () => (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';

  // ------------------------------------------------------ single-flight lock
  let chain = Promise.resolve();
  const serialize = (fn) => (chain = chain.then(fn, fn));

  async function _execCell(cell, fresh = false, preload = undefined) {
    if (cell.kind !== 'code') return [];
    if (!isPython(cell.lang)) return [{ type: 'error', text: `${cell.lang} cell not run: this document runs on the Python kernel` }];
    try {
      const r = await call({ type: 'exec', code: cell.source, state: stateObj(), fresh, preload });
      return applyStateSets(r.elements);
    } catch (err) {
      return [{ type: 'error', text: String(err?.message ?? err) }];
    }
  }

  function clearOneShot() { for (const l of oneShot) state.delete(l); oneShot.clear(); }

  // ------------------------------------------------------ public API (= kernel.js)
  function runCell(cell) {
    return serialize(async () => { const els = await _execCell(cell); clearOneShot(); return els; });
  }

  function reset() { return serialize(() => call({ type: 'exec', code: '', state: {}, fresh: true })); }

  function runAll(cells) {
    return serialize(async () => {
      const byCell = new Map();
      let fresh = true;
      const preload = cells.filter((c) => c.kind === 'code' && isPython(c.lang)).map((c) => c.source).join('\n');
      for (let i = 0; i < cells.length; i++) {
        if (cells[i].kind !== 'code') continue;
        byCell.set(i, await _execCell(cells[i], fresh, fresh ? preload : undefined));
        fresh = false;
      }
      clearOneShot();
      return byCell;
    });
  }

  const markWidget = (label, value, once = false) => { state.set(label, value); if (once) oneShot.add(label); };

  // matplotlib figures arrive as finished SVG; a theme change shows on the next run.
  function reRenderFigures() {}

  const perf = () => call({ type: 'perf' });   // debug: the worker's downloads

  return { lang: 'python', readyMs, perf, state, markWidget, runCell, runAll, reset, renderElements, reRenderFigures, pageTheme };
}
