# A tabular view: design mocks

Work in progress on the `tabular-view` branch. Nothing here is in the app yet.

The idea: Python in Excel puts code in a spreadsheet's cells. This does the reverse. The
notebook stays the document, and its tables open in a grid you can edit. Scope: analytics
(clean, correct, compute, summarise, chart).

Open `mocks.html` in a browser. It is one file with four clickable layouts that share the
same sample data:

1. **Table view**: a third view next to Notebook and App (recommended direction)
2. **Table cell**: a grid inside the notebook
3. **Side by side**: grid and code together
4. **Next file**: corrections replayed on a new version of the file

Python does not run in the mocks; the page simulates the results.

## Rules the mocks follow

- The code is the only truth. The grid is a view of a DataFrame, and each action writes code.
- Formulas work on whole columns. `=D1*E1` is read as `units * price` for every row.
- A cell corrected by hand is kept as data: row key, column, old value, new value.
- On a new file, a correction is applied only if the old value still matches. Otherwise it is
  skipped (already corrected) or brought back to the user.

`nr.fixes` in the generated code is a proposal, not an existing function.
