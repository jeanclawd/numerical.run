# M0 — Pyodide spike: numerical.run, bilingual

Branch `pyodide-spike`, 2026-12-07. Goal: a `.nb.md` with ` ```python ` cells runs
in Notebook and App mode on Pyodide, next to the existing RunMat (MATLAB) kernel,
and the cold start is measured against the design doc's gate: **a hello app opens
in under 15 s cold.**

## What was built

| File | Role |
| --- | --- |
| `host/pykernel.js` | Python kernel with the same interface as `kernel.js` (`runCell`, `runAll`, `reset`, `markWidget`, `state`) |
| `host/pyworker.js` | Module Web Worker: loads Pyodide 314.0.8 (CPython 3.14) from jsDelivr, one namespace per session, fresh namespace per App rerun, packages loaded from the document's imports |
| `host/nr.py` | `nr.*` widgets (`slider`, `selectbox`, `radio`, `multiselect`, `checkbox`, `number_input`, `text_input`, `button`, `metric`, `title`/`header`/`text`/`caption`, `columns`, `sidebar`, `dataframe`, `pyplot`, `state`) emitting the same element dicts `lib.m` prints as `%%NR%%` markers |
| `host/app.js` | Kernel picked per document (front matter `kernel:`, else the first code cell's language), created on first use; a document with no code cells loads no kernel; new cells and the Widget menu follow the document's language; Python cells get Python highlighting |
| `host/examples/python.nb.md` | numpy + matplotlib + pandas example, linked from the gallery |

Also: `print` output and tracebacks stay in order with the widgets; tracebacks keep
only the cell's own frames; the last expression of a cell is displayed (DataFrames
as tables, matplotlib figures as SVG); a cell in the other language shows a
"not run" note instead of failing.

## Measurements (headless Chrome, fresh profile = cold cache)

| Document | Desktop | Phone emulation (4x CPU throttle, 20 Mbit/s, 40 ms) |
| --- | --- | --- |
| Hello app: text input + slider + metric, no packages | **6.1 s** | **9.8 s** |
| Python wave explorer: numpy + matplotlib + pandas | 20–24 s | 41 s |
| Gallery (no code cells) | 0.3 s, no runtime loaded | |
| MATLAB wave explorer (RunMat, unchanged) | 10.5 s | |

- App rerun after a slider change (wave explorer, desktop): **0.45 s**.
- Warm cache saves only about 3 s on the full example: the time is in Python, not the download.
- Where the full example's time goes, phone emulation: Pyodide ready 12 s; package download 8 s;
  then imports: numpy 1.2 s, `import matplotlib` 3.2 s, `import matplotlib.pyplot` 3.8 s, first
  SVG save 1.7 s, pandas 7.6 s.

**Gate: passed** for the hello app (6.1 s desktop, 9.8 s phone, target 15 s). The
scientific-stack example misses it (20–41 s), so M1 starts with import cost:

1. Ship matplotlib's font cache prebuilt (the first `import matplotlib` builds it).
2. Start the worker and the package download on page load, in parallel with Monaco and the document fetch.
3. Lazy-import pandas only where a cell uses it; consider a lighter table path for small data.
4. Keep the document's package list in front matter so downloads start before the first cell runs.

## Not in M0 (planned for M1)

Interrupt (needs cross-origin isolation), matplotlib dark theme, plotly/Altair,
`requirements:` via micropip, `#z=` compressed links, offline service worker.
