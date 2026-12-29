# From a sound to a mel spectrogram

The picture that most speech models start from, built step by step with numpy.

## 1 · A chirp

A tone that slides from one frequency to another, with some 50 Hz hum.

```python {jupyter.code-cell}
import numpy as np
import matplotlib.pyplot as plt

fs = 8000                                        # samples per second
f0 = nr.slider("chirp start (Hz)", 100, 1000, 200, step=50)
f1 = nr.slider("chirp end (Hz)", 500, 3500, 2200, step=50)
hum = nr.slider("50 Hz hum", 0.0, 0.5, 0.1, step=0.05)

t = np.arange(fs) / fs                           # one second
x = np.sin(2 * np.pi * (f0 * t + (f1 - f0) * t**2 / 2)) + hum * np.sin(2 * np.pi * 50 * t)

fig, ax = plt.subplots(figsize=(7, 2.2))
ax.plot(t[:800], x[:800], color="#6d5cf6")
ax.set(xlabel="time (s)", title="the first 100 ms")
```

## 2 · Its spectrum

```python {jupyter.code-cell}
fig, ax = plt.subplots(figsize=(7, 2.2))
ax.plot(np.fft.rfftfreq(len(x), 1 / fs), np.abs(np.fft.rfft(x)), color="#6d5cf6", lw=1)
ax.set(xlabel="frequency (Hz)", ylabel="magnitude")
```

## 3 · A mel filterbank

We hear pitch roughly on a log scale. These triangles are evenly spaced on the **mel**
scale, so they get wider as the frequency rises.

```python {jupyter.code-cell}
n_fft = 256
n_mels = nr.slider("mel bands", 16, 48, 32, step=4)

bins = np.fft.rfftfreq(n_fft, 1 / fs)
mel_max = 2595 * np.log10(1 + (fs / 2) / 700)
edges = 700 * (10 ** (np.linspace(0, mel_max, n_mels + 2) / 2595) - 1)
low, mid, high = edges[:-2, None], edges[1:-1, None], edges[2:, None]
filters = np.clip(np.minimum((bins - low) / (mid - low), (high - bins) / (high - mid)), 0, None)

fig, ax = plt.subplots(figsize=(7, 2.2))
ax.plot(bins, filters.T, lw=1)
ax.set(xlabel="frequency (Hz)", title=f"{n_mels} filters")
```

## 4 · The mel spectrogram

Cut the sound into short windows, take the spectrum of each, and sum it through the
filters.

```python {jupyter.code-cell}
hop = n_fft // 2
frames = np.lib.stride_tricks.sliding_window_view(x, n_fft)[::hop] * np.hanning(n_fft)
power = np.abs(np.fft.rfft(frames)) ** 2
mel = np.log10(filters @ power.T + 1e-6)

fig, ax = plt.subplots(figsize=(7, 3))
ax.imshow(mel, origin="lower", aspect="auto", cmap="plasma", extent=[0, 1, 0, n_mels])
ax.set(xlabel="time (s)", ylabel="mel band")
nr.metric("windows", mel.shape[1])
nr.metric("mel bands", mel.shape[0])
```
