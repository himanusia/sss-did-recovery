# Design

The owner console of sss/did. Direction: **formulir rangkap** (carbonless multi-copy forms), chosen 2026-12-05 through Impeccable (mode Operate, seed:ad54cca4d341c03d). Contract: `.impeccable/surfaces/src-app-tsx.md`.

## Idea

One secret, five carbon copies. Every guardian holds one coloured copy of the recovery form. The interface shows which copies are out, sealed, or back; during recovery they come back one by one until k are enough.

## Shell

- Left sidebar, dark ink `#1b2330`, 264 px: wordmark, the active identity (DID, key on device or lost, document version), owner navigation (Identitas, Aplikasi, Pemulihan, Riwayat), a separate "Sisi guardian" group, chain status at the bottom.
- Content on a cool light ground `#eef0f4`, max 1180 px, padding 40/48 px.
- Page head: title that states the state in words (28 px / 700), one sentence under it, primary action on the right.

## Tokens

| Role | Value |
| --- | --- |
| Ground | `#eef0f4` |
| Sheet | `#ffffff`, radius 12 px, padding 28 px, no border, no shadow |
| Ink / secondary / muted | `#1b2330` / `#4a5466` / `#6a7385` |
| Carbon (actions, machine values) | `#2a3e8f`, pressed `#213276`, tint `#e6eaf7` |
| States | ok `#17703b`, warn `#8a5a00`, danger `#b4232f` with tints |
| Guardian copies 1–5 | white `#ffffff`, pink `#f8cfd7`, yellow `#f6e6a2`, green `#c5e6cd`, blue `#c3daf3` |
| Type | Public Sans (self-hosted, 400–700), tabular figures; system mono for hashes, addresses and codes |

## Signature: the copies

`<Copies>` renders one sheet per guardian, always the same colour for the same guardian, with a dotted perforation along the top edge. States: `blank` (outline only, before issuing), `sealed`, `waiting` (faded), `back` (lifted 4 px, green check). In a narrow column the copies collapse to strips. Guardian chips on the guardian side carry the same colour as a small swatch. Colour is never used for anything else.

## Components

- Buttons 40 px, radius 8 px: primary carbon, default on ground tone (white when sitting on the ground), quiet text button, danger red, done green tint. Press scales to 0.97.
- Fields 42 px with a 1 px outline and a carbon focus ring; ticket code input in mono 24 px.
- Property list: label column 180 px (112 px in the side column), hairline between rows.
- Pills 24 px for states only. Flash banners for warnings and the foreign-request alert.
- Tables for history: event pill, time, transaction, block right-aligned.

## Rules

- One sentence of explanation at most per block; state and action carry the rest.
- No nested cards, no eyebrow labels, no icon-card rows, no gradients.
- Motion 150–250 ms ease-out, state changes only; reduced motion respected.
