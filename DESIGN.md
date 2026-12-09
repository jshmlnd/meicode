---
name: meicode
description: A personal code editor laid out as a score on a music stand; panes are loose leaves on a dark desk and one pink pencil marks where you are.
colors:
  accent-pink: "#ff2990"
  accent-pink-hover: "#ff5aab"
  accent-text-pink: "#ff6cb3"
  on-accent-ink: "#1e1c1e"
  desk: "#121012"
  deep-tab-well: "#191719"
  leaf-editor: "#1e1c1e"
  leaf-side: "#262226"
  raised: "#302b30"
  hover: "#2f2a2f"
  active: "#3b353b"
  selected-wash: "#632444"
  staff-line: "#3b363b"
  ink: "#ddd6cc"
  ink-muted: "#a39b94"
  ink-strong: "#fbf7f0"
  added-green: "#2ea043"
  modified-blue: "#4fa3ff"
  deleted-red: "#f85149"
typography:
  ui:
    fontFamily: "'Libre Franklin', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  pane-title:
    fontFamily: "'Spectral', Georgia, serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.3
  label:
    fontFamily: "'Libre Franklin', system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.5
  prose-heading:
    fontFamily: "'Libre Franklin', system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.3
  code:
    fontFamily: "Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "4px"
  control: "6px"
  card: "8px"
  leaf: "10px"
  palette: "12px"
spacing:
  gutter: "6px"
  rail: "52px"
  row-x: "12px"
  tab-bar: "38px"
  status-bar: "24px"
components:
  button-primary:
    backgroundColor: "{colors.accent-pink}"
    textColor: "{colors.on-accent-ink}"
    rounded: "{rounded.control}"
    padding: "5px 12px"
  button-primary-hover:
    backgroundColor: "{colors.accent-pink-hover}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "2px 6px"
  button-ghost-hover:
    backgroundColor: "{colors.hover}"
  input-field:
    backgroundColor: "#1a181a"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "3px 8px"
  leaf:
    backgroundColor: "{colors.leaf-side}"
    rounded: "{rounded.leaf}"
  tab-active:
    backgroundColor: "{colors.leaf-editor}"
    textColor: "{colors.ink-strong}"
    rounded: "8px 8px 0 0"
    height: "32px"
  menu:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.leaf}"
    padding: "5px"
  status-bar:
    backgroundColor: "{colors.accent-pink}"
    textColor: "{colors.on-accent-ink}"
    height: "{spacing.status-bar}"
---

# Design System: meicode

## Overview

**Creative North Star: "The Score on a Music Stand"**

The editor is a score on a stand. Panes are loose leaves of paper lying on a dark desk, not tiles in a grid. Text is warm ivory ink, borders are staff-line hairlines, and the owner's pink is the conductor's pencil: it marks the one thing you are on and almost nothing else. The build keeps this: leaves float with 6px gutters between them, the desk shows through, and the single solid pink field is the status bar, a folio strip at the foot.

The system is dense and quiet for long keyboard sessions. Color is tonal (desk, then leaf, then lifted leaf); pink appears as a thin uneven stroke under the active rail item, editor tab and panel tab, as a focus ring, as the drag mark on a gutter, and as the status bar. Pane titles are set in an italic serif like tempo markings; everything else is one grotesque with tabular numerals.

Extension themes recolor the window by overriding the CSS variables; the desk and tab well derive from the editor color, so the layered look survives any theme.

**Key Characteristics:**
- Loose leaves (10px radius, 1px staff-line ring) on a desk darker than any leaf.
- One accent, used as a pencil stroke, a focus ring and the status bar.
- Spectral italic for pane titles only; Libre Franklin for everything else, tabular numerals throughout.
- Flat leaves; depth comes from tone, shadow only on floating menus and the palette.
- Motion is short (120-240ms) on one easing; the pencil draws itself in.

## Colors

