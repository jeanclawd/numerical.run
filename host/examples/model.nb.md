# Which model, at which threshold?

A breast cancer screening model gives each tumour a probability. Where do you draw
the line? Compare two scikit-learn models, then move the threshold and see what it
costs in missed cancers and false alarms.

```python {jupyter.code-cell}
from sklearn.datasets import load_breast_cancer

data = load_breast_cancer(as_frame=True)
X = data.data
y = (data.target == 0).astype(int)      # 1 = malignant
nr.metric("tumours", len(X))
nr.metric("measurements each", X.shape[1])
nr.metric("malignant", f"{y.mean():.0%}")
```

## Cross-validated scores

Each tumour is scored by a model that did not see it in training.

```python {jupyter.code-cell}
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sklearn.model_selection import cross_val_predict
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

# Fitted once, then kept while you move the threshold
if "probabilities" not in nr.state:
    models = {
        "logistic regression": make_pipeline(StandardScaler(), LogisticRegression()),
        "random forest": RandomForestClassifier(100, random_state=0),
    }
    nr.state["probabilities"] = {
        name: cross_val_predict(m, X, y, cv=5, method="predict_proba")[:, 1].tolist()
        for name, m in models.items()
    }
proba = pd.DataFrame(nr.state["probabilities"])

pd.DataFrame({
    "ROC AUC": proba.apply(lambda p: roc_auc_score(y, p)),
    "average precision": proba.apply(lambda p: average_precision_score(y, p)),
    "Brier score": proba.apply(lambda p: brier_score_loss(y, p)),
}).round(3).rename_axis("model")
```

## Choose the threshold

```python {jupyter.code-cell}
import matplotlib.pyplot as plt
from sklearn.metrics import confusion_matrix

name = nr.radio("model", list(proba.columns))
threshold = nr.slider("call it malignant above", 0.05, 0.95, 0.5, step=0.05)

p = proba[name]
tn, fp, fn, tp = (int(v) for v in confusion_matrix(y, p >= threshold).ravel())
nr.metric("missed cancers", fn)
nr.metric("false alarms", fp)
nr.metric("cancers found", f"{tp / (tp + fn):.1%}")

fig, ax = plt.subplots(figsize=(7, 3))
bins = [i / 20 for i in range(21)]
ax.hist(p[y == 0], bins=bins, color="#3b82f6", alpha=0.7, label="benign")
ax.hist(p[y == 1], bins=bins, color="#a855f7", alpha=0.7, label="malignant")
ax.axvline(threshold, color="black", ls="--", lw=1)
ax.set(xlabel="predicted probability of malignant", ylabel="tumours", yscale="log")
ax.legend(loc="lower center", bbox_to_anchor=(0.5, 1), ncols=2)
```

*Data: Wisconsin Diagnostic Breast Cancer, shipped with scikit-learn. A teaching
example, not medical advice.*
