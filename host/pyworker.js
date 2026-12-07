/* numerical.run Python kernel — Pyodide in a (module) Web Worker.
 *
 * Messages in (from pykernel.js):
 *   {type:'init', id, indexURL, nr}                    load Pyodide, install the nr module
 *   {type:'exec', id, code, state, fresh, preload?}    run one cell; fresh=true starts a new namespace;
 *                                                      preload = source whose imports to load first
 * Messages out:
 *   {type:'status', text}                              package downloads etc.
 *   {type:'reply', id, ok, elements, error, ms}        one per request
 *
 * One namespace (a Python dict) backs every cell, so cells are stateful. App
 * mode's whole-document rerun asks for a fresh namespace on its first cell;
 * imported modules stay loaded in sys.modules, so a rerun pays no import cost.
 */

let pyodide = null;
let ns = null;          // the user namespace (PyProxy of a dict)

const post = (m) => self.postMessage(m);

const SETUP = `
import os, sys, io, json, math
os.environ.setdefault("MPLBACKEND", "Agg")
import nr

class _NrOut(io.TextIOBase):
    """stdout/stderr -> 'raw' elements, kept in order with the widgets."""
    def writable(self): return True
    def write(self, s):
        if not s: return 0
        els = nr._elements
        if els and els[-1].get("type") == "raw":
            els[-1]["text"] += s
        else:
            nr._emit(type="raw", text=s)
        return len(s)

sys.stdout = _NrOut()
sys.stderr = _NrOut()

def _nr_jsonable(o):
    if hasattr(o, "item"):               # numpy scalars
        try: return o.item()
        except Exception: pass
    if hasattr(o, "tolist"): return o.tolist()
    return str(o)

def _nr_begin(state_json):
    nr._reset_run(json.loads(state_json))

def _nr_display(value):
    """Show the cell's last expression, like Jupyter does."""
    if value is None: return
    mod = type(value).__module__ or ""
    if isinstance(value, list) and value:
        mod = type(value[0]).__module__ or ""
    if mod.startswith("matplotlib"):      # a Figure, Axes or list of lines: _nr_end places the figure
        return
    if hasattr(value, "columns") and hasattr(value, "head"):
        nr.dataframe(value); return
    nr._emit(type="raw", text=repr(value))

async def _nr_exec(src, ns):
    """Run one cell; show its last expression; turn an exception into an error
    element whose traceback keeps only the cell's own frames, with their lines."""
    from pyodide.code import eval_code_async
    import traceback
    try:
        _nr_display(await eval_code_async(src, ns, filename="<cell>"))
    except BaseException as e:
        lines = src.splitlines()
        out = ["Traceback (most recent call last):"]
        for f in traceback.extract_tb(e.__traceback__):
            if f.filename == "<cell>":
                out.append(f'  line {f.lineno}, in {f.name}')
                if 0 < f.lineno <= len(lines):
                    out.append("    " + lines[f.lineno - 1].strip())
        out.append("".join(traceback.format_exception_only(e)).rstrip())
        nr._emit(type="error", text="\\n".join(out))

def _nr_end():
    if "matplotlib.pyplot" in sys.modules:   # figures left open at the end of a cell
        import matplotlib.pyplot as plt
        for n in plt.get_fignums():
            nr.pyplot(plt.figure(n))
    for e in nr._elements:
        if e.get("type") == "raw": e["text"] = e["text"].rstrip("\\n")
    out = [e for e in nr._elements if not (e.get("type") == "raw" and not e["text"])]
    return json.dumps(out, default=_nr_jsonable)
`;

function newNamespace() {
  if (ns) ns.destroy();
  ns = pyodide.globals.get('dict')();
  ns.set('__name__', '__main__');
  ns.set('nr', pyodide.pyimport('nr'));      // nr.* is always there, like nr_* in MATLAB
}

async function init({ indexURL, nr }) {
  const t0 = performance.now();
  const { loadPyodide } = await import(`${indexURL}pyodide.mjs`);   // module worker: Pyodide 314 ships ESM
  pyodide = await loadPyodide({ indexURL });
  const tLoad = performance.now() - t0;
  pyodide.FS.mkdirTree('/home/pyodide/nrlib');
  pyodide.FS.writeFile('/home/pyodide/nrlib/nr.py', nr);
  pyodide.runPython("import sys; sys.path.insert(0, '/home/pyodide/nrlib')");
  pyodide.runPython(SETUP);
  newNamespace();
  return { ms: Math.round(performance.now() - t0), loadMs: Math.round(tLoad), version: pyodide.version };
}

async function exec({ code, state, fresh, preload }) {
  const t0 = performance.now();
  if (fresh) newNamespace();
  // App runs pass every cell's source on the first cell, so all packages download
  // in one parallel batch instead of one batch per cell.
  await pyodide.loadPackagesFromImports(preload || code, {
    messageCallback: (m) => { if (/^Load/.test(m)) post({ type: 'status', text: m }); },
    errorCallback: () => {},
  });
  pyodide.globals.get('_nr_begin')(JSON.stringify(state || {}));
  await pyodide.globals.get('_nr_exec')(code, ns);
  const elements = JSON.parse(pyodide.globals.get('_nr_end')());
  return { elements, ms: Math.round(performance.now() - t0) };
}

self.onmessage = async ({ data }) => {
  try {
    const out = data.type === 'init' ? await init(data) : await exec(data);
    post({ type: 'reply', id: data.id, ok: true, ...out });
  } catch (err) {
    post({ type: 'reply', id: data.id, ok: false, error: String(err?.message ?? err) });
  }
};
