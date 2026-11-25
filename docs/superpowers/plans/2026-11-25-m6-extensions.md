# M6 — Extensions (.vsix, declarative only) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install color themes, icon packs, snippets and language support from Open VSX or a .vsix file, without running any extension code.

**Architecture:** The main process talks to Open VSX, checks and unpacks packages, and hands out manifests and files (`extensions.ts`, `vsix.ts`, `openvsx.ts`). `src/shared/manifest.ts` says what of a manifest is used and what is ignored. The renderer turns the used parts into a theme for the whole window, an icon theme, Monaco snippets and Shiki grammars. Shiki's Monaco bridge is replaced by a small one of our own that can take themes and grammars at any time.

**Tech Stack:** `fflate` 0.8.3 (MIT, no dependencies, devDependency, bundled into main) to read the zip. Everything else is installed. `@shikijs/monaco` goes.

**Spec:** `docs/superpowers/specs/2026-11-24-meicode-editor-design.md` (sections 2, 3, 5 and M6)

## Global Constraints

- Open VSX is the only extension source; also a local .vsix. Never the Microsoft Marketplace.
- Only these parts of `contributes` are read: `themes`, `iconThemes`, `snippets`, `grammars`, `languages` (brackets, comments, auto-closing pairs). Every other contribution, and the extension's own code, is ignored.
- The Extensions view shows what was loaded and what was ignored. Enable, disable, uninstall, and check for updates.
- Packages are unzipped to `userData/extensions/`.
- No extension code runs: `main` and `browser` are ignored.
- The renderer stays sandboxed behind one typed preload API. The content rules (CSP) do not change, and the page still loads no file outside the app (M4).
- Every process starts in `src/main/spawn.ts` (M6 starts none).
- Tests run headless, reach no real Open VSX, and work on branch `m6-extensions`, cut from `master`, in the worktree `.superpowers/m6`.

**Calls this plan makes (correct any of them):**
- **The regex engine stays JavaScript.** WebAssembly would need looser content rules, and Shiki's JavaScript engine skips a pattern it cannot translate instead of failing. A grammar may then miss a few colors.
- **meicode's own 23 languages keep their grammars and bracket rules.** An extension adds languages (Vue, Svelte, Prisma, TOML, YAML…) and grammars that are injected into existing ones. A grammar for a built-in language is listed as ignored.
- **A theme colors the whole window,** not only the editor: side bars, tabs, status bar, terminal and AI panel follow, from the theme's own colors, with readable text enforced on buttons and the status bar. Without one, meicode looks as it does now. Light themes work.
- **The theme and icon theme are settings** (`workbench.colorTheme`, `workbench.iconTheme`), so every window follows. Choosing one in the palette (`Preferences: Color Theme…`, `Preferences: File Icon Theme…`) writes settings.json, keeping its other keys. `null` is meicode's own look.
- **Only harmless files are unpacked:** JSON, TextMate grammars and themes, snippets, SVG and other pictures, text and licenses. Programs and scripts never reach the disk.
- **Every download is checked** against the SHA-256 that Open VSX lists, capped at 100 MB (300 MB and 10,000 files unpacked).
- **Before installing,** clicking a result shows what would be loaded and what ignored. An extension with nothing usable says so.
- **Installing and enabling apply at once.** Disabling or uninstalling takes effect at once for themes, icons, snippets and file types; grammars injected into other languages stay until the window is reloaded.
- **Open VSX is contacted only** when you search, open a result, install, or press Check for Updates. Nothing is checked in the background, and nothing about you or your files is sent beyond the search text.
- **If an extension ever freezes the window,** starting meicode with `--no-extensions` loads none.

**Not built (named so nobody builds them):** icon fonts (icon packs of pictures only), product icon themes, semantic token colors, overriding built-in grammars, word patterns, indentation and on-enter rules, extension settings and commands, extension packs and dependencies (listed as ignored), localized READMEs, ratings, remote extension pictures (the content rules block them), automatic updates, pre-release channels, theme preview while choosing, syncing.

## Review Focus

