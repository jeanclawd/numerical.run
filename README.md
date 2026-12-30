<p align="center">
  <img src="docs/logo.png" alt="numerical.run" width="96">
</p>

<h1 align="center">numerical.run</h1>

Python notebooks that are also apps. One Markdown file, two views: the **app** to
use it, the **code** to change it. Everything runs in the browser on
[Pyodide](https://pyodide.org), so a link is all it takes to share an analysis: nothing
to install, no server.

[![Walkthrough: open a link, move the threshold of a model, read the code, add a cell and a slider, share, and open a Jupyter notebook](docs/media/v0.7.0.gif)](docs/media/v0.7.0.mp4)

*v0.7.0 in 56 seconds, [also as an MP4](docs/media/v0.7.0.mp4), without sound. It is the real app and Python really runs; only the waits while Python starts are cut (see [cold start](docs/cold-start.md)).*

![Six screens of v0.7.0: the gallery, a model as an app, a new cell in the notebook, a slider added from the menu, sharing, and an imported Jupyter notebook](docs/media/v0.7.0-screens.png)

## A document

````markdown
# Damped wave

```python {jupyter.code-cell}
import numpy as np
import matplotlib.pyplot as plt

damping = nr.slider("damping", 0.0, 1.0, 0.3)
t = np.linspace(0, 20, 500)
plt.plot(t, np.exp(-damping * t) * np.sin(t))
```
````

- **Code**: every cell with its result. Select any code or text and type: there is no edit
  mode. *Run* (Ctrl/⌘+Enter) runs the cell and the ones below it, in the same session.
- **App**: the code is hidden. Moving a slider runs the whole document again, top to
  bottom, so the page always shows a clean run.

Widgets are ordinary Python calls that return a value: `nr.slider`, `nr.selectbox`,
`nr.radio`, `nr.multiselect`, `nr.checkbox`, `nr.number_input`, `nr.text_input`,
`nr.button`. To show things: `nr.metric`, `nr.dataframe`, `nr.pyplot`, `nr.text`,
`nr.columns`, `nr.sidebar`. The last value of a cell and open matplotlib figures show by
themselves. `nr.state` keeps values between runs.

numpy, pandas, scipy, scikit-learn, matplotlib and
[the other Pyodide packages](https://pyodide.org/en/stable/usage/packages-in-pyodide.html)
load when a cell imports them. `%pip install name` adds a pure-Python package from PyPI.

| App | Code |
| --- | --- |
| ![Two scikit-learn models, a threshold slider and its cost](docs/app.png) | ![The code of each cell with its result, ready to change](docs/code.png) |

## Sharing

**share** makes a link or a file. Both can hold the results: the document is run once from
the top, and its figures, tables and numbers are saved in it. The reader sees them at
once, while Python starts, then changes the inputs. Before you send it, the panel says
what is in it.

A reader gets the same **App** and **Code** as the author. Typing in the code makes their
own copy, a line under the header says so, and *Undo* goes back to what was shared.

## The address is the state

| Address | Opens |
| --- | --- |
| `/` | the gallery |
| `?new` | a blank notebook |
| `#z=<deflate, base64url>` | the document in the link (this is what **share** copies) |
| `#code=<base64>` | the same without compression, easy to write by hand |
| `?gist=<id>` | a gist |
| `?doc=<url>` | a file: `.nb.md`, `.ipynb`, `.py` with `# %%` cells, `.qmd`, `.Rmd`, `.md` |

The gallery can also open a file from your device. Add `&view=code` to open on the
code, and `&editor=classic&view=code` to edit the whole file in one editor.

## Layout

```
host/
  index.html, app.js, style.css   the page: both views
  nbmd.js        read and write .nb.md
  importers.js   other notebook formats -> .nb.md
  kernel.js      the Python kernel, seen from the page
  worker.js      Pyodide in a Web Worker
  nr.py          the widgets
  editor.js      the code boxes
  highlight.js   their colors
  render.js      draws what a cell produced
  md.js          Markdown -> HTML
  examples/
scripts/build-pyc.mjs   precompiles the Python packages (docs/cold-start.md)
tests/
```

[`VISION.md`](VISION.md) explains how the parts fit and how to replace one.

## Build and test

```bash
bash netlify-build.sh                # -> dist/, a static site
node --test tests/format.test.mjs    # the format and the importers
python3 tests/browser.py             # every example, in Chrome (needs playwright)
```

Netlify builds `main`. `deploy.sh` is for a self-hosted copy.

## The MATLAB version

Until v0.6.2, numerical.run ran MATLAB code on RunMat. That version is kept on the
[`matlab`](https://github.com/jeanclawd/numerical.run/tree/matlab) branch.

## License

[BSD 3-Clause](LICENSE).
