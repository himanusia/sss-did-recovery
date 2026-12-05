#!/bin/bash
# Build ulang makalah IEEE IF4035 (versi alternatif laporan).
# - menyalin diagram dari build laporan utama (membuatnya bila belum ada)
# - menyalin + memotong ruang kosong screenshot terbaru dari repo sss-did-recovery
# - mengompilasi main.tex dengan tectonic (IEEEtran + BibTeX diunduh otomatis)
# Tidak ada berkas di repo maupun di laporan utama yang diubah.
set -euo pipefail
cd "$(dirname "$0")"
HERE=$(pwd)
MAIN_BUILD=/Users/mac/Documents/IF4035/build
REPO_SS=/Users/mac/Code/sss-did-recovery/docs/screenshots
DEST=/Users/mac/Documents/IF4035/Laporan-IF4035-SSS-DID-IEEE.pdf
PY="$MAIN_BUILD/.venv/bin/python"
mkdir -p figures

echo "1/3 diagram"
if [ ! -f "$MAIN_BUILD/out/diagrams/arsitektur.png" ]; then
  # diagrams.py menulis ke direktori yang diberikan; arahkan ke folder sementara milik makalah ini
  mkdir -p "$HERE/.diagrams"
  (cd "$MAIN_BUILD" && "$PY" diagrams.py "$HERE/.diagrams")
  cp "$HERE"/.diagrams/*.png figures/
else
  cp "$MAIN_BUILD"/out/diagrams/*.png figures/
fi

echo "2/3 screenshot terbaru (dipotong ruang kosong di bawah konten)"
"$PY" - "$REPO_SS" figures <<'PYEOF'
import sys, os
import numpy as np
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
for name, out in [("01-identity.png", "ss-identity.png"),
                  ("07-recovery-pending.png", "ss-recovery-pending.png")]:
    im = Image.open(os.path.join(src, name)).convert("RGB")
    a = np.asarray(im).astype(int)
    H, W, _ = a.shape
    main = a[:, int(W * 0.22):, :]            # abaikan sidebar gelap
    bg = main[-5, -5, :]                       # warna latar area utama
    rows = np.where((np.abs(main - bg).sum(axis=2) > 24).any(axis=1))[0]
    last = int(rows.max()) if rows.size else H - 1
    bottom = min(H, last + int(H * 0.05))
    im.crop((0, 0, W, bottom)).save(os.path.join(dst, out), optimize=True)
    print(f"  {name}: {W}x{H} -> {W}x{bottom}")
PYEOF

echo "3/3 kompilasi (tectonic)"
tectonic --keep-logs main.tex
cp main.pdf "$DEST"
echo "selesai: $DEST ($(pdfinfo "$DEST" | awk '/^Pages/{print $2}') halaman)"
