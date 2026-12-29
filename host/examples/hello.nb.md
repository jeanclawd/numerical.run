# Hello

The basics: an input, some state, a button. No package to load, so it starts fast.

```python {jupyter.code-cell}
name = nr.text_input("your name", "world")
nr.text(f"Hello, {name}!")

tools = nr.multiselect("favourite tools", ["numpy", "pandas", "scikit-learn", "matplotlib"], ["pandas"])
nr.text(f"You picked {len(tools)}.")
```

The document runs again on every click. What you put in `nr.state` stays.

```python {jupyter.code-cell}
if "clicks" not in nr.state:
    nr.state["clicks"] = 0
if nr.button("count me"):
    nr.state["clicks"] += 1
nr.metric("button clicks", nr.state["clicks"])
```
