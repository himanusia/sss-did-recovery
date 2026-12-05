#!/bin/bash
# Rebuild the IF4035 report (diagrams + docx + pdf). Re-run after new screenshots land in
# /Users/mac/Code/sss-did-recovery/docs/screenshots/ ; nothing in the repo is modified.
set -euo pipefail
cd "$(dirname "$0")"
DEST=/Users/mac/Documents/IF4035
NAME=Laporan-IF4035-SSS-DID
OUT=out
SOFFICE=$(command -v soffice || echo /Applications/LibreOffice.app/Contents/MacOS/soffice)
mkdir -p "$OUT/diagrams"

# one-time setup (idempotent)
[ -x .venv/bin/python ] || python3 -m venv .venv
.venv/bin/python -c 'import matplotlib, numpy' 2>/dev/null || .venv/bin/pip install -q matplotlib numpy
[ -d node_modules/docx ] || npm install --silent docx@9
command -v dot >/dev/null || brew install graphviz

echo "1/4 diagram"
.venv/bin/python diagrams.py "$OUT/diagrams"

echo "2/4 docx pass 1 (ukur halaman)"
node build_docx.js "$OUT/pass1.docx"
"$SOFFICE" --headless --convert-to pdf --outdir "$OUT" "$OUT/pass1.docx" >/dev/null 2>&1
.venv/bin/python pages.py "$OUT/pass1.pdf" "$OUT/pass1.headings.json" "$OUT/pages.json"

echo "3/4 docx final (daftar isi berisi nomor halaman)"
node build_docx.js "$OUT/$NAME.docx" "$OUT/pages.json"
zip -d "$OUT/$NAME.docx" '*/' >/dev/null 2>&1 || true
"$SOFFICE" --headless --convert-to pdf --outdir "$OUT" "$OUT/$NAME.docx" >/dev/null 2>&1
# the TOC must agree with the final layout
.venv/bin/python pages.py "$OUT/$NAME.pdf" "$OUT/$NAME.headings.json" "$OUT/pages.check.json"
if ! cmp -s <(python3 -c 'import json,sys;print(json.dumps(json.load(open(sys.argv[1])),sort_keys=True))' "$OUT/pages.json") \
             <(python3 -c 'import json,sys;print(json.dumps(json.load(open(sys.argv[1])),sort_keys=True))' "$OUT/pages.check.json"); then
  echo "nomor halaman bergeser, bangun ulang sekali lagi"
  cp "$OUT/pages.check.json" "$OUT/pages.json"
  node build_docx.js "$OUT/$NAME.docx" "$OUT/pages.json"
  zip -d "$OUT/$NAME.docx" '*/' >/dev/null 2>&1 || true
  "$SOFFICE" --headless --convert-to pdf --outdir "$OUT" "$OUT/$NAME.docx" >/dev/null 2>&1
fi

echo "4/4 salin hasil"
cp "$OUT/$NAME.docx" "$DEST/$NAME.docx"
cp "$OUT/$NAME.pdf" "$DEST/$NAME.pdf"
echo "selesai: $DEST/$NAME.docx dan $DEST/$NAME.pdf ($(pdfinfo "$DEST/$NAME.pdf" | awk '/^Pages/{print $2}') halaman)"
