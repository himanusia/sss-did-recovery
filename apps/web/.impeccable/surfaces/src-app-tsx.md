---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/screens/Identity.tsx","src/screens/Recovery.tsx","src/screens/Guardian.tsx","src/screens/Auth.tsx","src/screens/Audit.tsx"]
---

Scope: the owner console of sss/did (apps/web), all owner screens plus the separate guardian side. Mode: Operate.

## Direction contract

THESIS: One secret, five carbon copies. Every guardian holds one coloured copy of the recovery form; the screen shows which copies are out, sealed, or back. It refuses the grey dashboard of identical bordered boxes with a header strip.

OWN-WORLD: Dark ink sidebar (#1b2330) with the identity and key state always visible; cool light ground; white sheets without borders; carbonless-paper colours mark guardians only (white, pink, yellow, green, blue), always the same guardian per colour; carbon blue (#2a3e8f) for primary actions and machine values; dashed perforation on the top edge of a guardian copy; Public Sans with tabular figures, system mono for hashes and codes.

STORY: The owner sees at once whether the key is here, how many copies are out, and what to do next; during recovery, copies come back one by one until three are enough.

FIRST VIEWPORT: Sidebar left (identity, nav, guardian side, chain). Content: page title stating the state in words, one sentence, then the row of five copies at full width, the primary action under it, details in a side sheet on the right.

FORM: Formulir rangkap (kuitansi/faktur rangkap kertas NCR), position 1 on the ordered list, chosen as the pick; sidebar requested by the owner. seed:ad54cca4d341c03d

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
