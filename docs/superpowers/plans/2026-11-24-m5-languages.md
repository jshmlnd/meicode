# M5 — Language Intelligence, Outline, Formatter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Completions, hover, navigation, rename, fixes, problems, an outline and formatting for the owner's weekly languages, from the language servers installed on the computer.

**Architecture:** The main process finds and starts servers (`lsp.ts`), and only passes JSON-RPC messages between them and the window. The client is in the renderer (`src/renderer/lsp/`): one `Client` per server keeps open documents in sync and collects problems, and one set of Monaco providers asks every client that fits the document. Formatters that are programs (Prettier, ruff) run in the main process.

**Tech Stack:** No new runtime dependency. `vscode-languageserver-protocol` 3.18.6 (MIT) as a devDependency for its **types only** (`import type`). `diff` is installed.

**Spec:** `docs/superpowers/specs/2026-11-24-meicode-editor-design.md` (sections 3, 5, M4's permissions and M5)

## Global Constraints

- The LSP manager starts the right server per language, using the binary installed on the system. If one is missing, a notice says how to install it.
- Wired: JavaScript/TypeScript (React), Python, HTML, CSS, JSON, ESLint, Tailwind. Every other language keeps highlighting only.
- ESLint's diagnostics go to Problems and its fixes appear as code actions.
- Servers provide: completions, hover, go to definition/references, rename, code actions, signature help, diagnostics in Problems.
- Outline comes from `documentSymbol`.
- Format Document / Format on Save: the server's formatting when it offers it, otherwise the CLI formatter. A repo's own formatter config is respected.
- Every process starts in `src/main/spawn.ts`. Services are scoped per window. The renderer stays sandboxed behind one typed preload API; the content rules (CSP) do not change.
- M4's anti-goal still holds: the AI runs nothing without the owner's yes.
- Tests run headless, with no dialog on the screen. Work on branch `m5-languages`, cut from `master`, in the worktree `.superpowers/m5`.

**Departure from the spec (needs the owner's yes):** JavaScript and TypeScript use **TypeScript 7's own server** (`tsc --lsp --stdio`), not `typescript-language-server`. Measured here: the latter does not start in a project with TypeScript 7 (meicode itself is one), and its own page says TypeScript's server will replace it. The native one answered in 11 ms.

**Calls this plan makes (correct any of them):**
- **Trust, once per repo.** Language tools run code from the folder (ESLint settings, Prettier plugins, Tailwind config, a Python environment), so opening a stranger's repo must not start them. The first supported file in a new repo asks `Run language tools in <name>?` with Trust / Not now. The answer is kept in `meicode.db` and, like M4's allow-list, not for a repo that moved or was replaced. A status bar button changes it. Untrusted: highlighting only, no server, no formatter program.
- **The agent asks before it changes a file that tools run** (`eslint.config.*`, `tailwind.config.*`, Prettier config, `package.json`, `pyproject.toml`, CSS with `@plugin` or `@config`, and the like): otherwise an edit would run as code at the next keystroke. A module such a file imports is ordinary project code, like a test script, and is not asked for.
- **Monaco's built-in LSP client is not used:** it sends every open document (notes and settings too) to every server, cannot open a definition in another file, and answers no configuration requests, which ESLint needs.
- **Programs are looked for** in `<root>/node_modules/.bin`, `<root>/.venv/Scripts`, `<root>/venv/Scripts`, then `PATH`. A repo's own TypeScript is used if it is 7 or newer.
- **ESLint and Tailwind start only where the repo has them** (`node_modules/eslint`, `node_modules/tailwindcss`); elsewhere there is no notice about them.
- **Formatting order:** Prettier if the repo has it (`node_modules/prettier`) or has a Prettier config file; otherwise the server; otherwise the CLI formatter from the table (ruff for Python). That respects both "the server when it offers it" and "a repo's own formatter config". Format on Save is `editor.formatOnSave`, off at first. A failing or slow formatter (5 s) never blocks a save.
- **Rename and multi-file fixes:** files open in tabs change unsaved, so Ctrl+Z works; closed files are written to disk, and a notice names how many. A file that changed on disk meanwhile stops the rest and says so.
- **References** fill the Search side bar (like a search), because Monaco's peek box needs every file loaded. Definitions outside the opened folder say so instead of opening.
- **Problems** cover what servers report: the native TypeScript server and the web servers report open files; there is no whole-project check.
- **Schema downloads are off** for JSON (`$schema` URLs and network paths are not fetched).
- The Outline is a fourth tab of the right bar. No breadcrumbs.

**Not built (named so nobody builds them):** servers for other languages (one table row each, later), inlay hints, code lenses, semantic tokens, folding from servers, workspace symbols, call hierarchy, color pickers, import updates when a file is renamed, format selection, fix-all on save, per-language settings, installing servers from inside meicode, a whole-project check.

## Review Focus

1. **A server that is missing, crashes, hangs, floods, or answers nonsense:** typing and saving never wait for it; it restarts at most 3 times in 3 minutes; wrong ranges never damage a file. *Tests: Task 1 framing, Task 2 client, Task 3 edits.*
2. **A hostile or just cloned repo:** nothing from it runs before Trust — no server, no Prettier, no `.bin` or `venv` program, no request to a server on the network. *Tests: Task 1 e2e, Task 6 e2e.*
3. **Edits against a newer text** (typing while a rename, fix or format is on its way; a file changed on disk): the edit is dropped with a message, never applied to other text. *Tests: Task 3 `applyEdits`, Task 6.*
4. **Path and text forms:** `c%3A`, short names, `ü`, spaces, CRLF files, `😀` before the position (UTF-16), a document renamed while open. *Tests: Task 2 `uri`, Task 2 sync, Task 3.*
5. **Privacy and M4:** notes, settings and diffs reach no server; the agent's `read_problems` shows the same problems as the panel; the agent cannot get code run by editing a tool's config. *Tests: Task 2, Task 4, Task 7.*

---

## File Structure

```
src/shared/servers.ts          the table, pure rules        src/main/lsp.ts     find, start, pass messages
src/main/formatters.ts         Prettier and ruff            src/main/store.ts   + table trusted
src/renderer/lsp/
  rpc.ts        JSON-RPC         uri.ts       path ↔ file URI      convert.ts  LSP ↔ Monaco shapes
  client.ts     one server       manager.ts   which clients, trust, restarts
  edits.ts      workspace edits  providers.ts Monaco providers     problems.ts  problems store
src/renderer/editor/format.ts  Format Document, on save
src/renderer/outline/Outline.tsx
e2e/fakeServer.mjs, e2e/languages.spec.ts
```

---

### Task 1: Find, trust and start servers (main)

**Files:** Create `src/shared/servers.ts` + test, `src/main/lsp.ts` + test. Modify `src/main/store.ts` + test, `src/main/spawn.ts` + test, `src/shared/api.ts`, `src/preload/index.ts`, `src/main/ipc.ts`.

**Interfaces — Produces:**

```ts
// shared/servers.ts
export type ServerId = 'typescript' | 'python' | 'html' | 'css' | 'json' | 'eslint' | 'tailwind'
export interface ServerInfo { id: ServerId; name: string; languages: string[]; commands: string[]; args: string[]; install: string
  needs?: string            // a folder in the repo without which it is not started, e.g. 'node_modules/eslint'
  initializationOptions?: object; settings: Record<string, unknown> }   // settings by section; '' answers an empty section
export const SERVERS: readonly ServerInfo[]
export const serversFor = (language: string): ServerInfo[]
export const lspLanguage = (language: string): string    // jsx → javascriptreact, tsx → typescriptreact, else unchanged
// main/lsp.ts (pure)
export class Framer { push(chunk: Buffer): unknown[] }   // throws 'Not a language server.' on a header it cannot read
export const frame = (message: unknown): Buffer
export function findProgram(root: string, names: string[], path: string): string | null
// store.ts
trusted(repoId: number): boolean | null; setTrusted(repoId: number, on: boolean): void   // cleared by distrust()
// spawn.ts
export function spawnServer(program: string, args: string[], cwd: string): ChildProcess   // .cmd through cmd.exe /d /s /c
// api.ts MeicodeApi.lsp
trusted(): Promise<boolean | null>; trust(on: boolean): Promise<void>; onTrust(cb: (on: boolean) => void): Unsubscribe
start(id: ServerId): Promise<'running' | 'missing' | 'untrusted' | 'unneeded'>
send(id: ServerId, message: unknown): void; stop(id: ServerId): Promise<void>
onMessage(cb: (id: ServerId, message: unknown) => void): Unsubscribe; onExit(cb: (id: ServerId, code: number | null) => void): Unsubscribe
```

The table: `typescript` (javascript, jsx, typescript, tsx; `tsc`; `--lsp --stdio`; `npm install -g typescript`), `python` (python; `basedpyright-langserver`, `pyright-langserver`; `--stdio`; `npm install -g basedpyright`), `html`/`css`/`json` (html / css / json, jsonc; `vscode-<id>-language-server`; `--stdio`; `npm install -g vscode-langservers-extracted`; options `provideFormatter: true`, json also `handledSchemaProtocols: ['file']`; settings `css: {validate: true, lint: {unknownAtRules: 'ignore'}}`, `json: {validate: {enable: true}}`), `eslint` (the four JS ones; `vscode-eslint-language-server`; needs `node_modules/eslint`; same install; settings `''`: `{validate:'on', run:'onType', workingDirectory:{mode:'auto'}, nodePath:null, useFlatConfig:true, experimental:{}, options:{}, rulesCustomizations:[], problems:{shortenToSingleLine:false}, quiet:false, onIgnoredFiles:'off', format:false, codeActionOnSave:{enable:false, mode:'all'}, codeAction:{disableRuleComment:{enable:true, location:'separateLine'}, showDocumentation:{enable:true}}}`), `tailwind` (html, css, the four; `tailwindcss-language-server`; `--stdio`; needs `node_modules/tailwindcss`; `npm install -g @tailwindcss/language-server`; settings `tailwindCSS: {}`, `editor: {tabSize: 2}`).

- [ ] **Step 1: Failing tests.**
  - `Framer`: one message in three chunks (cut inside the header and inside a `ü`); two in one chunk; `Content-Type` header; an empty chunk; a 5 MB body; `Content-Length: -1`, `x`, a missing header after 64 KB, and more than 256 MB throw `Not a language server.`; invalid JSON throws. `frame('ü')` counts bytes.
  - `findProgram`: prefers `node_modules/.bin/x.cmd`, then `.venv/Scripts/x.exe`, then `PATH`; `.exe` before `.cmd`; a relative or empty `PATH` entry is ignored; a folder named `x.exe` is not a program; first name wins.
  - TypeScript: `<root>/node_modules/typescript` at 5.9 → the local `tsc` is skipped; at 7.0 → used; a global `tsc` older than 7 → `'missing'` (stub `tsc.cmd` echoing a version).
  - `spawnServer` starts a `.cmd` in a folder with a space and `&` in its name, passes bytes both ways, and `killTree` ends its child; a planted `cmd.exe`/`node.bat` in cwd does not run.
  - store: `trusted` is null, then true/false, and null again when the origin changes or the repo moved.
  - Through stub contexts: `start` is `'untrusted'` unless trusted, and then nothing was looked up in the repo; `'unneeded'` without `needs`; starting twice gives one process; a window's reload and close end its servers; `send` to a server of another window does nothing; stderr goes to Output channel `Languages`; a frame error ends the server and reports an exit.
- [ ] **Step 2:** `npx vitest run src/shared/servers.test.ts src/main/lsp.test.ts src/main/store.test.ts src/main/spawn.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Servers are killed through `ctx.disposers` and `stop`. `trust` sends `lsp:trust` to the windows of that repo; `trust(false)` ends their servers.
- [ ] **Step 4:** same → PASS; typecheck clean. **Step 5: Commit** `feat: find, trust and start language servers`

### Task 2: The client

**Files:** Create `src/renderer/lsp/{rpc,uri,client,manager,problems}.ts` + tests, `e2e/fakeServer.mjs`, `e2e/languages.spec.ts`. Modify `editor/models.ts` + test (events), `App.tsx`, `StatusBar.tsx`, `defaultCommands.ts`, `e2e/fixtures.ts` (`launch(folder, profile, env?)`).

**Interfaces — Produces:**

```ts
export class Rpc { constructor(send: (m: unknown) => void, handlers: { request(method, params): Promise<unknown>; notify(method, params): void })
  receive(m: unknown): void; request<T>(method: string, params: unknown, token?: CancellationToken): Promise<T>; notify(method, params): void; close(reason: string): void }
export const toUri = (root: string, path: string): string; export const toPath = (root: string, uri: string): string | null   // null = outside the folder
// models.ts
export type DocEvent = { type: 'open' | 'change' | 'save' | 'close'; doc: string; model: Model; changes?: IModelContentChange[] }
export function onDocEvent(cb: (e: DocEvent) => void): Unsubscribe; export const openDocs = (): { doc: string; model: Model }[]
// client.ts
export class Client { readonly info: ServerInfo; readonly capabilities: ServerCapabilities | null
  handles(doc: string): boolean; request<T>(method: string, params: object, token?): Promise<T | null>; dispose(): void }   // null on any error, after a line in Output
// manager.ts
export const clientsFor = (doc: string): Client[]; export function restartServers(): Promise<void>; export function setLspHooks(h: { applyEdit(e: WorkspaceEdit, label?: string): Promise<boolean> }): void
// problems.ts — zustand store `useProblems`: Record<ServerId, Record<path, Diagnostic[]>>; export const allProblems: () => { path: string; diagnostic: Diagnostic }[]
```

Rules: a server starts when the first document of its languages opens. Only workspace files are sent (never `:note/…`, `:settings`, a diff's base). Incremental sync from Monaco's `changes` (Monaco lists them from the end of the file, which is the order LSP wants); full text if the server asks for it. `didSave` on save; a rename is `didClose` + `didOpen`. `fs` events go to all clients as `didChangeWatchedFiles`, without `.git/` and `node_modules/`; the empty path (lost events) sends nothing. Diagnostics: pushed ones as they come; pulled ones 400 ms after open/change, after a save for every open document if `interFileDependencies`, and on `workspace/diagnostic/refresh`; a pull for an older version is dropped. Server requests answered: `workspace/configuration` (from `settings`), `workspace/workspaceFolders`, `workspace/applyEdit`, `client/registerCapability` and `unregisterCapability` (null), `window/workDoneProgress/create`, all `*/refresh` (null), `eslint/confirmESLintExecution` (4), `eslint/noConfig`, `eslint/noLibrary`, `eslint/openDoc`, `eslint/probeFailed` (`{}`), `window/showMessageRequest` (null); anything else is error -32601. `window/showMessage` errors become a toast; `logMessage` goes to Output.

- [ ] **Step 1: Failing unit tests.** `rpc`: answers out of order; an error rejects with its message; a token sends `$/cancelRequest` and resolves null at the caller; a throwing handler answers -32603; `close` rejects what waits; nonsense (`null`, no id, unknown id) is ignored. `uri`: `E:\a b\ü#.ts` both ways; `file:///e%3A/…`, `file:///E:/…`, different case → the same path; another drive, `bundled:///`, `file://server/x`, `..` → null. `client` (a scripted fake `send`): initialize once, with `rootUri` and `workspaceFolders`; documents opened before it is ready are sent after; change, save, rename and close in order; a note is never sent; pulls as in the rules; markers are set per server so two servers' problems stay apart; a problem for a closed file is kept, and shown when it opens; disposing clears its markers. `manager`: 3 restarts in 3 minutes, then a toast `<name> keeps stopping. See Output.`; a missing server's notice once per window: `<name> language features need a program. Install it with: <install>`; untrusted asks once and remembers Not now.
- [ ] **Step 2:** run → FAIL. **Step 3: Implement.** **Step 4:** run → PASS.
- [ ] **Step 5: Failing e2e** (`fakeServer.mjs` is put on `PATH` as `tsc.cmd` and friends; it logs what it receives to a file and answers from a JSON script): opening `a.ts` in an untrusted repo starts nothing until Trust; Not now → no process, and no question after a reload, until the status bar button; after Trust the server has `a.ts` and gets typed text; `note`, `settings.json` and `b.md` never reach it; a planted `node_modules/.bin/tsc.cmd` writes no marker before Trust; killing it restarts it; closing the window ends it; a missing program shows the notice; `Languages: Restart Servers` works.
- [ ] **Step 6:** Implement the trust question (`workspace.ask`, `Run language tools in <name>? They run code from this folder, such as ESLint settings and plugins. Say yes only if you trust whoever wrote it.`, buttons `Trust`, `Not now`) and the status bar button (`Languages on/off`, only where a supported document was opened). **Step 7:** unit and e2e → PASS. **Step 8: Commit** `feat: language server client`

### Task 3: Completions, hover, navigation, rename, fixes

**Files:** Create `src/renderer/lsp/{convert,edits,providers}.ts` + tests. Modify `monaco/setup.ts`, `search/SearchView.tsx`, `store.ts`, `defaultCommands.ts`, `e2e/languages.spec.ts`.

**Interfaces — Produces:**

```ts
export const toRange, toPosition, fromPosition …                      // convert.ts; completion, hover, signature, symbol, marker shapes
export function applyEdits(text: string, edits: TextEdit[]): string   // edits.ts; throws 'The edits overlap.' / 'An edit is outside the text.'
export function applyWorkspaceEdit(edit: WorkspaceEdit, versions: Map<string, number>): Promise<boolean>
export function registerProviders(): void
export function showMatches(title: string, matches: SearchMatch[]): void   // SearchView
```

- [ ] **Step 1: Failing unit tests.** `convert` on real answers recorded from the probes (TypeScript, pyright, css, html, json, eslint, tailwind: save them as fixtures). `applyEdits`: several edits in any order, same-place inserts keep their order, CRLF text given LF positions, after `😀`, overlap and out-of-range throw and change nothing. `applyWorkspaceEdit`: `changes` and `documentChanges`; an open document's newer version → `false` and nothing changed anywhere; a closed file that changed since it was read → stops before writing it and names it; create/rename/delete operations and files outside the folder → refused; counts in the toast `Changed 3 files. 2 that were not open are saved.`
  Providers: results of two clients are merged (completions, hovers, actions); a client that errors or times out (3 s) does not hide the other's; `resolveCompletionItem` adds documentation and imports; a cancelled token returns nothing.
- [ ] **Step 2:** run → FAIL. **Step 3: Implement.** One provider per feature for `'*'`, asking `clientsFor(docFor(model.uri))`. Completion edits that Monaco applies itself go through its own shapes; code actions are one Monaco command that resolves, applies and runs the server's command. `registerEditorOpener` opens workspace files with `open(…, at)` and says `This is outside the opened folder.` otherwise. Markdown from servers is untrusted (`isTrusted: false`, no HTML).
- [ ] **Step 4: Failing e2e** (fake server): a completion with an auto import; hover text; F12 to another file puts the cursor there, outside the folder says so; Shift+F12 fills Search; F2 renames in an open and a closed file, Ctrl+Z takes the open one back; a quick fix through `workspace/applyEdit`; a fix that arrives after more typing is dropped with `The file changed meanwhile. Try again.`; signature help.
- [ ] **Step 5:** → PASS. **Step 6: Commit** `feat: completions, navigation, rename and fixes`

### Task 4: Problems

**Files:** Modify `panel/ProblemsView.tsx`, `panel/Panel.tsx` (count in the tab), `StatusBar.tsx` (errors and warnings, opens Problems), `renderer/agent/tools.ts` + test. e2e.

- [ ] **Step 1: Failing tests.** `read_problems` lists `allProblems()` (path, line, severity, source, message), closed files too, 200 at most. e2e: errors and warnings grouped by file with counts; clicking one puts the cursor there; fixing the text removes it; closing the file keeps pushed problems and drops pulled ones; stopping trust clears all; keyboard reachable.
- [ ] **Step 2:** → FAIL. **Step 3: Implement** with the Search view's row styles. **Step 4:** → PASS. **Step 5: Commit** `feat: Problems`

### Task 5: Outline

**Files:** Create `src/renderer/outline/Outline.tsx`, `outline.ts` + test. Modify `store.ts` (`RightTab` + `'outline'`), `RightBar.tsx`, `defaultCommands.ts` (`View: Show Outline`). e2e.

**Produces:** `export function toNodes(symbols: DocumentSymbol[] | SymbolInformation[]): TreeNode[]` (ids are index paths, `0/2/1`; `SymbolInformation` is nested by `containerName`).

- [ ] **Step 1: Failing tests.** `toNodes` for the recorded TypeScript (flat kinds), pyright (nested) and html (`SymbolInformation`) answers; 5000 symbols in under 100 ms. e2e: shows the active file's symbols; click and Enter put the cursor on the name; editing updates it; a language without a server says `No outline for this file.`; switching tabs keeps what was expanded.
- [ ] **Step 2:** → FAIL. **Step 3: Implement** with the existing `Tree`; it asks 500 ms after a change and when a client becomes ready. **Step 4:** → PASS. **Step 5: Commit** `feat: Outline`

### Task 6: Formatting

**Files:** Create `src/main/formatters.ts` + test, `src/renderer/editor/format.ts` + test. Modify `settings.ts` + test (`editor.formatOnSave`, default false), `editor/actions.ts` (`saveDoc`), `defaultCommands.ts` (`Format Document`, `Shift+Alt+F`), api, preload, ipc, e2e.

**Interfaces — Produces:**

```ts
// MeicodeApi.format
with(path: string, text: string): Promise<{ text: string } | { missing: string } | null>   // null: no program for this file here
// formatters.ts
export function formatterFor(root: string, path: string): { name: 'prettier' | 'ruff'; args: string[] } | null
// format.ts
export function formatDoc(doc: string): Promise<'formatted' | 'unchanged' | 'none'>; export function minimalEdits(before: string, after: string): IIdentifiedSingleEditOperation[]
```

Prettier files: js jsx mjs cjs ts tsx mts cts html htm css json jsonc md, when `node_modules/prettier` or one of `.prettierrc*`, `prettier.config.*` is in the file's folder or above it inside the root, or `package.json` there has a `prettier` key. `prettier --stdin-filepath <path>`; `ruff format --stdin-filename <path> -` for `py pyi`. cwd is the root, the text goes through stdin, 5 s, then the tree is killed.

- [ ] **Step 1: Failing tests.** `formatterFor` for each rule, nearest config wins nothing (only presence counts), `node_modules` inside the root only. Run through stub programs: exit 2 → the error has the program's message without color codes; output that is empty for non-empty text → refused; not trusted → null and no process; a name with a space, `ü`, `&`, `%PATH%` arrives unchanged; a hang ends after 5 s. `minimalEdits`: applying them gives `after`; a one-line change touches one line; CRLF documents. `formatDoc`: text typed meanwhile → dropped, `unchanged`. `saveDoc` with format on save: formats, then saves; a failing formatter saves the text as it is and shows why; notes and settings are not formatted.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** Order: Prettier rule → `textDocument/formatting` of the first client that offers it → ruff → `No formatter for this file.` (a missing program names its install: `npm install -D prettier`, `pip install ruff`).
- [ ] **Step 4: Failing e2e:** Shift+Alt+F with a fake server, with a fake Prettier in `node_modules/.bin`, the cursor stays on its line, one Ctrl+Z takes it back; Format on Save; a syntax error keeps the text and shows the message; untrusted runs nothing. **Step 5:** → PASS. **Step 6: Commit** `feat: Format Document and Format on Save`

### Task 7: The agent and tool settings

**Files:** Modify `src/shared/servers.ts` + test, `src/renderer/agent/{tools.ts,Chat.tsx}` + test, e2e.

**Produces:** `export function runsCode(path: string, text: string): boolean`

True for these names in any folder, any case: `eslint.config.*`, `.eslintrc*`, `tailwind.config.*`, `postcss.config.*`, `.postcssrc*`, `.prettierrc*`, `prettier.config.*`, `package.json`, `pyproject.toml`, `pyrightconfig.json`, `.npmrc`, `.yarnrc*`, `.pnpmfile.*`; everything under `.venv/` or `venv/`; and a `.css`/`.pcss` text with `@plugin` or `@config`.

- [ ] **Step 1: Failing tests.** `runsCode` for each name, `ESLINT.CONFIG.MJS`, `sub\package.json`, and not for `my-package.json`, `eslint.config.md.txt`, plain CSS. Tools: `write_file`, `edit_file` (by its resulting text) and `delete_file` of such a file ask `{ kind: 'change', path, detail }` first; `no` → `The user did not allow this change.`; there is no "always"; other files never ask. e2e: the prompt shows the path and the change, whole (same "seen to its end" rule as commands); Don't change leaves the file; Change writes it.
- [ ] **Step 2:** → FAIL. **Step 3: Implement** (the `Command` prompt of M4 takes title, text and buttons). **Step 4:** → PASS. **Step 5: Commit** `feat: the agent asks before it changes what tools run`

### Task 8: Real servers and the packaged app

- [ ] **Step 1:** `e2e/real-servers.spec.ts`, skipped unless `MEICODE_LSP_BIN` names a folder with the programs: one project with TypeScript/React, Python, HTML, CSS, JSON, ESLint 10 and Tailwind 4; asserts one diagnostic, one completion, one definition and one formatting per language where the server offers it. Run it with the servers installed in a scratch folder (never globally: that is the owner's computer).
- [ ] **Step 2:** Memory and CPU after opening this repo with all servers, and typing for a minute: note the numbers.
- [ ] **Step 3:** `npm run dist` (real `npm ci` in the worktree, and check that both `*-win32-x64` packages are in it before starting it), then the whole e2e suite against the packaged app → PASS.
- [ ] **Step 4:** Update the spec's M5 section with this plan's decisions. **Commit** `docs: M5 decisions`
- [ ] **Step 5:** Tell the owner what to install: `npm install -g typescript vscode-langservers-extracted @tailwindcss/language-server basedpyright` and `pip install ruff`.
