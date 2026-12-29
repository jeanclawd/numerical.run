#!/usr/bin/env bash
# Deploy the numerical.run SPA to /opt/sites/numerical — a self-hosted,
# basicauth-gated preview (Netlify serves the public site).
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)/host"
DEST=/opt/sites/numerical
MONACO_SRC=/opt/zoetrope-playground/static/monaco
V="$(date +%Y%m%d%H%M%S)"

rm -rf "$DEST/examples" "$DEST/thumbs" "$DEST/runtime" "$DEST"/*.js "$DEST/lib.m"
mkdir -p "$DEST"

# Single-page app. Inject asset locations (self-hosted here) + version stamp.
sed -e "s|__V__|$V|g" \
    -e "s|__MONACO__|/numerical/monaco|g" \
    -e "s|__PYODIDE__|https://cdn.jsdelivr.net/pyodide/v314.0.8/full/|g" \
    -e "s|__PYC__|/numerical/pyc/|g" \
    "$SRC/index.html" > "$DEST/index.html"
cp "$SRC"/*.js "$SRC/nr.py" "$SRC/style.css" "$SRC/favicon.svg" "$DEST/"
cp -r "$SRC/examples" "$SRC/thumbs" "$DEST/"

# Monaco editor (vendored; shared with the zoetrope playground). Only copy if
# missing or stale, since it's a few MB of many files.
if [ ! -d "$DEST/monaco/vs" ]; then
  echo "vendoring Monaco from $MONACO_SRC …"
  cp -r "$MONACO_SRC" "$DEST/monaco"
fi

# Python kernel: precompiled (bytecode) wheels + stdlib (scripts/build-pyc.mjs).
[ -f "$DEST/pyc/overrides.json" ] || { npm install --prefix "$SRC/../scripts" --silent && node "$SRC/../scripts/build-pyc.mjs" "$DEST/pyc"; }

echo "deployed numerical.run v$V -> $DEST"
ls -la "$DEST"