1. **A hostile or broken package:** paths that climb out, reserved names, a zip bomb, a wrong hash, a huge or malformed JSON, a manifest that lies about its id. Nothing outside its folder is written, and meicode starts. *Tests: Task 1.*
2. **A broken theme, grammar, icon theme or snippet file:** the rest of the extension and the editor keep working, and Output says what was wrong. One bad grammar must not stop the next (it does in Shiki: proved). *Tests: Tasks 3, 4, 5.*
3. **Unreadable themes:** missing colors, half-transparent ones, light themes, high contrast. Text stays readable and the AI panel, dialogs and terminal follow. *Tests: Task 3.*
4. **No internet, slow, or an Open VSX error; two windows; an update while in use:** clear message, no half-installed extension, every window agrees. *Tests: Tasks 1, 2.*
5. **What exists keeps its look and speed:** highlighting of the 23 languages, bracket colors and start-up time are as before without extensions. *Tests: Task 3 (recorded tokens), Task 6.*

---

## File Structure

```
src/shared/jsonc.ts, manifest.ts   parsing, what is used and ignored
src/main/vsix.ts                   read and unpack a package   src/main/openvsx.ts   search, detail, download
src/main/extensions.ts             installed list, enable, update, files, IPC
src/renderer/monaco/tokens.ts      Shiki → Monaco, themes and languages at any time
src/renderer/extensions/
  load.ts      what is enabled, applied      theme.ts    theme → window, Monaco, terminal
  iconTheme.ts snippets.ts languages.ts plist.ts         ExtensionsView.tsx
e2e/extensions.spec.ts, e2e/fakeOpenVsx.ts
```

---

### Task 1: Packages (main)

**Files:** Create `src/shared/jsonc.ts`, `src/shared/manifest.ts`, `src/main/vsix.ts`, `src/main/openvsx.ts`, `src/main/extensions.ts` + tests. Modify `src/main/store.ts` + test (`disabled_extensions(id TEXT PRIMARY KEY)`), `src/shared/api.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/index.ts` (`--no-extensions`).

**Interfaces — Produces:**

```ts
// jsonc.ts
export function parseJsonc(text: string): unknown          // comments, trailing commas, BOM; throws like JSON.parse
// manifest.ts
export interface Contributions {
  themes: { label: string; uiTheme: 'vs' | 'vs-dark' | 'hc-black' | 'hc-light'; path: string }[]
  iconThemes: { id: string; label: string; path: string }[]
  snippets: { language: string; path: string }[]
  grammars: { language?: string; scopeName: string; path: string; injectTo?: string[]; embeddedLanguages?: Record<string, string> }[]
  languages: { id: string; extensions: string[]; filenames: string[]; configuration?: string }[] }
export interface Manifest { id: string; version: string; name: string; description: string; license?: string; uses: Contributions; loaded: string[]; ignored: string[] }
export function readManifest(json: unknown, nls?: unknown): Manifest     // throws 'Not an extension.'
export const ownLanguage = (id: string): string                          // javascriptreact → jsx, typescriptreact → tsx, else unchanged
export function safePath(path: string): string | null                    // './a/b' → 'a/b'; null for anything that leaves, or a name Windows reserves
// vsix.ts
export function unpack(bytes: Uint8Array): { manifest: Manifest; files: Map<string, Uint8Array> }   // only harmless files
// openvsx.ts
export class OpenVsx { constructor(fetch: typeof globalThis.fetch, base: string)
  search(text: string): Promise<Found[]>; detail(id: string): Promise<{ found: Found; manifest: Manifest }>; latest(id: string): Promise<string>
  download(id: string): Promise<Uint8Array> }
export interface Found { id: string; name: string; description: string; version: string; downloads: number }
// api.ts MeicodeApi.extensions
list(): Promise<(Manifest & { enabled: boolean })[]>; search(text): Promise<Found[]>; detail(id): Promise<{ found: Found; manifest: Manifest }>
install(id): Promise<void>; installFile(): Promise<void>; uninstall(id): Promise<void>; setEnabled(id, on): Promise<void>
updates(): Promise<Record<string, string>>       // id → newer version
file(id, path): Promise<string>                  // text, at most 10 MB
picture(id, path): Promise<string>               // data: URL, at most 1 MB
onChange(cb: () => void): Unsubscribe
```

Rules: an id is `publisher.name`, both `/^[a-z0-9][a-z0-9-]*$/i`, compared without case; a version is `/^[\w.+-]+$/`. Folder `userData/extensions/<id>-<version>` in lower case, unpacked into a temp folder beside it and renamed; then older versions of the same id go. Harmless: `.json .jsonc .tmlanguage .tmtheme .plist .code-snippets .svg .png .jpg .jpeg .gif .webp .md .txt` and names without an extension that start with `license`, `licence`, `notice`, `readme`. Base `https://open-vsx.org`; a redirect may go to any `https` host, because the hash is checked. Pictures: svg, png, jpg, gif, webp only. A folder whose `package.json` is broken is listed by name with `loaded: []` and `ignored: ['It is damaged.']`.

