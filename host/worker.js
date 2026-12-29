/* numerical.run Python kernel — Pyodide in a (module) Web Worker.
 *
 * Messages in (from kernel.js):
 *   {type:'init', id, indexURL, nr, pycURL?, code?}    load Pyodide (bytecode builds from pycURL), install nr;
 *                                                      start downloading the packages `code` imports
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
let bytecode = false;   // running on the precompiled wheels + stdlib

const post = (m) => self.postMessage(m);

const SETUP = `
import os, sys, io, json, math
os.environ.setdefault("MPLBACKEND", "Agg")
# Figures have no background of their own, so they sit on a light or a dark page.
os.environ["MPLCONFIGDIR"] = "/home/pyodide/.mpl"
os.makedirs("/home/pyodide/.mpl", exist_ok=True)
with open("/home/pyodide/.mpl/matplotlibrc", "w") as f:
    f.write("figure.facecolor: none\\naxes.facecolor: none\\nsavefig.facecolor: none\\nlegend.frameon: False\\n")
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
    if hasattr(value, "to_frame") and hasattr(value, "index"):   # a pandas Series
        value = value.to_frame()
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
  ns.set('nr', pyodide.pyimport('nr'));      // nr.* is always there, no import needed
}

// Bytecode builds (scripts/build-pyc.mjs): Pyodide's own wheels and stdlib are
// .py-only, so every import compiles from source. When the site ships a pyc/
// directory built for this Pyodide version, point the lock file's wheels and the
// stdlib at it; anything it doesn't cover still comes from the CDN.
async function bytecodeOptions(indexURL, pycURL, code) {
  if (!pycURL) return {};
  try {
    const [ov, lock] = await Promise.all([
      fetch(`${pycURL}overrides.json`).then((r) => (r.ok ? r.json() : null)),
      fetch(`${indexURL}pyodide-lock.json`).then((r) => r.json()),
    ]);
    if (!ov || !indexURL.includes(`/v${ov.pyodide}/`)) return {};      // built for another Pyodide: skip
    for (const p of Object.values(lock.packages)) {
      const o = ov.packages[p.name];
      if (o) { p.file_name = `${pycURL}${o.file_name}`; p.sha256 = o.sha256; }
    }
    prefetch(lock, indexURL, code);
    return { lockFileContents: lock, packageBaseUrl: indexURL, stdLibURL: `${pycURL}python_stdlib.zip` };
  } catch { return {}; }
}

// Start downloading the wheels the document imports (and their dependencies)
// while the interpreter boots; loadPackagesFromImports later finds them in the
// HTTP cache. Import names come from a plain scan of the source; a miss is
// harmless (the normal load still fetches it).
function prefetch(lock, indexURL, code) {
  if (!code) return;
  const names = new Set([...code.matchAll(/^\s*(?:from|import)\s+([A-Za-z_]\w*)/gm)].map((m) => m[1]));
  const byImport = new Map();
  for (const [key, p] of Object.entries(lock.packages)) for (const i of p.imports || []) byImport.set(i, key);
  const todo = [...names].map((n) => byImport.get(n)).filter(Boolean), seen = new Set();
  while (todo.length) {
    const key = todo.pop();
    if (seen.has(key) || !lock.packages[key]) continue;
    seen.add(key);
    todo.push(...(lock.packages[key].depends || []).map((d) => d.toLowerCase().replace(/[-_.]+/g, '-')));
  }
  for (const key of seen) {
    const p = lock.packages[key];
    fetch(new URL(p.file_name, indexURL), { integrity: `sha256-${b64(p.sha256)}` }).catch(() => {});
  }
}
const b64 = (hex) => btoa(String.fromCharCode(...hex.match(/../g).map((h) => parseInt(h, 16))));

async function init({ indexURL, nr, pycURL, code }) {
  const t0 = performance.now();
  const [{ loadPyodide }, extra] = await Promise.all([
    import(`${indexURL}pyodide.mjs`),            // module worker: Pyodide 314 ships ESM
    bytecodeOptions(indexURL, pycURL, code),
  ]);
  pyodide = await loadPyodide({ indexURL, ...extra });
  bytecode = !!extra.stdLibURL;
  const tLoad = performance.now() - t0;
  pyodide.FS.mkdirTree('/home/pyodide/nrlib');
  pyodide.FS.writeFile('/home/pyodide/nrlib/nr.py', nr);
  pyodide.runPython("import sys; sys.path.insert(0, '/home/pyodide/nrlib')");
  pyodide.runPython(SETUP);
  newNamespace();
  return { ms: Math.round(performance.now() - t0), loadMs: Math.round(tLoad), version: pyodide.version, bytecode };
}

// Notebook lines that are not Python. `%pip install x` (or `!pip …`) installs from
// PyPI; settings such as `%matplotlib inline` have nothing to do here. Each becomes
// a comment, so line numbers in tracebacks stay right.
function magics(code) {
  const pip = [];
  const source = code.replace(/^[%!]pip install (.+)$/gm, (line, args) => {
    pip.push(...args.replace(/\s#.*$/, '').split(/\s+/).filter((a) => a && !a.startsWith('-')).map((a) => a.replace(/^["']|["']$/g, '')));
    return `# ${line}`;
  }).replace(/^%(matplotlib|config|load_ext|autoreload)\b.*$/gm, '# $&');
  return { source, pip };
}

async function exec({ code: raw, state, fresh, preload }) {
  const t0 = performance.now();
  const { source: code, pip } = magics(raw);
  if (fresh) newNamespace();
  // App runs pass every cell's source on the first cell, so all packages download
  // in one parallel batch instead of one batch per cell.
  await pyodide.loadPackagesFromImports(preload ? magics(preload).source : code, {
    messageCallback: (m) => { if (/^Load/.test(m)) post({ type: 'status', text: m }); },
    errorCallback: () => {},
  });
  if (pip.length) {
    post({ type: 'status', text: `Installing ${pip.join(', ')}` });
    await pyodide.loadPackage('micropip', { messageCallback: () => {} });
    await pyodide.pyimport('micropip').install(pyodide.toPy(pip));
  }
  pyodide.globals.get('_nr_begin')(JSON.stringify(state || {}));
  await pyodide.globals.get('_nr_exec')(code, ns);
  const elements = JSON.parse(pyodide.globals.get('_nr_end')());
  return { elements, ms: Math.round(performance.now() - t0) };
}

// Debug aid: what the worker downloaded (name, bytes over the wire, ms).
const perf = () => ({ resources: performance.getEntriesByType('resource').map((e) => ({ name: e.name, transferSize: e.transferSize, ms: Math.round(e.duration) })) });

self.onmessage = async ({ data }) => {
  try {
    const out = data.type === 'init' ? await init(data) : data.type === 'perf' ? perf() : await exec(data);
    post({ type: 'reply', id: data.id, ok: true, ...out });
  } catch (err) {
    post({ type: 'reply', id: data.id, ok: false, error: String(err?.message ?? err) });
  }
};
