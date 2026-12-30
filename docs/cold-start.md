# Cold start

How long a first visit takes, with an empty cache. Measured on 29 December 2026 on a small
server with headless Chrome, one run each, so read them as orders of magnitude.

| Example | What it loads | | Text | First result | All |
| --- | --- | --- | --- | --- | --- |
| Hello | nothing | desktop | 0.3 s | 2.7 s | 2.7 s |
| | | phone | 1.3 s | 8.0 s | 8.0 s |
| Wave explorer | numpy, matplotlib | desktop | 0.3 s | 7.9 s | 8.8 s |
| | | phone | 0.8 s | 20.5 s | 21.8 s |
| Which model | pandas, scikit-learn, matplotlib | desktop | 0.3 s | 18.5 s | 24.8 s |
| | | phone | 1.4 s | 49.5 s | 56.8 s |

"Phone" is Chrome's emulation: processor 4 times slower, 20 Mbit/s, 40 ms. No real phone
was measured. After the start, moving the threshold in "Which model" takes about 1 s on
desktop.

These are times without saved results. With them, "Which model" shows its numbers, table and
figure after about 2 s, on desktop and on the emulated phone, while Python starts behind
(one run each, same day). The example files now carry their results. To renew them after a
change: open the example, **share**, *Save the file*.

## What already helps

- **The text comes first**, then each cell as it finishes.
- **Saved results show at once**, if the file has them. **share** writes them.
- **Packages download while Python starts.** The worker reads the document's imports and
  asks for them early.
- **Packages are precompiled.** Pyodide ships Python packages and the standard library as
  source, and a browser cannot keep the compiled form between visits, so every visit
  compiled them again. `scripts/build-pyc.mjs` compiles them once, at build time. In the
  first measurements (7 December 2026) Python was ready in about 1.5 s instead of 5 s, and
  a page with numpy, matplotlib and pandas took 11 to 13 s instead of 20 to 24 s. The files
  are 26% larger.

The precompiled set is numpy, pandas, matplotlib, scipy, scikit-learn and what they need.
Other packages come from jsDelivr as they are, and so does everything if `/pyc/` is
missing or was built for another Pyodide.

## What is left

Most of the remaining time goes to unpacking packages and starting their WebAssembly
parts, which browsers do not cache. So the next step is to need less:

1. Import pandas and scikit-learn only in the cells that need them.
2. Keep the packages offline with a service worker.