`loaded` lines: `2 color themes: Dracula, Dracula Soft`, `1 icon theme: …`, `snippets for javascript, jsx`, `languages: Vue, …`, `grammars for vue`, `grammars inside typescript…`. `ignored` lines: every other key of `contributes` by name, `its program` for `main`/`browser`, `other extensions it needs` for `extensionPack`/`extensionDependencies`, `grammar for python (built in)`, and entries with an unsafe or missing path.

- [ ] **Step 1: Failing tests.**
  - `parseJsonc`: `//` and `/* */` outside and inside strings, escaped quotes, trailing commas in objects and arrays (also before a comment), BOM, `"//": ","` kept, 2 MB in under 200 ms, broken text throws.
  - `readManifest`: each manifest recorded from Open VSX (Dracula, Material Icon Theme, ES7 snippets, Volar, Svelte, Prisma, Catppuccin, One Dark Pro, TOML, YAML, Go, Python: reduced to what is read and saved as fixtures); `%key%` names from nls; wrong types everywhere are dropped, not thrown; a missing publisher or name throws; `javascriptreact` becomes `jsx`; 10,000 entries are cut to 500 per kind.
  - `safePath`: `./a`, `a\b` → `a/b`; null for `../a`, `/a`, `C:/a`, `a/../../b`, `a:b`, `con`, `NUL.json`, `a./b`, `a /b`, empty, 300 characters.
  - `unpack` (zips made with `fflate.zipSync`): takes only harmless files under `extension/`; drops `.js`, `.exe`, `.node`, `.cmd`, `.html`; a climbing path throws nothing and writes nothing; 10,001 files, 300 MB declared, a directory entry named like a file, two names that differ in case, no `package.json`, not a zip → an error, or the last one wins where said.
  - `OpenVsx` with a stub fetch: the query is encoded; results without an id or download are left out; a wrong hash, a missing hash, a body over 100 MB (cut while streaming), status 404/429/500, a timeout (30 s), HTML instead of JSON → a short message naming Open VSX; only `http(s)` hosts.
  - `extensions.ts` on a temp folder: install, list, update (old version gone), disable survives a restart, uninstall; a failed install leaves nothing; `file` and `picture` refuse paths that leave the extension, links, files of another extension, too large; two installs of one id at once end with one; an id from the server that differs from the package's is refused: `This package is x.y, not a.b.`
- [ ] **Step 2:** `npx vitest run src/shared src/main` → FAIL on the new ones. **Step 3: Implement.** `MEICODE_OPENVSX` replaces the base only together with `MEICODE_E2E`. Changes are sent to all windows. **Step 4:** → PASS. **Step 5: Commit** `feat: extension packages from Open VSX`

### Task 2: The Extensions view

**Files:** Create `src/renderer/extensions/ExtensionsView.tsx`, `e2e/fakeOpenVsx.ts`, `e2e/extensions.spec.ts`. Modify `store.ts` (`SideView` + `'extensions'`), `ActivityBar.tsx`, `Workbench.tsx`, `ui/Icon.tsx`, `defaultCommands.ts` (`View: Show Extensions`, `Ctrl+Shift+X`; `Extensions: Install from VSIX…`), `styles.css`. It works without a folder open.

**Produces (e2e):** `fakeOpenVsx(...extensions: { manifest: object; files?: Record<string, string> }[]): Promise<{ url; requests: string[]; close(): void }>`

- [ ] **Step 1: Failing e2e.** Searching (Enter) lists name, publisher and description; opening a result shows Loads and Ignores, then Install; after it the Installed list has it, in a second window too; Disable/Enable, Uninstall (asks), Check for Updates → Update. No internet, a wrong hash and an extension with nothing usable say so, and nothing is installed. `Install from VSIX…` with a stubbed dialog; cancelling does nothing. Before any search or button, the fake got no request. `--no-extensions` lists none and says why.
- [ ] **Step 2:** → FAIL. **Step 3: Implement** with the Search view's row styles, `AlertDialog` for Uninstall, a busy state per row. **Step 4:** unit and e2e → PASS. **Step 5: Commit** `feat: the Extensions view`

### Task 3: Color themes

