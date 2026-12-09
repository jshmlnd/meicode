# meicode — Design

Date: 2026-11-24
Status: draft, awaiting owner approval

## 1. Intent

meicode is a personal desktop code editor that replaces VS Code for its owner's daily work. It is built for one person and shaped around how they work. It is not a product for other people to customize.

**Why it exists.** The owner codes in VS Code today. What VS Code lacks is a **Notes** tab, a **TODO list**, and a **Workflow** tab. Those three are the reason meicode exists. Everything else matches what the owner already relies on in VS Code, so nothing has to be relearned.

**Who uses it.**
- The owner, every day.
- LiveShare guests: the owner's brother, thesis partner and friends. All of them run meicode too.

**What success looks like.** The owner uses meicode instead of VS Code across their repos, and the Notes, TODO and Workflow tabs are part of how they work.

## 2. Goals, non-goals, anti-goals

**Goals**
- A full IDE: editor, files, tabs, terminal, git, the Problems, Output and Debug Console panels, debugger, formatter, outline, local history.
- Notes, TODO and Workflow tabs, which VS Code does not have.
- A bring-your-own-key **agentic** AI that edits files and runs commands. It supports skills and ships with the ponytail and superpowers skill packs.
- Inline AI completions (ghost text as you type) on the owner's own key or local Ollama.
- Inline git blame on the current line.
- Opening a repo inside a Dev Container.
- Extensions from Open VSX: themes, icon packs, snippets and language support.
- GitHub integration and AI code review. Human PR reviews open on github.com.
- LiveShare between meicode users.
- Good support for 23 languages: JavaScript, TypeScript, PHP, Ruby, Python, Java, C#, Go, C, C++, Rust, Swift, Kotlin, Dart, SQL, R, Julia, HTML, JSON, Markdown, CSS, Lua, Bash.

**Non-goals**
- Running VS Code extension code. There is no extension host, and the `main`/`browser` entry points of a .vsix are ignored.
- The Microsoft VS Code Marketplace. Its terms only allow Microsoft's own products. Extensions come from Open VSX or a local .vsix file.
- A settings UI or a customization system for other people. Settings live in a JSON file.
- Syncing Notes and TODOs between computers.
- Scanning code for `// TODO` comments. The TODO list holds only items the owner types.
- A browser or remote-server version of the editor.
- Running the Claude Code hooks that skill packs ship with.
- **Cut by the owner (ponytail review, 2026-11-24):**
  - Generating GitHub Actions YAML from the Workflow canvas. The owner writes Actions YAML by hand.
  - Wiring all 23 language servers and every debug adapter up front. All 23 get syntax highlighting; servers and adapters are wired on demand (see M5, M9).
  - An in-editor human PR review UI. PR reviews open on github.com.
  - LiveShare terminal sharing and per-guest typing rights in v1.

**Anti-goals** (it fails if any of these happen, even if every feature works)
- The AI runs a shell command without the owner saying yes.
- API keys are stored in plain text, in a settings file, or anywhere inside a repo.
- An AI agent run can't be undone in one step.
- The LiveShare server can see code.
- The Workflow tab locks the owner out of their own repo. It warns; it only blocks steps the owner marked as required.

## 3. Constraints

