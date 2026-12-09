---
version: 1
slug: "src-renderer-styles-css"
primary_target: "src/renderer/styles.css"
related_targets: []
---

# meicode: whole app (Operate)

Scope: the entire renderer. Visitor mode: Operate (editor in daily use). Redesign: the VS Code-clone look is evidence and anti-reference; features, behaviour, CSS-variable interface and #ff2990 / #1e1c1e kept.

## Direction contract

THESIS: The editor is a score on a music stand. Panes are loose leaves lying on a dark desk, not tiles in a grid; the owner's pink is the conductor's pencil, used only to mark the thing you are on. Refuses: the edge-to-edge tiled grid with a 1px line everywhere.

OWN-WORLD: Desk #121012 (deeper than the owner's #1e1c1e), leaves in #1e1c1e (editor, panel) and a slightly lifted #262226 (side, right). Warm ivory ink for text (engraver's ink), staff-line hairlines for borders. Libre Franklin for all UI; Spectral italic only for pane titles (tempo markings). Pencil mark: a slightly uneven accent stroke under the active tab, panel tab, rail item and under focused rows. Leaves radius 10px, 6px gutters that show a pencil line when dragged. Status bar stays solid #ff2990 because the owner chose that colour and the shell identity rests on it; it is the one pink field, a folio strip under the desk. Libre Franklin replaces Geist (Geist is a flagged overused face).

STORY: The owner opens a folder, sees the file leaf, the editor leaf and the AI/notes leaf at once, knows where they are by the pencil mark, and never loses a control they had.

FIRST VIEWPORT: 1280x800. Rail 48px on the desk; side leaf 240px with an italic pane title; editor leaf with folder-style tabs and the pencil under the active one; bottom panel leaf; right leaf 280px; pink folio status bar 24px. Primary action: the file tree and editor text.

FORM: assigned index 3 of my grounded list (an engraved music score: staff, tempo markings, conductor's pencil, rehearsal marks), seed: seed:8984303314a64531. Raises: none (challengers weighed as declined; split-flap board lent no discipline the score lacked but its fixed cells, which became tabular numerals everywhere).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
