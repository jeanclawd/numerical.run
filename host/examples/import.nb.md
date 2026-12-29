# Open your own notebook

Give numerical.run the address of a Python notebook. It is converted in your browser,
then it runs, edits and shares like the others.

| Format | Extension | What happens |
|---|---|---|
| Jupyter | `.ipynb` | text and code cells |
| Python script | `.py` | `# %%` starts a cell, `# %% [markdown]` a text cell |
| Quarto, R Markdown | `.qmd`, `.Rmd` | code blocks become cells |
| MyST, Jupytext | `.md` | code blocks become cells |

Only Python runs. Cells in R or Julia are shown as text.

+++

## Try it

The same damped wave in three formats:
[Jupyter →](?doc=examples/import/damped-wave.ipynb),
[Python script →](?doc=examples/import/damped-wave.py),
[Quarto →](?doc=examples/import/damped-wave.qmd)

+++

## Your files

Add `?doc=` and the address of the raw file, or `?gist=` and the id of a gist:

```
https://numerical.run/?doc=https://raw.githubusercontent.com/you/repo/main/analysis.ipynb
https://numerical.run/?gist=0123456789abcdef
```

+++

## Packages

numpy, pandas, scipy, scikit-learn, matplotlib and
[many more](https://pyodide.org/en/stable/usage/packages-in-pyodide.html) load when a
cell imports them. For another pure-Python package from PyPI, start a cell with
`%pip install name`. Packages that need a GPU, threads or PyTorch do not run in a
browser.
