# M1 — import time: bytecode builds of the Python packages and stdlib

Branch `pyodide-spike`, 2026-12-07.

## Cause

Pyodide 314.0.8 ships its wheels **and** `python_stdlib.zip` as `.py` source only,
and the browser can't keep bytecode between visits (`sys.dont_write_bytecode` is
on, the filesystem is in memory). So every import compiles the module from
source: the stdlib modules Python needs at startup, then numpy, matplotlib,
pandas. `-X importtime` in Node showed modules like `pyparsing.core` (0.23 s),
`matplotlib.patches` (0.19 s), `zipfile`, `tarfile`, `argparse` (0.1–0.15 s each)
spending almost all their time compiling.

## Fix

`scripts/build-pyc.mjs` (run by `netlify-build.sh` and `deploy.sh`) runs Pyodide in
Node and rebuilds, for the closure of numpy, pandas, matplotlib, scipy and
scikit-learn plus the stdlib, "sourceless" archives: every `.py` becomes an
unchecked-hash `.pyc` in its place. They are published under `/pyc/` with an
`overrides.json`; `pyworker.js` merges it into Pyodide's lock file (wheel URLs and
sha256) and points `stdLibURL` at the bytecode stdlib. Anything not covered still
comes from jsDelivr, and a site without `/pyc/` (or built for another Pyodide
version) falls back to the stock files.

Tracebacks keep file names and line numbers but not the source text of library
code. The archives are 26% larger (38.7 → 48.9 MB for all 18; the wave explorer
needs 22.5 instead of 17.4 MB plus a 4.5 instead of 2.5 MB stdlib).

The worker also starts downloading the wheels a document imports (found by
scanning its source against the lock file's `imports`) while the interpreter
boots; checked: the later install reads them from the HTTP cache (0 bytes
transferred).

## Results (headless Chrome, cold cache; phone = 4x CPU throttle, 20 Mbit/s)

| | M0 | M1 |
| --- | --- | --- |
| Python ready (desktop, Node) | 4.5–5.2 s | 1.3–1.8 s |
| Hello app, desktop | 6.1 s | **2.5 s** |
| Hello app, phone | 9.8 s | **5.9 s** |
| Wave explorer (numpy + matplotlib + pandas), desktop | 20–24 s | **11.4–13.4 s** |
| Wave explorer, phone | 41 s | **20.4–21.6 s** |

Import times inside the browser, desktop (phone):

| | M0 | M1 |
| --- | --- | --- |
| `import numpy` | 1.0 s | 0.25 s (0.71) |
| `import matplotlib` | 3.8 s | 0.50 s (1.30) |
| `import matplotlib.pyplot` | 3.3 s | 0.94 s (2.74) |
| `import pandas` | ~5.4 s (Node) | 1.62 s (3.89) |

The wave explorer now meets the 15 s gate on desktop. On the emulated phone it
still takes ~21 s: about 5 s installing wheels (unzipping, compiling the packages'
WebAssembly libraries) and ~10 s of imports, which are now mostly native
extension loading (`pandas._libs.tslibs.timezones` alone: 0.46 s in Node).
Browsers can't cache compiled WebAssembly modules between visits, so the next
lever is doing less: lazy-importing pandas and pyplot only when used.