- **Electron** desktop app (owner's decision). It is developed on Windows 11. Windows is the primary target, but code should avoid needless platform lock-in.
- **Repos and toolchains are native Windows.** The owner's WSL has no Linux distro, only Docker's. WSL and SSH remotes are out of scope.
- **One spawn function from M1 on.** Every child process meicode starts goes through it: shells, language servers, formatters, debug adapters, agent commands and workflow steps. In a normal window it spawns locally. In a Dev Container window (M11) it runs the command inside the container instead. File access, git, ripgrep and watching always run on Windows, because the container mounts the repo from the host disk.
- **Distribution:** everyone who uses meicode (the owner and every LiveShare guest) is on Windows. It needs a Windows installer and auto-update, because other people install it. No macOS or Linux builds.
- **Window model:** one folder per window, like VS Code; several windows can be open at once. Services (language servers, terminals, watchers) are scoped per window. No multi-root workspaces. "The repo that's currently open" means the window's folder.
- **React 19** UI.
- **zjkm-ui** (owner's own library; `npm i zjkm-ui`, or per-component through the shadcn registry). It is self-styled and doesn't need Tailwind. Use it for layout, the tree, sidebars, dialogs, toasts, comboboxes and scrollbars.
- **zjkm-ui-ai-elements** (`npm i zjkm-ui-ai-elements ai`). It needs Tailwind CSS 4, React 19 and AI SDK v6. Use it for the AI panel (Conversation, Message, Prompt Input, Tool, Plan, Checkpoint, Context, Model Selector), the Terminal styling, Commit, Test Results, and the node canvas (Canvas/Node/Edge, based on React Flow) for the Workflow tab.
- **Neither library provides** a code editor, editor tabs, split panes, a diff view or a command palette. Those come from Monaco, a resizable-panels library and `cmdk`.
- **Open VSX** is the only extension source (owner's decision).
- **Skill packs:** ponytail (MIT, © DietrichGebert) and superpowers (MIT, © Jesse Vincent) can be bundled as long as their license files ship with them.

## 4. Approaches considered

1. **Electron + Monaco, with services in Electron's main process (chosen).** The React renderer talks over IPC to the main process. The main process runs git, terminals, language servers, debug adapters and file watching. It has the fewest moving parts. Monaco provides VS Code's theme and grammar model, multi-cursor, and a built-in side-by-side diff view. That diff view serves four features at once: agent changes, code review, Local History and Source Control.
2. **A web-app UI talking to a local Node server, with Electron as a wrapper.** This would allow a browser or remote version later. It was rejected because it means more pieces for something nobody asked for.
3. **CodeMirror 6 instead of Monaco.** It's lighter and easier to restyle, but the diff view and VS Code theme/grammar compatibility would be hand-built. Extension support depends on exactly that compatibility, so it was rejected.

The owner picked approach 1.

## 5. Architecture

```
┌──────────── Renderer (React 19) ────────────┐
│ Monaco · zjkm-ui · ai-elements · cmdk        │
│ AI agent loop (AI SDK v6)                    │
└───────────────┬──────────────────────────────┘
                │ typed IPC via preload/contextBridge
┌───────────────┴──── Main process ────────────┐
│ fs + watcher · git (system git CLI)          │
│ pty (node-pty) · LSP manager · DAP manager   │
│ store (SQLite) · keys (safeStorage)          │
│ Open VSX client · GitHub client · LiveShare  │
└───┬──────────┬───────────┬───────────────────┘
    │          │           │ child processes
  shells   language     debug adapters, formatters
           servers
```

- The renderer has `contextIsolation` on and `nodeIntegration` off. All OS access goes through one typed preload API.
- **App data folder** (Electron `userData`):
  - `meicode.db`: SQLite database for Notes, TODOs, the command allow-list and Local History metadata.
  - `history/`: Local History snapshots.
  - `extensions/`: unpacked .vsix files.
  - `skills/`: skills the owner added.
  - `settings.json`: settings.
  - API keys are encrypted with `safeStorage` and stored in the database.
- **Per-repo files** under `.meicode/`:
  - `workflow.json`: the Workflow tab's flow.
  - `skills/`: skills that belong to that repo.
- **Layout** (like VS Code): an activity bar and side bar on the left (Explorer, Search, Source Control, Extensions, GitHub), editor groups in the center, a bottom panel (Problems, Output, Debug Console, Terminal), and a right side bar for the AI agent, Notes/TODO and Outline. A command palette opens with Ctrl+Shift+P.

## 6. Features, in build order

Each milestone gets its own implementation plan. Each one should leave a usable editor.

### M1 — Core
- **Editor:** Monaco editor groups with tabs and splits, a minimap, multi-cursor, and find/replace.
- **Explorer:** the zjkm-ui Tree (keyboard support built in), with create, rename, delete, move and reveal. Search across files with ripgrep (bundled through `@vscode/ripgrep`).
- **Terminal:** xterm.js + node-pty, styled to match elements' Terminal. Multiple terminals, using the owner's default shell.
- **Source Control:** uses the system `git` CLI. Stage and unstage files or hunks, commit, branch, checkout, pull, push, stash, and inline diff gutters. File diffs use Monaco's diff editor.
- **Inline blame:** faint text at the end of the cursor's line shows the author, how long ago, and the commit summary, from one `git blame --porcelain` per file, re-run on save.
- **Panels:** Problems, Output, Debug Console and Terminal. Problems is empty until M5 fills it.
- **Syntax highlighting** for all 23 languages uses TextMate grammars (vscode-textmate + vscode-oniguruma), so grammars from .vsix files in M6 plug into the same path. Ship with a dark default theme in VS Code theme format.
- **Command palette** with `cmdk`.

### M2 — Notes & TODO
- **One list across every repo**, shown in two tabs (Notes and TODO) of the same right-side panel.
- **Grouped by repository:** each repo is a collapsible section headed by the repo's name, with an item count (owner picked layout A in the mockup). Items with no repo go under "General".
- **New items** go under the repo that's currently open.
- **Right-click menu on an item:** Rename (edits the item's text in place), Move to repository…, Open repository, Delete.
- **A TODO** is a line of text with a checkbox. Done items stay crossed out in their section. "Clear done" removes them.
- **A note** is a titled Markdown page. Clicking it opens an editor tab with a Markdown preview toggle. Rename changes its title.
- **Storage:** stored in `meicode.db`, never in the repo. A repo is identified by its root path, with its origin remote URL as a fallback so a re-cloned repo keeps its items. The label shown is the folder name.

### M3 — Workflow
The flow is drawn on the node canvas and saved to `.meicode/workflow.json` (committed with the repo).
- **Branch flow:** nodes are branches or branch patterns (`feature/*`, `dev`, `main`), and edges say where work flows. The editor acts on it:
  - "Start feature" (or bugfix, and so on) branches off the right base.
  - "Finish" opens a PR into the right target. Until M7 it does a local merge instead, after a confirmation.
  - A commit made through meicode's own git actions straight onto a protected branch shows a warning.
- **Step pipeline:** steps attach to events (commit, push, merge into a branch). Steps are local only: format, lint, test, or any command. They run in a terminal inside meicode, triggered by meicode's own git actions. A failing step marked **required** stops the git action. Any other failing step only warns. No GitHub Actions YAML is generated.

### M4 — AI agent + skills
- **Providers:** anything AI SDK v6 supports, including Anthropic, OpenAI, Google, OpenRouter and Ollama (local). The owner pastes a key once per provider and picks the model in elements' Model Selector. Keys are encrypted with `safeStorage`.
- **Panel:** built from elements' Conversation, Message, Prompt Input (with file attachments), Tool, Plan, Checkpoint and Context (token use).
- **Agent tools:** read file, list/search files, edit file, create/delete file, run command, read Problems, a `todo` list (shown with elements' Plan/Queue), and `ask_user` (a question in the panel). No subagents in v1.
- **Permissions:**
  - **File edits apply immediately.** When the run ends, the owner reviews each changed file as a diff and can revert per file.
  - **Commands always ask first**, except those on the per-repo allow-list. Each command prompt has an "Always allow" button that adds the exact command to that list.
  - **Every run starts with a checkpoint,** so one click restores the working tree to how it was before the run. That includes files changed by the agent's commands, not only its file edits.
    - In a git repo, the checkpoint is a tree of all tracked and untracked files (written through a temporary index, `git add -A` + `git write-tree`) stored under a hidden ref `refs/meicode/checkpoints/<n>`. Restore puts that tree back and removes files created since. Gitignored files (`node_modules`, build output) and git state (commits, branches) are not covered. Commands that change those need a yes anyway.
    - In a folder that isn't a git repo, the checkpoint covers only files the agent's own tools touched.
- **Skills:**
  - A skill is a folder with a `SKILL.md` (frontmatter `name` and `description`, then the instructions), the same format as Claude Code.
  - **Sources:** packs bundled with the app (ponytail, superpowers), `userData/skills/`, and `<repo>/.meicode/skills/`.
  - **How they load:** the system prompt lists every skill's name and description. A `load_skill` tool pulls in a skill's full text, and its supporting files can be read on demand.
  - **"Always on" toggle per skill:** an always-on skill goes into every run's system prompt. Ponytail and superpowers' `using-superpowers` ship with it on. This replaces the packs' Claude Code hooks, which are not run.
  - **The packs ship unedited and run in reduced form.** Where a superpowers skill asks for subagents, git worktrees or its browser companion, the agent does that work inline. Those skills already describe that fallback.
  - Bundled packs keep their LICENSE files.

- **Inline completions** (ghost text, Tab to accept) use Monaco's inline completions API. They're separate from the agent but use the same providers and keys. The owner picks the model per provider (a small/fast one or local Ollama). Requests are debounced (about 300 ms after typing stops) and send the text around the cursor. On/off toggle in the status bar.

### M5 — Language intelligence, Outline, Formatter
- **Language servers:** the LSP manager starts the right server per language, using the binary installed on the system. If one is missing, a notice says how to install it.
- **Wired on demand:** M5 wires only the owner's weekly languages: JavaScript/TypeScript (React) and Python, plus HTML, CSS and JSON, which come with web work. It also wires two extra servers for web work: **ESLint** (`vscode-eslint` language server; its diagnostics go to Problems and its fixes appear as code actions) and **Tailwind CSS IntelliSense** (`@tailwindcss/language-server`). Each other language is added as one table entry when the owner first opens a project in it. Until then it has highlighting only. The table below is the reference for when a language gets wired:

| Language | Server | Formatter (when the server doesn't format) |
|---|---|---|
| JS / TS | TypeScript 7's own (`tsc --lsp --stdio`) | Prettier |
| HTML, CSS, JSON | vscode-langservers-extracted | Prettier |
| Markdown | marksman | Prettier |
| PHP | intelephense | php-cs-fixer |
| Ruby | ruby-lsp | rubocop (through ruby-lsp) |
| Python | basedpyright / pyright | ruff format |
| Java | jdtls | jdtls |
| C# | csharp-ls | csharpier |
| Go | gopls | gofmt (through gopls) |
| C / C++ | clangd | clang-format |
| Rust | rust-analyzer | rustfmt |
| Swift | sourcekit-lsp | swift-format |
| Kotlin | kotlin-lsp | ktlint |
| Dart | dart language-server | dart format |
| SQL | sqls | sql-formatter |
| R | languageserver (R package) | styler |
| Julia | LanguageServer.jl | JuliaFormatter |
| Lua | lua-language-server | stylua |
| Bash | bash-language-server | shfmt |

- **What the servers provide:** completions, hover, go to definition/references, rename, code actions, signature help, and diagnostics in Problems.
- **Outline** comes from `documentSymbol`.
- **Format Document / Format on Save:** use the server's formatting when it offers it, otherwise the CLI formatter in the table. A repo's own formatter config (`.prettierrc`, `rustfmt.toml`, and so on) is respected.

### M6 — Extensions (.vsix, declarative only)
- Search and install from the Open VSX API, or install a local .vsix. The package is unzipped to `userData/extensions/`.
- **Only these parts of `package.json` `contributes` are read:** `themes`, `iconThemes`, `snippets`, `grammars`, `languages` (language-configuration: brackets, comments, auto-closing pairs).
- Every other contribution, and the extension's own code, is ignored. The Extensions view shows what was loaded and what was ignored.
- Enable, disable, uninstall, and check for updates.
- **Decided while building (2026-11-25):**
  - Only data files are unpacked (JSON, TextMate files, snippets, pictures, text); programs never reach the disk. Every download is checked against the SHA-256 Open VSX lists.
  - Open VSX is contacted only on a search, when a result is opened, on install, and on Check for Updates.
  - A color theme colors the whole window, and text that could not be read turns black or white. The theme and icon theme are the settings `workbench.colorTheme` and `workbench.iconTheme`.
  - The 23 built-in languages keep meicode's grammars and rules. Extensions add languages, file types, and grammars inside existing ones. Grammars stay loaded until the window is reloaded.
  - Icon themes of pictures only; icon fonts are not shown. The regex engine stays Shiki's JavaScript one.
  - A grammar is tried apart before it is used. `--no-extensions` starts meicode without any.
  - Brackets inside strings are no longer colored as code, as in VS Code.

### M7 — GitHub + Code review
- **Sign-in** uses GitHub's OAuth device flow, so there's no client secret in the app. The token is encrypted with `safeStorage`.
- **Features:** clone, list PRs and issues, create a PR from the current branch, and see Actions runs. "Finish" in the Workflow tab now opens a real PR.
- **Human PR review** is not built in. Opening a PR goes to github.com in the owner's browser.
- **AI review:** "Review my changes" works on working tree changes or any branch compared with its base. It sends the diff, plus surrounding context, to the agent's model. Findings show as inline comments on lines. Each has a "Fix" button that hands the finding to the agent (same permission rules as M4).
- **Decided while building (2026-11-25):**
  - Sign-in needs the owner's own OAuth App: its Client ID is the setting `github.clientId`. It asks for the `repo` scope. The token stays in the main process and goes to GitHub's API only; redirects are refused, because Electron would take it along, and answers are never cached.
  - Only github.com and the remote `origin`. Git keeps its own sign-in for clone, pull and push.
  - Lists load when the view shows, on focus and on Refresh. "Finish" asks: open a pull request, merge here, or cancel. Without GitHub it merges as before.
  - A review sends the diffs with 25 lines of context in batches, without tools. Lock files, minified and binary files are named as not reviewed. A large one asks first. New files that git does not ignore are included.
  - Findings are plain text, listed in Source Control and shown below their lines. Fix starts an ordinary agent run with the finding quoted as data. A branch that is not checked out shows in a read-only diff, and Fix asks to switch to it.

### M8 — Local History
- Every save stores a snapshot of the file under `userData/history/`, with metadata in the database. Identical content is stored only once.
- Browse a file's versions in a timeline, diff any version against the current file, and restore.
- **Retention:** keep 30 days, or 1 GB in total, whichever comes first (builder may tune).
- **Decided while building (2026-11-25):**
  - A save also keeps what was on disk before it, when that is new. The agent's writes and deletes, per-file reverts, and files before they go to the Recycle Bin are kept too.
  - Files over 10 MB, notes and settings.json have no history. Ignored files do, `.env` too, in plain text in the profile folder.
  - The timeline is the History tab of the right bar. A version opens as a diff against the live file. Restore brings back the exact bytes, keeps the present state first, and refuses a file with unsaved edits.
  - Renames made in meicode take the history along. Deleted files come back by a command.
  - A history that fails never stops a save.

### M9 — Debugger
- Uses the Debug Adapter Protocol: breakpoints (including conditional ones), step, the call stack, variables, watch, and a Debug Console REPL.
- Launch configs are read from `.vscode/launch.json`, so existing repos work as-is.
- **Adapters are installed by the owner and wired on demand.** M9 wires js-debug (JS/TS) and debugpy (Python). Reference adapters for later: js-debug (standalone DAP server), debugpy, delve, codelldb (C/C++/Rust/Swift), netcoredbg, the Java debug server through jdtls, and Dart's debug adapter. Other languages run through the Terminal until an adapter is added.

**Decided while building M9:**
- Debugging needs the folder to be trusted. The owner sets `debug.jsDebugPath` to js-debug's `dapDebugServer.js` and installs debugpy with their own Python.
- js-debug is reached through a named pipe with a random name, never a network port. `debugServer` in a configuration is ignored.
- `preLaunchTask` and `postDebugTask` are not run. Without a launch.json, F5 debugs the active JS, TS or Python file.
- Breakpoints and watches are kept per folder on this computer. Files outside the folder are not opened from the call stack.
- Not built: compounds, tasks, browser debugging, hover and inline values, set variable, function and data breakpoints, other adapters.

### M10 — LiveShare
- **Peer-to-peer:** Yjs documents synced over WebRTC. A **signaling server** introduces the peers. It's a small Cloudflare Worker (a Durable Object per session) that only relays connection offers and never sees code.
- **Sessions:** the host clicks Share and gets a short code that dies when sharing stops. The host approves each person who joins.
- **Shared:** the host's file tree (guests can browse it), files the guests open (pulled from the host on request), live edits, named cursors and selections, and "follow" to track someone's view. Saving writes to the host's disk.
- **Not shared in v1:** search, language intelligence (completions, diagnostics), and debugging for guests. Those would need LSP and fs calls proxied over WebRTC.
- **Never shared in v1:** terminals, AI keys, the AI panel, Notes and TODO.
- **NAT traversal:** STUN plus Cloudflare's TURN service, since guests are on other networks (campus, hotspots) where STUN alone often fails. TURN only relays encrypted traffic, so "the server never sees code" still holds. The signaling Worker hands out short-lived TURN credentials.
- **Built (decisions):**
  - Yjs docs travel over WebRTC data channels in a **star around the host**; guests talk only to the host, who relays. Messages are JSON in 16 KiB parts with back-pressure. Custom text-to-Y.Text binding (no `y-monaco` / `y-webrtc`).
  - The signaling WebSocket lives in the **main** process (CSP unchanged); WebRTC lives in the renderer. A pure `Room` (`src/shared/room.ts`) runs in both the Worker's Durable Object and the tests. The Worker hands out TURN credentials, or only STUN when its secrets are missing. The Worker is in `liveshare-worker/` and is deployed by the owner.
  - Code is 8 characters (no 0/O/1/I). Limits: 8 guests, 4 waiting, name 40, signal 64 KiB, update 1 MiB, file 2 MiB. Settings `liveshare.server` (wss://, or ws:// on localhost) and `liveshare.name`.
  - A guest joins in a new window with no folder and sees only Explorer and LiveShare. `.git` is hidden and refused; every other file, `.env` included, is readable by an approved guest (the approval says so). A guest's Save saves the host's whole document. Guests cannot create, rename, delete or move.
  - Undo and redo in a shared file undo only your own typing (Yjs UndoManager). A dropped guest rejoins and is approved again. No fingerprint check.
  - Not checked here: the Worker itself and TURN across real networks.

### M11 — Dev Containers
- If a repo has `.devcontainer/devcontainer.json`, meicode offers "Reopen in Container". It uses the official Dev Containers CLI (`@devcontainers/cli`: `devcontainer up`, then `devcontainer exec`) against the owner's Docker Desktop.
- In a container window, the spawn function runs every process inside the container. Paths are translated between the Windows path and the container's workspace path (for example `/workspaces/<name>`), including file URIs that language servers and debug adapters send.
- Language servers, formatters and debug adapters must be installed inside the container (via the devcontainer's features or Dockerfile). meicode does not install them.
- Out of scope: Docker Compose multi-container setups beyond what the CLI handles, and running meicode's own UI inside the container.
- As built (M11): the CLI is the owner's own global `@devcontainers/cli` (found on the PATH beside `devcontainer.cmd`, run with node; it is not bundled). The offer is a status-bar button and the palette commands "Dev Containers: Reopen in Container / Reopen Locally". Debugging in a container is Python only; JavaScript says it is not available yet. A terminal and a workflow step in a container run through the CLI with `node` from the PATH. Closing a window ends the CLI processes on Windows; programs inside the container may keep running, and containers are never stopped.

## 7. Decisions made by the designer (not discussed with the owner)

These are calls made during design that the owner hasn't explicitly confirmed:
- Monaco with TextMate grammars, not Monaco's built-in Monarch highlighting, so .vsix grammars work.
- Notes and TODO share one panel on the right side bar. Notes are Markdown.
- A repo is identified by its path, with its origin URL as a fallback.
- The flow file lives at `.meicode/workflow.json`.
- Workflow local steps fire only from meicode's own git actions, not from `git commit` typed in a terminal.
- The command allow-list is per repo and exact-match.
- The language server and formatter table in M5.
- M5: language tools run code of the folder, so each repo is trusted once before any server or formatter starts. The agent asks before it changes a file such tools run (`eslint.config.*`, `package.json`, and the like).
- M5: Prettier formats where the repo has or configures it, then the server, then the CLI formatter. Rename and fixes change open files unsaved and closed files on disk. References are listed in Search.
- M5: the language client is meicode's own; Monaco's built-in one sends every document to every server.
- M4: the agent cannot read or write `.git`, and refuses to change a file with unsaved edits in the editor. Commands run in PowerShell without a window. Chats are not saved; checkpoints are (the newest 50 per repo).
- M4: one completion model, apart from the agent's, picked from the same list. Completions start off and never see notes or `.env` files.
- M4: the elements' own `styles.css` is not used; their colors are meicode's. `ToolInput` and `ToolOutput` are not used, because the content rules block the WebAssembly they need.
- Debug launch configs reuse `.vscode/launch.json`.
- Local History retention is 30 days or 1 GB.
- The LiveShare host approves each joiner.
- Agent checkpoints are git trees under a hidden ref, covering tracked and untracked files but not ignored files or git state. They don't depend on Local History.
- The agent gets `todo` and `ask_user` tools but no subagents. Skill packs ship unedited and fall back to inline work.
- One folder per window, no multi-root.
- LiveShare guests can browse the tree, open and save files, but get no language intelligence, search or debugging in v1.
- LiveShare uses Cloudflare TURN alongside STUN.
- Inline completions ship with M4 because they share its providers and keys. Inline blame ships with M1's Source Control. ESLint and Tailwind ship with M5. Dev Containers is M11, last.
- Dev Containers run through `@devcontainers/cli`, with path translation in the spawn function.

## 8. Left to the builder

- The resizable-panels library and the state management approach.
- The build tooling (for example electron-vite) and packaging (for example electron-builder), plus the auto-update approach.
- The exact IPC API shape and the SQLite schema.
- How TextMate grammars are wired into Monaco.
- The Yjs/WebRTC provider details and the signaling protocol.
- Test strategy per milestone.
