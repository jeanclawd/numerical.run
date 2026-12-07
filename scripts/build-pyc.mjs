// Precompile the Python kernel's packages and stdlib to bytecode.
//
// Pyodide's wheels and python_stdlib.zip ship .py source only, and the browser
// can't keep bytecode between visits, so every import compiled numpy, pandas,
// matplotlib and the stdlib from scratch: ~5 s before Python was even ready and
// ~12 s more to import the scientific stack (docs/M0-pyodide-spike.md). This
// script rebuilds those archives "sourceless": every .py becomes an unchecked-hash
// .pyc in its place (tracebacks keep file names and line numbers, not the source
// text). The result is ~30% larger but imports 3-4x faster.
//
//   node scripts/build-pyc.mjs <outdir>
//
// Writes <outdir>/python_stdlib.zip, <outdir>/<wheel>.whl for every package in the
// closure of PACKAGES, and <outdir>/overrides.json {pyodide, packages: {name:
// {file_name, sha256}}} which pyworker.js merges into Pyodide's lock file.
import { loadPyodide, version } from 'pyodide';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const PACKAGES = ['numpy', 'pandas', 'matplotlib', 'scipy', 'scikit-learn'];
const out = path.resolve(process.argv[2] || 'pyc');
const here = path.dirname(new URL(import.meta.url).pathname);
const pkgDir = path.dirname(createRequire(import.meta.url).resolve('pyodide/pyodide.mjs'));
const cache = path.join(here, '.wheel-cache');
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(cache, { recursive: true });

const py = await loadPyodide({ packageCacheDir: cache });
const t0 = Date.now();
await py.loadPackage(PACKAGES, { messageCallback: () => {} });   // fills the cache with the original wheels
const lock = JSON.parse(fs.readFileSync(path.join(pkgDir, 'pyodide-lock.json'), 'utf8'));
py.FS.writeFile('/tmp/stdlib.zip', fs.readFileSync(path.join(pkgDir, 'python_stdlib.zip')));
py.mountNodeFS('/cache', cache);
py.mountNodeFS('/out', out);

py.runPython(`
import zipfile, io, importlib.util, sys
from importlib._bootstrap_external import _code_to_hash_pyc

def sourceless(src_zip, dst, prefix, skip=lambda name: False):
    """Copy a zip, replacing each .py by an unchecked-hash .pyc; returns the count."""
    buf, n = io.BytesIO(), 0
    with zipfile.ZipFile(src_zip) as zin, zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zout:
        for info in zin.infolist():
            data, name = zin.read(info), info.filename
            if name.endswith(".dist-info/RECORD"):
                lines = [(l.split(",")[0][:-3] + ".pyc,," if l.split(",")[0].endswith(".py") and not skip(l.split(",")[0]) else l)
                         for l in data.decode().splitlines()]
                zout.writestr(info, "\\n".join(lines) + "\\n"); continue
            if name.endswith(".py") and not skip(name):
                try:
                    code = compile(data, prefix + name, "exec", dont_inherit=True)
                except SyntaxError:
                    zout.writestr(info, data); continue
                zout.writestr(name[:-3] + ".pyc", bytes(_code_to_hash_pyc(code, importlib.util.source_hash(data), checked=False)))
                n += 1
            else:
                zout.writestr(info, data)
    open(dst, "wb").write(buf.getvalue())
    return n

STDLIB_PREFIX = "/lib/python%d%d.zip/" % sys.version_info[:2]
SITE_PREFIX = "/lib/python%d.%d/site-packages/" % sys.version_info[:2]
in_metadata = lambda name: ".dist-info/" in name or ".data/" in name
`);

const sourceless = py.globals.get('sourceless');
const report = [];
report.push(['python_stdlib.zip', sourceless('/tmp/stdlib.zip', '/out/python_stdlib.zip', py.globals.get('STDLIB_PREFIX')),
  fs.statSync(path.join(pkgDir, 'python_stdlib.zip')).size, fs.statSync(path.join(out, 'python_stdlib.zip')).size]);

const overrides = {};
for (const name of Object.keys(py.loadedPackages)) {
  const entry = Object.values(lock.packages).find((p) => p.name === name);
  if (!entry || entry.package_type !== 'package' || !entry.file_name.endsWith('.whl')) continue;
  const n = sourceless(`/cache/${entry.file_name}`, `/out/${entry.file_name}`, py.globals.get('SITE_PREFIX'), py.globals.get('in_metadata'));
  const bytes = fs.readFileSync(path.join(out, entry.file_name));
  overrides[name] = { file_name: entry.file_name, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  report.push([name, n, fs.statSync(path.join(cache, entry.file_name)).size, bytes.length]);
}
fs.writeFileSync(path.join(out, 'overrides.json'), JSON.stringify({ pyodide: version, packages: overrides }, null, 1) + '\n');

let a = 0, b = 0;
for (const [name, n, before, after] of report) {
  a += before; b += after;
  console.log(`${name.padEnd(20)} ${String(n).padStart(5)} .pyc  ${(before / 1e6).toFixed(2).padStart(6)} -> ${(after / 1e6).toFixed(2).padStart(6)} MB`);
}
console.log(`pyodide ${version}: ${report.length} archives, ${(a / 1e6).toFixed(1)} -> ${(b / 1e6).toFixed(1)} MB, ${((Date.now() - t0) / 1000).toFixed(0)} s -> ${out}`);
