---
kernel: python
---
# Python wave explorer

The same `.nb.md` format, running on **Python** (Pyodide) instead of RunMat. Widgets
are `nr.*` calls that return their value; toggle **App** and move a slider: the whole
document reruns, Streamlit-style.

```python {jupyter.code-cell}
import numpy as np
import matplotlib.pyplot as plt

nr.title("Damped wave")
f = nr.slider("frequency", 0.5, 8.0, 2.0, step=0.5)
damping = nr.slider("damping", 0.0, 1.0, 0.2, step=0.05)
shape = nr.radio("shape", ["sine", "cosine"])

t = np.linspace(0, 10, 600)
wave = np.sin if shape == "sine" else np.cos
y = np.exp(-damping * t) * wave(f * t)

fig, ax = plt.subplots(figsize=(7, 3.2))
ax.plot(t, y, color="#6d5cf6", lw=2)
ax.set_xlabel("time (s)")
ax.grid(alpha=0.3)
nr.pyplot(fig)
```

+++

Numbers from the cell above are still in scope here: cells share one namespace.

```python {jupyter.code-cell}
nr.metric("peak", float(np.abs(y).max()), fmt=".3f")
nr.metric("zero crossings", int(np.sum(np.diff(np.sign(y)) != 0)))
```

+++

Session state survives reruns, and pandas tables render as tables.

```python {jupyter.code-cell}
import pandas as pd

clicks = nr.state.get("clicks", 0)
if nr.button("count me"):
    clicks += 1
    nr.state["clicks"] = clicks
nr.metric("button clicks", clicks)

pd.DataFrame({"t": t[::100].round(2), "y": y[::100].round(3)})
```
