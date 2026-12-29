# numerical.run: how it fits together

An analysis is worth more when the person who needs it can move it. numerical.run turns
a notebook into something you can send: the reader opens a link, sees the result, and
changes an input.

## One language

It runs Python, and only Python. That is where data science happens, and it keeps
everything else small:

- a code cell needs no language, a document needs no kernel setting;
- there is one widget library, one set of examples, one runtime to download and speed up;
- numpy, pandas, scikit-learn and matplotlib work as they do anywhere else.

A cell in another language is kept in the file and shown as text.

## Four parts that can be replaced

Each part knows only the next one's interface.

| Part | Interface | Here |
| --- | --- | --- |
| **Document** | a `.nb.md` file | `nbmd.js` |
| **Kernel** | `runCell`, `runAll`, `reset`, `markWidget` | `kernel.js`, `worker.js` |
| **Results** | a list of elements, such as `{type: "metric", label, value}` | `nr.py` makes them, `render.js` draws them |
| **Page** | the address | `app.js` |

So another program can write a document that opens here, a page can use this kernel, and
another kernel can stand in for this one. The page needs no account and no server.

### The document

A Markdown Jupyter notebook, as proposed in
[JEP #103](https://github.com/jupyter/enhancement-proposals/pull/103): prose, and code in
fences tagged `{jupyter.code-cell}`. It reads well on GitHub and changes one block at a
time in git.

What this app does not use, it carries through: cell ids, metadata and saved outputs.
Saved text and images show at once, while Python starts; editing the code removes them,
since they no longer match. Saved HTML is kept in the file but not shown, because it comes
from whoever wrote the file.

numerical.run does not write outputs into the file yet.

### The kernel

Pyodide in a Web Worker, so the page stays responsive. Two ways to run:

- `runCell(cell)`: in the current session, for the notebook;
- `runAll(cells)`: in a fresh session, for the app. Imported modules stay loaded, so a
  rerun costs only the cells' own work.

**Why Pyodide directly, and not the JupyterLite kernel (formerly Pyolite)?** That kernel
is Pyodide too, wrapped in IPython and the Jupyter messages, and made to run inside
JupyterLite. Our page needs two calls and a list of results. Going direct means less to
download and less to start. We lose IPython's extras, such as most `%` commands and rich
HTML output. If a document needs them, the JupyterLite kernel can come in behind the same
four calls.

### The results

Widgets are function calls. `nr.slider("k", 1, 40, 5)` returns the current value and adds
an element to the page. Values live in the page and are given to Python before each run.

Figures are SVG with no background, and black follows the text color, so they suit a light
or a dark page.

## Limits

- **Start.** Python and its packages take time, above all on a phone:
  [`docs/cold-start.md`](docs/cold-start.md).
- **No stop button.** A cell that never ends needs a page reload.
- **The browser's limits.** No PyTorch, no GPU, no threads, about 2 to 4 GB of memory.
- **Links run code.** A shared document runs its author's Python in your browser. It can
  reach the network and this page, so do not put secrets here.

## Inspirations

[Streamlit](https://streamlit.io) (the script is the app), [Jupyter](https://jupyter.org)
(the notebook and its format), Jupytext, MyST and Quarto (Markdown notebooks),
[marimo](https://marimo.io) and Pluto.jl (notebooks that are apps),
[JupyterLite](https://jupyterlite.readthedocs.io) (Python without a server).
