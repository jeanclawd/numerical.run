"""nr: the numerical.run widgets.

The script is the app. It runs top to bottom on every interaction; a widget is a
function call that returns its current value; what you emit appears in order.
`nr` is already there in every cell, no import needed.

    n = nr.slider("points", 10, 500, 200)
    f = nr.slider("frequency", 1.0, 8.0, 2.0, step=0.5)
    x = np.linspace(0, 2 * np.pi, n)
    fig, ax = plt.subplots(); ax.plot(x, np.sin(f * x)); nr.pyplot(fig)
    nr.metric("peak", np.sin(f * x).max())

Every call appends one element dict to `_elements`; the worker collects them after
the cell runs and render.js draws them. Widget values live in the page and arrive
in `_state` before each run, so they outlive reruns.
"""

import io
import math
import re

_elements = []      # elements emitted by the current run
_state = {}         # widget label / session key -> value, owned by the page


def _emit(**e):
    _elements.append(e)


def _get(label, default):
    return _state.get(label, default)


def _fmt(v, fmt=None):
    """fmt is a Python format spec, as in f"{v:.3f}": ".3f", ".1%", ",.0f"."""
    if fmt:
        return format(v, fmt)
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        return ("%.4g" % v) if math.isfinite(v) else str(v)
    return str(v)


# ---- static elements -------------------------------------------------------

def title(text): _emit(type="title", text=str(text))
def header(text): _emit(type="header", text=str(text))
def text(text): _emit(type="text", text=str(text))
def caption(text): _emit(type="caption", text=str(text))
def divider(): _emit(type="divider")
def code(text): _emit(type="code", text=str(text))


def metric(label, value, delta=None, fmt=None):
    e = dict(type="metric", label=str(label), value=_fmt(value, fmt))
    if delta is not None:
        e["delta"] = _fmt(delta, fmt) if not isinstance(delta, str) else delta
    _emit(**e)


# ---- widgets (return their current value) ----------------------------------

def slider(label, min_value, max_value, value=None, step=None):
    is_int = all(isinstance(v, int) and not isinstance(v, bool)
                 for v in (min_value, max_value, value if value is not None else min_value)) and \
        (step is None or isinstance(step, int))
    if value is None:
        value = min_value
    if step is None:
        step = 1 if is_int else (max_value - min_value) / 100
    v = _get(label, value)
    v = int(round(v)) if is_int else float(v)
    _emit(type="slider", label=label, min=min_value, max=max_value, step=step, value=v)
    return v


def number_input(label, value=0, min_value=None, max_value=None, step=None):
    v = _get(label, value)
    v = int(v) if isinstance(value, int) and float(v).is_integer() else float(v)
    e = dict(type="number_input", label=label, value=v)
    if min_value is not None: e["min"] = min_value
    if max_value is not None: e["max"] = max_value
    if step is not None: e["step"] = step
    _emit(**e)
    return v


def checkbox(label, value=False):
    v = bool(_get(label, value))
    _emit(type="checkbox", label=label, value=v)
    return v


def selectbox(label, options, index=0):
    options = [str(o) for o in options]
    v = _get(label, options[index] if options else None)
    _emit(type="selectbox", label=label, options=options, value=v)
    return v


def radio(label, options, index=0):
    options = [str(o) for o in options]
    v = _get(label, options[index] if options else None)
    _emit(type="radio", label=label, options=options, value=v)
    return v


def multiselect(label, options, default=()):
    options = [str(o) for o in options]
    v = list(_get(label, list(default)))
    _emit(type="multiselect", label=label, options=options, value=v)
    return v


def text_input(label, value=""):
    v = str(_get(label, value))
    _emit(type="text_input", label=label, value=v)
    return v


def button(label):
    """True only on the run this button's click triggered (the page clears it after)."""
    _emit(type="button", label=label)
    return bool(_state.get(label, False))


class _State:
    """Session state that survives reruns: nr.state.get(k, default), nr.state[k] = v.

    Lives in the same page-owned map as widget values; a write is emitted as a
    set_state element and merged by the page.
    """

    def get(self, k, default=None): return _state.get(k, default)
    def __getitem__(self, k): return _state[k]
    def __contains__(self, k): return k in _state

    def __setitem__(self, k, v):
        _state[k] = v
        _emit(type="set_state", key=k, value=v)


state = _State()


# ---- layout ------------------------------------------------------------------

def sidebar(): _emit(type="region", target="sidebar")
def main(): _emit(type="region", target="main")


class columns:
    """with nr.columns(2): ...; nr.next_column(); ..."""

    def __init__(self, n=2):
        _emit(type="columns", count=int(n))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        _emit(type="endcols")
        return False


def next_column(): _emit(type="nextcol")


# ---- data + figures ------------------------------------------------------------

def _cell(x):
    """A table value as JSON: numbers stay numbers, NaN and the rest become text."""
    if hasattr(x, "item") and getattr(x, "ndim", 0) == 0:   # numpy scalars
        x = x.item()
    if isinstance(x, float) and not math.isfinite(x):
        return str(x)
    return x if isinstance(x, (int, float, str)) and not isinstance(x, bool) else str(x)


def dataframe(df, max_rows=200):
    """Show a table: a pandas DataFrame, a 2-D array or a list of rows."""
    try:                                   # pandas
        cols = [" / ".join(map(str, c)) if isinstance(c, tuple) else str(c) for c in df.columns]
        head = df.head(max_rows)
        rows = [list(r) for r in head.itertuples(index=False, name=None)]
        n = len(df)
        index = getattr(head, "index", None)
        if index is not None and type(index).__name__ != "RangeIndex":   # a meaningful index is a column
            cols = [" / ".join(str(x or "") for x in index.names)] + cols
            rows = [[" / ".join(map(str, i)) if isinstance(i, tuple) else i] + r for i, r in zip(index, rows)]
    except AttributeError:                 # list of lists / numpy 2-D
        rows = [list(r) if hasattr(r, "__iter__") else [r] for r in list(df)[:max_rows]]
        cols, n = [], len(df)
    rows = [[_cell(x) for x in r] for r in rows]
    _emit(type="dataframe", columns=cols, data=rows, truncated=n > max_rows)


def pyplot(fig=None):
    """Place a matplotlib figure (default: the current one) as SVG, then close it."""
    import matplotlib.pyplot as plt
    fig = fig or plt.gcf()
    buf = io.StringIO()
    fig.savefig(buf, format="svg", bbox_inches="tight")
    plt.close(fig)
    svg = buf.getvalue()
    svg = svg[svg.find("<svg"):]           # drop the XML prolog + doctype
    # Two decimals are enough on a screen, and the figure gets much smaller to save or send
    svg = re.sub(r' (?:d|x|y)="[^"]*"', lambda m: re.sub(r"(\.\d\d)\d+", r"\1", m[0]), svg)
    svg = re.sub(r"\s*<metadata>.*?</metadata>", "", svg, flags=re.S)
    svg = svg.replace("#000000", "currentColor")   # black ink follows the page's text color
    _emit(type="figure", svg=svg)


def _reset_run(state_in):
    _elements.clear()
    _state.clear()
    _state.update(state_in)
