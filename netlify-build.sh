#!/usr/bin/env bash
# Assemble the numerical.run static SPA into dist/ for Netlify.
#
# Pyodide and Monaco come from jsDelivr at runtime. Published here: the app's own
# files, the examples, and the precompiled Python packages (/pyc/).
set -euo pipefail

DEST=dist
V="$(date +%Y%m%d%H%M%S)"
MONACO="https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min"        # dir containing vs/
PYODIDE="https://cdn.jsdelivr.net/pyodide/v314.0.8/full/"             # Python kernel runtime

rm -rf "$DEST"
mkdir -p "$DEST"

sed -e "s|__V__|$V|g" \
    -e "s|__MONACO__|$MONACO|g" \
    -e "s|__PYODIDE__|$PYODIDE|g" \
    -e "s|__PYC__|./pyc/|g" \
    host/index.html > "$DEST/index.html"

cp host/*.js host/nr.py host/style.css host/favicon.svg "$DEST/"
cp -r host/examples host/thumbs "$DEST/"

# Python kernel: precompiled (bytecode) wheels + stdlib, served from /pyc/.
npm ci --prefix scripts --silent 2>/dev/null || npm install --prefix scripts --silent
node scripts/build-pyc.mjs "$DEST/pyc"

echo "built numerical.run SPA v$V -> $DEST (Pyodide + Monaco via jsDelivr)"
