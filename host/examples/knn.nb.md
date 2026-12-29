# kNN playground

How many neighbours should vote? The controls are in the sidebar (App).

```python {jupyter.code-cell}
nr.sidebar()
nr.header("controls")
k = nr.slider("neighbours (k)", 1, 41, 5, step=2)
noise = nr.slider("noise", 0.05, 0.6, 0.3, step=0.05)
show_errors = nr.checkbox("list the mistakes", False)
nr.main()
```

Two interleaved classes. The model learns on 70% of the points; the shaded areas are
what it would answer everywhere else.

```python {jupyter.code-cell}
import matplotlib.pyplot as plt
from sklearn.datasets import make_moons
from sklearn.inspection import DecisionBoundaryDisplay
from sklearn.model_selection import train_test_split
from sklearn.neighbors import KNeighborsClassifier

X, y = make_moons(300, noise=noise, random_state=0)
X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.3, random_state=0)
model = KNeighborsClassifier(k).fit(X_train, y_train)

fig, ax = plt.subplots(figsize=(7, 4))
DecisionBoundaryDisplay.from_estimator(model, X, response_method="predict", cmap="cool", alpha=0.25, ax=ax)
ax.scatter(*X_test.T, c=y_test, cmap="cool", s=28, edgecolor="black", lw=0.6)
ax.set_title(f"k = {k}: test points over the decision areas")
```

```python {jupyter.code-cell}
train, test = model.score(X_train, y_train), model.score(X_test, y_test)
nr.metric("accuracy, training", train, fmt=".1%")
nr.metric("accuracy, test", test, fmt=".1%")
nr.metric("gap", train - test, fmt=".1%")
nr.caption("A large gap means the model learns the noise: try k = 1.")
```

```python {jupyter.code-cell}
import pandas as pd

predicted = model.predict(X_test)
wrong = predicted != y_test
if show_errors:
    nr.dataframe(pd.DataFrame({"x": X_test[wrong, 0], "y": X_test[wrong, 1],
                               "true class": y_test[wrong], "predicted": predicted[wrong]}).round(2))
```
