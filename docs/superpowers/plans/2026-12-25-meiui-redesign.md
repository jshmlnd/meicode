# MeiUI Redesign: Design and Plan

**Goal:** Meicode's interface is drawn with MeiUI components, in their Gooey variant where there is one.

**Architecture:** MeiUI components are installed as source with the shadcn CLI into `src/renderer/components/` and used unmodified. Meicode's views keep their state and logic and only swap what they render. What MeiUI cannot do yet stays on its current part, recolored.

**Sources:** https://meiui.jshmlnd.dev/ and, for the nine newer components, https://meiui.appwrite.network/ (`/r/<name>.json`).

## Global Constraints

- No components of our own. A gap is listed below and reported, not filled.
- Gooey variant always; Default only where a component has no Gooey.
- Accent `#EC4899`. Title bar `#0A0A0A`. Other surfaces are neutral dark, replacing the plum ones.
- Installed MeiUI files are not edited without the owner's yes.
- Tests and screenshots run hidden (`MEICODE_E2E`).
- Nothing is committed unless the owner asks.

## Approaches considered

1. **Use MeiUI unmodified, keep current parts for the gaps (chosen for now).** Nothing Meicode does today is lost. Some parts keep the old design until MeiUI covers them.
2. **Extend the installed copies.** Full coverage at once, but it edits MeiUI's files, and updates then need merging by hand. Asked on 2026-12-25, not answered yet.
3. **Force the unmodified components in.** Rejected: it would lose diffs, terminals and typed text.

## What maps to what

| Meicode | MeiUI | Variant |
|---|---|---|
| Title bar | Title Bar | default (no Gooey) |
| File and View menus | Menu Buttons | gooey |
| Activity bar | Activity Bar | gooey |
| Status bar | Status Bar | gooey |
| Bottom panel tabs, right bar tabs | Tabs | gooey |
| Editor split | Resizable Split Panels | gooey |
| Search field; Aa and .* | Search; Toggle Group | gooey |
| Search results, git groups, note groups | List | gooey |
| Commit message | Multi-line Text Field | default (no Gooey) |
| Buttons, one-line fields | Button, Text Input | default (no Gooey) |
| Delete file, delete note | Confirm Dialog | gooey |
| Right-click menus | Context Menu | gooey |
| Output channel | Dropdown | gooey |
| On and off settings | Switch | gooey |
| TODO items | Animated Checkbox | default (no Gooey) |
| Scrolling areas | Scrollbar | gooey |
| Icon-only buttons | Tooltip | gooey |
| Notices | Toast | no Gooey |
| Chat messages, model picker | Message, AI Model Picker | gooey |
| Tool calls and command approval | Tool-call Card | gooey |
| AI answers, note preview | Markdown | default (no Gooey) |

## Kept on the current part, and why

| Part | What the MeiUI component lacks |
|---|---|
| File tree | loading folders as they open, revealing a file, rename in place, drag to move |
| Editor tabs | tabs without its own built-in editor |
| Side, bottom and right panels | opening and closing from code (Ctrl+B, showing the terminal) |
| Prompt box | keeping the text when a send fails |
| Command palette | shortcut hints, `>` mode, creating from what is typed |
| Workflow canvas | telling which node is selected; its own undo competes with the document's |
| Terminal | MeiUI's plays scripted lines only |

## Review Focus

1. **Ctrl+B, Ctrl+J and Ctrl+Alt+B with a shell running:** the panel hides and the shell lives on. *`terminal.spec.ts`*
2. **A command waiting for approval:** the whole command is visible before Allow. *`agent.spec.ts`*
3. **Untrusted Markdown in a note or an answer:** no script, no picture is loaded, workspace links still open the file. *`notes.spec.ts`*
4. **Very many search results:** the list stays usable at the 2000-match cap. *`search.spec.ts`*
5. **Window buttons:** closing with unsaved edits still asks. *`safety.spec.ts`*

## Tasks

- [ ] **1. Install and theme.** `components.json`, `@/*` alias, the components above; tokens in `styles.css`; `look.spec.ts` asserts accent `rgb(236, 72, 153)` and title bar `rgb(10, 10, 10)`.
- [ ] **2. Shell.** Title bar, menus, activity bar, status bar, tab strips, editor split. The main process gains `window` IPC: `minimize()`, `toggleMaximize()`, `close()`, `onMaximized(cb)`.
- [ ] **3. Side views and dialogs.** Search, git, notes, explorer dialogs and menus, welcome, output.
- [ ] **4. AI and workflow.** Messages, tool cards, questions, tasks, model picker, settings, workflow side panel.
- [ ] **5. Verify.** Type check, unit tests, all e2e specs, screenshots at 1280×800, then delete CSS and code nothing uses.
