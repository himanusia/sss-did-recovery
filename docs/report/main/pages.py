#!/usr/bin/env python3
"""Map each TOC heading to its printed page number, measured on the rendered PDF.
usage: pages.py <report.pdf> <headings.json> <out pages.json>"""
import json, re, subprocess, sys

pdf, headings_file, out = sys.argv[1:4]
HEADER = "Terdesentralisasi dengan Shamir"  # running header, body pages only
text = subprocess.run(["pdftotext", "-layout", pdf, "-"], capture_output=True, text=True, check=True).stdout
pages = text.split("\f")
norm = lambda s: re.sub(r"\s+", " ", s).strip()
body = [(i, norm(p)) for i, p in enumerate(pages) if HEADER in p]
if not body:
    sys.exit("no body pages found (header text missing)")
first = body[0][0]
labels = json.load(open(headings_file))
result, missing, cursor = {}, [], 0
for label in labels:
    want = norm(label)
    for j in range(cursor, len(body)):
        if want in body[j][1]:
            result[label] = body[j][0] - first + 1
            cursor = j
            break
    else:
        missing.append(label)
json.dump(result, open(out, "w"), ensure_ascii=False, indent=1)
print(f"{len(result)}/{len(labels)} headings located; body starts at PDF page {first + 1}; total PDF pages {len([p for p in pages if p.strip()])}")
if missing:
    print("NOT FOUND:", missing)
    sys.exit(2)