**Files:** Create `src/renderer/monaco/tokens.ts`, `src/renderer/extensions/{load.ts,theme.ts,plist.ts}` + tests. Modify `monaco/setup.ts` (drop `@shikijs/monaco`), `settings.ts` + test, `api.ts` (`settings.set`), `ipc.ts`, `panel/TerminalView.tsx`, `agent/agent.css`, `styles.css`, `defaultCommands.ts`, `package.json`, e2e.

**Interfaces — Produces:**

```ts
// tokens.ts
export function connectTokens(highlighter: HighlighterCore): void       // an encoded tokens provider per loaded language
export function addLanguage(id: string): void; export function useTheme(name: string): void
// plist.ts
export function parsePlist(xml: string): unknown                       // by DOMParser; throws 'Not a property list.'
// theme.ts
export interface Theme { name: string; type: 'light' | 'dark'; colors: Record<string, string>; tokenColors: { scope?: string[]; settings: { foreground?: string; fontStyle?: string } }[] }
export function readTheme(read: (path: string) => Promise<string>, path: string, uiTheme: string): Promise<Theme>   // follows "include" and tokenColors files, at most 5 deep
export function windowColors(theme: Theme): Record<string, string>     // CSS variable → color
export function contrast(a: string, b: string): number
export async function applyTheme(theme: Theme | null): Promise<void>
// load.ts
export function connectExtensions(): () => void                        // follows settings and extensions.onChange
// MeicodeApi.settings
set(key: keyof Settings, value: unknown): Promise<void>                // keeps the other keys; refuses an unreadable settings.json
```

The bridge, proved in a throwaway copy to give exactly today's colors and bracket colors: `tokenizeEncoded` returns Shiki's `tokenizeLine2` tokens with the low 8 bits (language) replaced by `monaco.languages.getEncodedLanguageId(id)`, limits 20,000 characters and 500 ms as now; on a theme change `monaco.languages.setColorMap(highlighter.setTheme(name).colorMap)`.

`windowColors`, first color that exists: `--bg` editor.background · `--bg-side` sideBar.background, editor.background · `--bg-raised` editorWidget.background, dropdown.background, input.background · `--bg-hover` list.hoverBackground · `--bg-active` list.inactiveSelectionBackground, list.activeSelectionBackground · `--border` panel.border, sideBar.border, editorGroup.border, contrastBorder · `--fg` foreground, editor.foreground · `--fg-muted` descriptionForeground, tab.inactiveForeground · `--fg-strong` list.activeSelectionForeground, editor.foreground · `--accent` button.background, focusBorder, textLink.foreground · `--accent-hover` button.hoverBackground, `--accent` · `--on-accent` button.foreground · `--accent-text` textLink.foreground, `--accent` · `--added`/`--modified`/`--deleted` gitDecoration.{added,modified,deleted}ResourceForeground. What a dark theme leaves out stays as in styles.css; a light theme's gaps come from a light table (`#ffffff`, `#f3f3f3`, `#ffffff`, `#e8e8e8`, `#e4e6f1`, `#d4d4d4`, `#333333`, `#616161`, `#000000`, `#005fb8`, `#004f99`, `#ffffff`, `#005fb8`, `#107c10`, `#0451a5`, `#c72e0f`). A color must be `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, or it counts as missing. Backgrounds lose their transparency over `--bg`. If `--on-accent` on `--accent`, `--fg` on `--bg-side` or `--accent-text` on `--bg-side` is under 4.5:1, black or white is used, whichever reads better.

- [ ] **Step 1: Failing tests.** Before the change, record the tokens (text, color, style) of one file per built-in language with the current bridge as a fixture; the new one gives the same. `readTheme`: JSON with comments, `include`, `tokenColors` as a path, `.tmTheme`, a circular include, wrong types, 5,000 rules, a missing file → Output and the part that works. `windowColors`: Dracula, One Dark Pro, Catppuccin Latte (light) and an empty theme give readable pairs; `rgb(…)`, names and nonsense are skipped; transparency is flattened. `parsePlist`: dict, array, string with entities, integers, booleans, an XML entity bomb does not expand. `settings.set`: keeps other keys, refuses broken JSON, refuses a wrong type.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** `data-theme` on the root sets `color-scheme` and the AI panel's `dark` variant; terminals take `terminal.ansi*` colors and follow live; Monaco gets the theme's valid colors with base `vs`/`vs-dark`/`hc-*`, and `null` gives today's theme back.
- [ ] **Step 4: Failing e2e, then PASS:** choosing a theme colors editor, side bar, status bar, an open terminal and the AI panel, in a second window too; it survives a restart; a light theme; back to meicode's own gives the recorded look of M4's test; uninstalling the theme in use falls back and says so; a broken theme file leaves the old look and an Output line. **Step 5: Commit** `feat: color themes`

