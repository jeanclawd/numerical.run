/* The Python kernel: Pyodide in a Web Worker (worker.js), seen from the page.
 *
 *   runCell(cell)   run one cell in the current session (Notebook)
 *   runAll(cells)   start a fresh session and run every cell, top to bottom (App);
 *                   imported modules stay loaded, so a rerun only costs the cells;
 *                   an optional second argument is called after each cell
 *   reset()         start a fresh session
 *   markWidget(label, value, once)   record a widget's value for the next run
 *
 * Both run calls answer with elements: plain objects such as {type: 'metric', …}
 * that render.js draws. The page knows nothing else about Python, so any kernel
 * with these four calls can drive it.
 */

import { isPython } from './nbmd.js';

export async function createKernel({ status = () => {}, pyodideUrl, pycUrl = null, code = '', nrUrl, workerUrl, appVersion = null }) {
  const app = appVersion ? `numerical.run ${appVersion} · ` : '';
  const indexURL = pyodideUrl.replace(/\/?$/, '/');
  const pyVer = (indexURL.match(/\/v([\d.]+)\//) || [, ''])[1];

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

  // ------------------------------------------------------ single-flight lock
  let chain = Promise.resolve();
  const serialize = (fn) => (chain = chain.then(fn, fn));

  const canRun = (cell) => cell.kind === 'code' && isPython(cell.lang);

  async function _execCell(cell, fresh = false, preload = undefined) {
    if (!canRun(cell)) return [];
    try {
      const r = await call({ type: 'exec', code: cell.source, state: stateObj(), fresh, preload });
      return applyStateSets(r.elements);
    } catch (err) {
      return [{ type: 'error', text: String(err?.message ?? err) }];
    }
  }

  function clearOneShot() { for (const l of oneShot) state.delete(l); oneShot.clear(); }

  // ------------------------------------------------------ public API
  function runCell(cell) {
    return serialize(async () => { const els = await _execCell(cell); clearOneShot(); return els; });
  }

  function reset() { return serialize(() => call({ type: 'exec', code: '', state: {}, fresh: true })); }

  function runAll(cells, onCell = () => {}) {
    return serialize(async () => {
      const byCell = new Map();
      let fresh = true;
      const preload = cells.filter(canRun).map((c) => c.source).join('\n');
      for (let i = 0; i < cells.length; i++) {
        if (!canRun(cells[i])) continue;
        byCell.set(i, await _execCell(cells[i], fresh, fresh ? preload : undefined));
        fresh = false;
        onCell(i, byCell);
      }
      clearOneShot();
      return byCell;
    });
  }

  const markWidget = (label, value, once = false) => { state.set(label, value); if (once) oneShot.add(label); };

  const perf = () => call({ type: 'perf' });   // debug: the worker's downloads

  return { readyMs, perf, state, markWidget, runCell, runAll, reset };
}
