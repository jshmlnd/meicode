# MeiUI Redesign: Design and Plan

**Goal:** Meicode's interface is drawn with MeiUI components, never in their Gooey variant.

**Architecture:** MeiUI components are installed as source with the shadcn CLI into `src/renderer/components/`. A copy that had to change says so at its top ("Changed for meicode: …"). Meicode's views keep their state and logic and only swap what they render.

**Sources:** https://meiui.jshmlnd.dev/ and, for the nine newer components, https://meiui.appwrite.network/ (`/r/<name>.json`). The ones added on 2026-12-27 are from the first.

## Global Constraints

- No components of our own. A gap is listed below and reported, not filled.
- Never the Gooey variant (the owner's rule since 2026-12-27; until then it was always Gooey). Default, unless the table below names another.
- Accent `#EC4899`. Title bar `#0A0A0A`. Other surfaces are neutral dark, replacing the plum ones.
- Installed MeiUI files may be adapted (the owner's yes of 2026-12-27). Each changed copy says at its top what is different.
- One fluid window: panels, dialogs and tabs grow out of what opened them (`ui/morph.ts`, `ui/origin.ts`), and stand still for reduced motion.
- Use every Application UI component that has a real job here, and no others.
- Tests and screenshots run hidden (`MEICODE_E2E`).
- Nothing is committed unless the owner asks.

## Approaches considered

1. Use MeiUI unmodified and keep Meicode's own parts for the gaps. Done first, on 2026-12-25.
2. **Adapt the installed copies (chosen on 2026-12-27).** Full coverage. Updates of MeiUI need merging by hand in the changed copies.
3. Force the unmodified components in. Rejected: it would lose diffs, terminals and typed text.

## What maps to what

| Meicode | MeiUI | Variant |
|---|---|---|
| Title bar | Title Bar, with the symbol of the logo kit | command |
| File and View menus | Menu Buttons | default |
| Activity bar | Activity Bar | fill |
| Status bar | Status Bar | islands |
| Bottom panel tabs | Tabs | underline |
| Right bar tabs | Tabs | folder (the owner's choice) |
| Settings pages | Settings Panel (changed) | default |
| File tree | File Tree (changed for meicode) | lines |
| Editor tabs | Editor Tab (changed for meicode) | notch |
| Command palette, pickers | Command Palette | default |
| Keyboard shortcuts | Keyboard Shortcuts | default |
| Problems | Problems Panel | default |
| Where there is nothing yet | Empty State | stack, in gray |
| Command approval | Permission Request | default |
| The agent's tasks | Agent Plan | focus |
| How full the context is | Context Meter | default |
| Editor split | Resizable Split Panels | default |
| Search field; Aa and .* | Search; Toggle Group | default |
| Search results, note groups | List | default |
| Buttons, one-line fields | Button, Text Input | default |
| Delete file, delete note | Confirm Dialog | default |
| Right-click menus | Context Menu | default |
| Output channel | Dropdown | default |
| On and off settings | Switch | default |
| TODO items | Animated Checkbox | default |
| Scrolling areas | Scrollbar | default |
| Icon-only buttons | Tooltip | default |
| Notices | Toast | timer |
| Chat, its messages, model picker | Chat Thread (changed), Message, AI Model Picker | minimal |
| Tool calls | Tool-call Card | default |
| AI answers, note preview | Markdown | default |
| Source Control | Source Control (changed) | default |
| Commit history | Activity Timeline (changed) | default |
| Terminals | Terminal Panel (changed: it holds the real screens) | default |
| AI keys | API Key Manager (changed: a field to paste a key) | default |
| Prompt box | Message Prompt Box and Mention Menu (both changed) | default |
| What the model thinks | Thinking (changed) | default |
| Saved prompts | Prompt Library | list |
| Checkpoints | Version History | default |
| What the agent changed in a file | Diff Viewer | default |
| Workflow | Node Graph, Inspector (both changed) | default |
| TODO board | Kanban Board, Bulk Action Bar | default |
| JSON, CSV and TSV previews | JSON Viewer, Data Grid | default |
| Image files | Image Viewer (changed), Scrub Slider | single (added), fill |
| Video files | Video Player (changed) | minimal (the owner's choice) |
| Path above the editor | Breadcrumbs | default |
| Folder menu | Account Switcher (changed), Context Menu | default |
| A look at an image or video in the file tree | Peek | pop |
| Past notices | Notification Center | default |
| Tour | Onboarding Tour | default |

## Kept on the current part, and why

| Part | Why |
|---|---|
| Editable diffs in the editor | Diff Viewer only shows; these are Monaco, with its keys, search and hunk staging |
| Questions from the AI | no component asks with options and a free answer |
| Side, bottom and right panels | Resizable Split Panels cannot be opened and closed from code (Ctrl+B, showing the terminal) |

## Left out, and why

| Component | Why |
|---|---|
| Agent Runs | only one run at a time |
| File Manager, Find and Replace, App Sidebar | the Explorer, Monaco and the activity bar already do this |
| Voice Input | needs a speech-to-text service |
| Response Compare, Image Generator, Memory Manager, Artifact Canvas, Sources | the agent has nothing of the kind |
| Video Call Grid, Live Cursors, Share Dialog, Comment Thread, Avatar Group | one person works in a window |
| Calendar, Date Picker, Gantt Chart, Multi-step Wizard, Upload Queue | nothing in Meicode has dates, steps or uploads |
| Charts, Dashboard Grid, Pivot Table, Query Builder, Filter Builder, Spreadsheet, Usage Meter, Incident Status Page | no such data |
| Image Cropper, Media Timeline, Block Editor | it edits code, not media or pages |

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