A warm near-black desk, two leaf tones, ivory ink, and a single hot pink. Values below are the dark defaults in `theme.ts` WINDOW; a theme may replace all of them.

### Primary
- **Conductor's Pink** (#ff2990): the accent. Pencil strokes, focus outline, primary button, status bar, caret and selection tint.
- **Pink Lift** (#ff5aab): primary button hover.
- **Pink Ink** (#ff6cb3): accent as text (links, debug names); passes AA on both leaves where the base pink would not.

### Neutral
- **Desk** (#121012, derived: `--bg` mixed 60% with black (srgb)): the workbench ground between leaves. Approximate; the source is the color-mix.
- **Tab Well** (#191719, derived: `--bg` 82% with black (srgb)): the tab bar strip.
- **Editor Leaf** (#1e1c1e): editor, bottom panel, active tab. Also the dark ink placed on pink.
- **Side Leaf** (#262226): side bar and right bar, one step lifted.
- **Raised** (#302b30): menus, palette, code blocks, flow nodes.
- **Hover** (#2f2a2f) and **Active** (#3b353b): row hover and active fills.
- **Selected Wash** (#632444, derived: accent 28% over side leaf): selected row, pressed rail item, palette selection.
- **Staff Line** (#3b363b): every border and divider.
- **Ink** (#ddd6cc), **Ink Muted** (#a39b94), **Ink Strong** (#fbf7f0): body, secondary, and current/emphasis text.

### Status
- **Added** (#2ea043), **Modified** (#4fa3ff), **Deleted** (#f85149): git and diagnostic states only. Warnings use #cca700 (dark) / #7a5c00 (light) inline.

### Named Rules
**The Pencil Rule.** Pink marks only where you are: the active tab, rail item, panel tab, focused row, the gutter being dragged, and the status bar. It is never a decorative fill.
**The Dark-Ink-on-Pink Rule.** Text on the accent is `--on-accent` (#1e1c1e), never white; white on this pink is 3.5:1.
**The Desk Follows Rule.** Desk and tab well are computed from `--bg`, never hard-coded, so themes keep the layering.

## Typography

**UI Font:** Libre Franklin (Segoe UI Variable Text, system-ui fallback), weights 400-600, self-hosted.
**Pane Title Font:** Spectral italic 400 (Georgia fallback), self-hosted.
**Mono:** Consolas for logs, search matches, terminal, inputs that hold commands.

**Character:** A sturdy grotesque for the working surface and a bookish italic for the headings, like tempo markings over a staff.

### Hierarchy
- **Pane title** (italic 400, 15px, 1.3): the `h2` at the top of each pane.
- **Body** (400, 13px, 1.5, tabular numerals): all UI text.
- **Label** (400-500, 12px): panel tabs, status bar, small meta, `h3` section heads in muted ink.
- **Prose** (400, 14px, 1.6, max 800px; headings 600 at 24/20/17/14px): markdown preview only.
- **Code** (12px Consolas, 1.5-1.6): logs, matches, inline inputs.

### Named Rules
**The Tempo Marking Rule.** Spectral italic is for pane titles and nothing else; every other label stays in Libre Franklin.
**The Fixed Cells Rule.** Numerals are tabular everywhere so counts and line numbers do not jitter.

## Layout

A workbench on the desk: a 52px rail (icons 22px, 40px tall buttons) at the left, then a row of leaves separated by 6px gutters (`--gutter`), with 6px padding on the top, right and bottom of the row. Side leaf is about 240px, right leaf about 280px, editor leaf fills, a bottom panel leaf sits under it, and a 24px status bar closes the window. Inside the editor leaf the tab bar is 38px with 32px tabs. List rows use 12px horizontal padding, 2-4px vertical, indenting by 12-24px. Splits inside the editor leaf are a 1px ruled line rather than a gutter. Everything is overflow-hidden and resizable; no breakpoints (a desktop window).

## Elevation & Depth

Tonal layering. Leaves are flat: darker desk, then editor leaf, then the lifted side leaf, ringed by a 1px staff line drawn as an overlay. Real shadows exist only on floating surfaces.

### Shadow Vocabulary
- **Menu** (`box-shadow: 0 2px 4px rgb(0 0 0 / 0.3), 0 12px 32px rgb(0 0 0 / 0.5)`): context menus.
- **Palette** (`box-shadow: 0 2px 4px rgb(0 0 0 / 0.3), 0 24px 64px rgb(0 0 0 / 0.55)`): command palette.

### Named Rules
**The Flat Leaf Rule.** A leaf at rest carries no shadow; only things that float above the desk do.

## Shapes

Soft but not round: leaves 10px, menus 10px, palette 12px, cards and code blocks 8px, controls and inputs 6px, inline code 4px. Tabs are folder-style, 8px top corners and square bottoms, joining the leaf below. Avatars and breakpoints are circles. The pencil stroke is an uneven hand-drawn SVG path used as a mask (80x6 viewBox, 2.2 stroke) so it takes the accent color.

## Components

### Buttons
- **Shape:** 6px radius, 2px 6px padding, transparent by default.
- **Primary:** pink fill, dark ink, 5px 12px, weight 500; hover Pink Lift.
- **Ghost (default):** hover fills Hover tone; 150ms ease. Pressed toggles use Selected Wash with Ink Strong text.
- **Disabled:** 50% opacity.

### Inputs / Fields
- **Style:** fill is the side leaf mixed 62% with black, 1px staff-line border, 6px radius, 3px 8px padding.
- **Hover:** border moves toward muted ink. **Focus:** 2px pink outline.

### Rail and Tabs
- **Rail item:** 40px, 10px radius, muted ink; active is Ink Strong on Selected Wash with a pencil stroke under the icon.
- **Editor tab:** on the Tab Well; active tab takes the editor leaf color, Ink Strong, and a pencil stroke along its bottom edge; close button appears on hover or when unsaved.
- **Panel tab:** 12px muted text; active is Ink Strong with the pencil stroke.
- The stroke draws left to right in 240ms.

### Menus and Palette
- Raised fill, staff-line border, 10px (menu) or 12px (palette) radius, shadows above. Items 4px 10px; hover, focus and selected use Selected Wash. Menus fade-scale in 120ms; the palette lifts in 160ms.

### Status Bar
- The one solid pink field: 24px, dark ink, 12px weight 500, buttons hover to 16% dark wash.

### Gutters (Sash)
- Invisible at rest; on hover or drag a 48x5 pencil stroke appears in the gutter.

### AI panel
- Tailwind utilities for zjkm-ui, mapped to the same variables (primary is accent, card/popover are Raised, muted-foreground is Ink Muted, destructive is Deleted); radii 4/6/8/12px.

## Do's and Don'ts

### Do:
- **Do** read every color from the CSS variables so extension themes recolor the window.
- **Do** mark the current thing with the pencil stroke or the 2px pink focus outline.
- **Do** put dark ink (`--on-accent`) on pink fills.
- **Do** keep leaves flat with a 1px staff-line ring and 10px radius; float only menus and the palette with shadows.
- **Do** keep motion between 120 and 240ms on cubic-bezier(0.2, 0.7, 0.2, 1) and honor reduced motion.

### Don't:
- **Don't** tile panes edge to edge with a 1px grid line everywhere; leaves sit apart on the desk.
- **Don't** fill large areas with pink beyond the status bar and the primary button.
- **Don't** set UI text in Spectral or titles in Libre Franklin.
- **Don't** hard-code desk or tab-well colors; derive them from `--bg`.

## Known drift (not canonized)
Some fallback colors are fixed literals in the build (#cca700 running-line and warning, #111 LiveShare label ink, the eight `.ls-c*` collaborator colors, Consolas mono). They are one-offs, not system tokens.
