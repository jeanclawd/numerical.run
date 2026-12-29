# The classic editor

A notebook normally opens as a stack of cells, each with its own **▸ Run**. There is a
second editor with no button: add `?editor=classic&edit` to the address, and you get the
whole file on the left and the app on the right.

**[Open this page in the classic editor →](?doc=examples/classic-editor.nb.md&editor=classic&edit)**

| | Notebook *(default)* | Classic |
|---|---|---|
| You edit | one cell at a time | the whole file |
| Run | one cell, the session continues | everything, in a fresh session |
| Good for | exploring | rewriting, copying, pasting |

+++

## The file

Text is Markdown. Code is a fenced block with a tag:

````
```python {jupyter.code-cell}
f = nr.slider("frequency", 1, 8, 2)
```
````

That is the format proposed for
[Markdown Jupyter notebooks](https://github.com/jupyter/enhancement-proposals/pull/103):
it reads well on GitHub and in a diff.

+++

And here it is, running:

```python {jupyter.code-cell}
import numpy as np
import matplotlib.pyplot as plt

f = nr.slider("frequency", 1, 8, 2)
x = np.linspace(0, 2 * np.pi, 400)
plt.figure(figsize=(7, 3))
plt.plot(x, np.sin(f * x))
```
