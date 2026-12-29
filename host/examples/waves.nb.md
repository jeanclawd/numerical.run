# Wave explorer

A notebook and an app in one file. In **App**, drag a slider: the whole document
runs again, top to bottom.

```python {jupyter.code-cell}
import numpy as np
import matplotlib.pyplot as plt

f = nr.slider("frequency", 1.0, 8.0, 2.0, step=0.5)
damping = nr.slider("damping", 0.0, 1.0, 0.3, step=0.05)
shape = nr.selectbox("wave", ["sine", "cosine", "square"])
envelope = nr.checkbox("show envelope", True)
```

The signal and its plot:

```python {jupyter.code-cell}
x = np.linspace(0, 2 * np.pi, 400)
decay = np.exp(-damping * x)
wave = {"sine": np.sin, "cosine": np.cos, "square": lambda t: np.sign(np.sin(t))}[shape]
y = wave(f * x) * decay

fig, ax = plt.subplots(figsize=(7, 3.2))
ax.plot(x, y, color="#6d5cf6", lw=2)
if envelope:
    ax.plot(x, decay, "--", x, -decay, "--", color="#a855f7", lw=1)
ax.set(title=f"{shape}, f = {f:g}, damping = {damping:g}", xlabel="x")
ax.grid(alpha=0.3)
```

Cells share one session, so `y` is still here:

```python {jupyter.code-cell}
nr.metric("peak", y.max(), fmt=".3f")
nr.metric("mean |y|", np.abs(y).mean(), fmt=".3f")
nr.metric("energy", (y ** 2).sum(), fmt=".1f")
```
