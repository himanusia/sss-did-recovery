# Laporan IF4035 Blockchain

`main.tex` memuat makalah dalam format IEEE Conference. Sumber sitasi ada di
`references.bib` dan diagram arsitektur ditulis dengan TikZ di dalam naskah.
Versi siap baca tersedia sebagai [PDF laporan](Laporan-IF4035-SSS-DID-IEEE.pdf).

Untuk membangun ulang PDF, gunakan distribusi LaTeX dengan `IEEEtran`,
`babel-indonesian`, `cite`, `psnfss`, TikZ, dan BibTeX. Jalankan perintah berikut dari folder ini.

```sh
latexmk -pdf -outdir=build main.tex
```

Hasil kompilasi ada di `build/main.pdf`.
