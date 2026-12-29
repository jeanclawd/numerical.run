# %% [markdown]
# # Damped wave, from a Python script
#
# Cells are split by `# %%`, as in VS Code and Spyder.

# %%
import numpy as np
import matplotlib.pyplot as plt

damping = nr.slider("damping", 0.0, 1.0, 0.3, step=0.05)
t = np.linspace(0, 6 * np.pi, 500)
x = np.exp(-damping * t) * np.sin(t)
plt.plot(t, x)

# %% The peak
nr.metric("peak", x.max(), fmt=".3f")