### Task 4: Icon themes

**Files:** Create `src/renderer/extensions/iconTheme.ts` + test. Modify `explorer/icons.ts`, `Explorer.tsx`, `load.ts`, `defaultCommands.ts`, e2e.

**Interfaces — Produces:** `export function readIconTheme(json: unknown, dir: string, light: boolean): IconTheme`; `export function iconFor(t: IconTheme, name: string, kind: 'file' | 'folder' | 'root', open: boolean, language: string): string | null` (a path in the extension); `fileIconUrl(name): string` and `folderIconUrl(name, open): string` in `icons.ts`, which the Explorer uses.

- [ ] **Step 1: Failing tests.** `iconFor`: exact file name before extensions, longest extension first (`d.ts` before `ts`), any case, language id (ours and VS Code's names), open folders, root folder, light overrides, missing definitions fall back to the default file or folder, font icons count as missing, definitions that lead nowhere or outside, `__proto__` as a name. A theme of 1,200 icons resolves 10,000 names in under 200 ms. e2e: choosing one changes the tree; a picture that cannot be read shows meicode's own; scrolling a large tree asks for each picture once; back to `null`.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** Pictures are loaded on first use through `extensions.picture`, kept per window, and the tree redraws once per frame as they come. **Step 4:** → PASS. **Step 5: Commit** `feat: icon themes`

### Task 5: Languages, grammars and snippets

**Files:** Create `src/renderer/extensions/{languages.ts,snippets.ts}` + tests. Modify `shared/languages.ts` + test, `load.ts`, `editor/models.ts`, `monaco/tokens.ts`, e2e.

**Interfaces — Produces:**

```ts
// shared/languages.ts
export function setExtraLanguages(list: { id: string; extensions: string[]; filenames: string[] }[]): void   // languageForPath: built-in extensions win
// languages.ts
export function readGrammar(text: string, path: string, g: Contributions['grammars'][number]): LanguageRegistration | null
export function readRules(json: unknown): languages.LanguageConfiguration   // comments, brackets, autoClosingPairs, surroundingPairs
// snippets.ts
export function readSnippets(json: unknown): { prefix: string; body: string; description: string }[]
```

- [ ] **Step 1: Failing tests.** `readGrammar`: JSON and XML; null unless `scopeName` is `/^[\w.+-]+$/`, `patterns` is an array and `repository` an object or missing (a wrong one otherwise breaks every later load in Shiki: proved); a name that clashes with a built-in becomes the scope name. Each of these, then a good grammar, which must work: no `scopeName`, a number as `scopeName`, `patterns` as text, `patterns: [null]`, `repository` as text, an injection with a broken selector, a broken regex. The shape check cannot see all of them, so every grammar is first loaded into a throwaway highlighter, and only one that loads and tokenizes a line there goes into the real one. Grammars inject into a loaded language, and include a built-in one. `readRules`: pairs as arrays and as `{open, close, notIn}`, wrong types dropped. `readSnippets`: prefix as text or list, body as text or lines, missing description, `scope`, comments, wrong types, 5,000 entries. `setExtraLanguages`: `.vue`, `.d.vue`, a file name, case, a built-in extension is not taken over, removal gives plaintext again. e2e: opening a `.vue`-like file shows colors, brackets close, `Ctrl+/` comments, a snippet is offered and Tab expands it with its stops; installing while the file is open colors it; disabling makes it plain; a window with the M5 server for TypeScript is not restarted.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** Languages are registered once and stay; snippets are a completion provider per language, only for workspace files and notes as everywhere. An open document whose language changes gets it through `setModelLanguage` and, as in M5, a close and an open event. **Step 4:** → PASS. **Step 5: Commit** `feat: languages, grammars and snippets from extensions`

### Task 6: Packaged check

- [ ] **Step 1:** Start-up time and installer size against `master`, without extensions and with ten (themes, icons, languages). Start-up without any may not be slower.
- [ ] **Step 2:** `npm run dist` (real `npm ci`, check both `*-win32-x64` packages first), then the whole e2e suite against the packaged app → PASS.
- [ ] **Step 3:** Update the spec's M6 section with this plan's decisions. **Commit** `docs: M6 decisions`
- [ ] **Step 4:** Check by hand (the owner): install Dracula, Material Icon Theme, a snippet pack and Vue from the real Open VSX. Report as unchecked until they do.
