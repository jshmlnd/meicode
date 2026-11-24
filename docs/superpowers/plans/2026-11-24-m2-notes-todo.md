# M2 — Notes & TODO Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One list of notes and TODOs across every repo, in a right side bar, grouped by repository and stored outside the repos.

**Architecture:** The main process owns `userData/meicode.db` through Electron's built-in `node:sqlite`. Every window reads the whole list over IPC and refetches when any window changes it. A note is a third kind of document in the existing editor: `models.ts` already does dirty tracking, conflicts and reloads, so notes reuse it through the doc key `:note/<id>`.

**Tech Stack:** `node:sqlite`, `marked` + `dompurify` (both already installed by Monaco; added as direct devDependencies at the same versions), zjkm-ui `animated-checkbox` and `alert-dialog`. Nothing else new.

**Spec:** `docs/superpowers/specs/2026-11-24-meicode-editor-design.md` (section 5 and M2)

## Global Constraints

- Storage is `meicode.db` in Electron `userData`, never in the repo.
- One list across every repo, in two tabs (Notes and TODO) of the same right-side panel.
- Each repo is a collapsible section headed by the folder name, with an item count. Items with no repo go under "General".
- New items go under the repo that is currently open (General when no folder is open).
- The right-click menu on an item is exactly: Rename (edits the text in place), Move to repository…, Open repository, Delete.
- A repo is identified by its root path, with its origin URL as a fallback so a re-cloned repo keeps its items.
- The TODO list holds only items the owner types. No `// TODO` scanning. No sync between computers.
- All M1 constraints still hold: sandboxed renderer, one typed preload API, every process starts in `src/main/spawn.ts`.
- Work on branch `m2-notes-todo`, cut from `master`.

**Calls this plan makes (correct any of them):**
- The right bar starts open. Ctrl+Alt+B or a button at the bottom of the activity bar toggles it.
- "Clear done" is per section, only shown when the section has done items, and does not ask. Deleting a note asks; deleting a TODO does not.
- Notes save with Ctrl+S like any file, with the same unsaved dot and close prompt. No autosave.
- "Open repository" focuses the window that already has it, otherwise opens a new window, so no tabs are lost.
- "Root path" means the git top level, so opening a subfolder of a repo shows the repo's items.
- The origin fallback only applies when the recorded folder no longer exists. Two clones side by side stay two repos.
- Sections: the open repo first, then by name, General last. Empty ones are hidden. Items are oldest first.
- The preview toggle is per editor group, so a split can show the text beside its preview.

**Not built (named so nobody builds them):** preview for `.md` files, images in previews (an image path like `//server/x.png` would make Windows sign in to that server), reordering or dragging items, due dates, search inside notes, undo for deletes, merging two sections.

## Review Focus

1. **The same note open in two windows:** saving in one reloads the other if it is clean. If it has unsaved edits, they are kept and saving asks before overwriting. *Tests: Task 1 `writeNote`; Task 4 models test.*
2. **A repo that was moved, re-cloned or cloned twice,** including an origin URL with a token in it: items follow a re-clone, two live clones never share items, and the token never reaches the database. *Tests: Task 1 `repoId`; Task 2 `originId`.*
3. **A note deleted in one window while another has unsaved edits in it:** the tab and its text stay, and saving says the note was deleted. A new note never takes over that tab's id. *Tests: Task 1 id reuse; Task 4 e2e.*
4. **HTML or scripts pasted into a note:** the preview runs nothing, cannot restyle the app, cannot navigate the window, and loads nothing from anywhere. *Tests: Task 5 `renderMarkdown`.*
5. **A damaged `meicode.db`:** the editor still starts and works, the panel shows the error, and the file is left untouched. *Test: Task 3 e2e.*

---

## File Structure

```
src/shared/api.ts                  + Item, Repo, NotesList, MeicodeApi.notes
src/main/store.ts                  class Store: the database (no Electron imports)
src/main/store.test.ts
src/main/git.ts                    + originId, Git.identity
src/main/notes.ts                  registerNotesIpc: opens the Store, repo per window, broadcasts
src/main/windows.ts                setWindowOpenHandler opens http(s) links in the browser
src/renderer/store.ts              + notes, notesError, rightOpen, rightTab
src/renderer/notes/notes.ts        refreshNotes, sections
src/renderer/notes/RightBar.tsx    the Notes / TODO tabs
src/renderer/notes/ItemList.tsx    add box, sections, rows, menu
src/renderer/notes/markdown.ts     renderMarkdown
src/renderer/notes/NotePreview.tsx
src/renderer/ui/NameInput.tsx      moved out of Explorer.tsx
src/renderer/editor/*              the 'note' tab kind and Group.preview
e2e/notes.spec.ts
```

---

### Task 1: The database

**Files:**
- Create: `src/main/store.ts`, `src/main/store.test.ts`
- Modify: `src/shared/api.ts`

**Interfaces:**
- Produces, in `src/shared/api.ts`:

```ts
export interface Repo { id: number; name: string; path: string }
export interface Item { id: number; kind: 'todo' | 'note'; repoId: number | null; text: string; done: boolean } // text: a note's title
export interface NotesList { repos: Repo[]; current: number | null; items: Item[] } // current: the window's repo
```

- Produces, in `src/main/store.ts`:

```ts
export class Store {
  constructor(file: string)                                  // throws on a damaged file
  repoId(path: string, originId: string | null): number      // finds, adopts or adds
  list(): { repos: Repo[]; items: Item[] }
  add(kind: Item['kind'], repoId: number | null, text: string): number
  setText(id: number, text: string): void
  setDone(id: number, done: boolean): void
  move(id: number, repoId: number | null): void
  remove(id: number): void
  clearDone(repoId: number | null): void
  readNote(id: number): { text: string; stamp: string }
  writeNote(id: number, text: string, expectedStamp?: string): WriteResult
  repoPath(id: number): string
  close(): void
}
```

- [ ] **Step 1: Write the failing tests** (`tempFolder` from `./testing`; a fresh file per test)

```ts
const file = () => join(tempFolder(), 'meicode.db')

test('items survive reopening, oldest first', () => {
  const f = file()
  let s = new Store(f)
  const repo = s.repoId('E:\\code\\app', null)
  const a = s.add('todo', repo, 'first')
  const b = s.add('note', null, 'Ideas')
  s.setDone(a, true)
  s.close()
  s = new Store(f)
  expect(s.list()).toEqual({
    repos: [{ id: repo, name: 'app', path: 'E:\\code\\app' }],
    items: [
      { id: a, kind: 'todo', repoId: repo, text: 'first', done: true },
      { id: b, kind: 'note', repoId: null, text: 'Ideas', done: false }
    ]
  })
})

test('an item can be renamed, moved and removed', () => {
  const s = new Store(file())
  const repo = s.repoId('E:\\a', null)
  const id = s.add('todo', null, 'x')
  s.setText(id, '  y ')
  s.move(id, repo)
  expect(s.list().items).toEqual([{ id, kind: 'todo', repoId: repo, text: 'y', done: false }])
  expect(() => s.setText(id, '  ')).toThrow()
  expect(() => s.move(id, 999)).toThrow()
  s.remove(id)
  expect(s.list().items).toEqual([])
})

test('clearing done items touches only that section, and never notes', () => {
  const s = new Store(file())
  const repo = s.repoId('E:\\a', null)
  const gone = s.add('todo', null, 'done here')
  const open = s.add('todo', null, 'open here')
  const other = s.add('todo', repo, 'done there')
  const note = s.add('note', null, 'n')
  for (const id of [gone, other, note]) s.setDone(id, true)
  s.clearDone(null)
  expect(s.list().items.map((i) => i.id)).toEqual([open, other, note])
})

test('a note refuses to overwrite a newer version, unless told to', () => {
  const s = new Store(file())
  const id = s.add('note', null, 'n')
  const { stamp, text } = s.readNote(id)
  expect(text).toBe('')
  const second = s.writeNote(id, 'mine', stamp)
  expect(second).toEqual({ stamp: s.readNote(id).stamp })
  expect(s.writeNote(id, 'stale', stamp)).toEqual({ conflict: true })
  expect(s.readNote(id).text).toBe('mine')
  s.writeNote(id, 'forced')
  expect(s.readNote(id).text).toBe('forced')
})

test('a deleted note cannot be read or written, and its id is never given out again', () => {
  const s = new Store(file())
  const id = s.add('note', null, 'n')
  s.remove(id)
  expect(() => s.readNote(id)).toThrow('This note was deleted.')
  expect(() => s.writeNote(id, 'x')).toThrow('This note was deleted.')
  expect(s.add('note', null, 'next')).not.toBe(id)
})

test('a repo is its path, ignoring case', () => {
  const s = new Store(file())
  expect(s.repoId('e:\\CODE\\App', null)).toBe(s.repoId('E:\\code\\app', null))
})

test('a re-cloned repo keeps its items, under its new folder', () => {
  const s = new Store(file())
  const [before, after] = [tempFolder(), tempFolder()]
  const id = s.repoId(before, 'github.com/me/app')
  rmSync(before, { recursive: true })
  expect(s.repoId(after, 'github.com/me/app')).toBe(id)
  expect(s.repoPath(id)).toBe(after)
})

test('two clones that both exist are two repos; repos without an origin are never matched', () => {
  const s = new Store(file())
  expect(s.repoId(tempFolder(), 'o')).not.toBe(s.repoId(tempFolder(), 'o'))
  expect(s.repoId('Z:\\gone1', null)).not.toBe(s.repoId('Z:\\gone2', null))
})

test('an origin added later is remembered', () => {
  const s = new Store(file())
  const [before, after] = [tempFolder(), tempFolder()]
  const id = s.repoId(before, null)
  s.repoId(before, 'o')
  rmSync(before, { recursive: true })
  expect(s.repoId(after, 'o')).toBe(id)
})

test('a damaged file is reported and left alone', () => {
  const f = file()
  writeFileSync(f, 'not a database '.repeat(100))
  const before = readFileSync(f)
  expect(() => new Store(f)).toThrow('file is not a database')
  expect(readFileSync(f)).toEqual(before)
})
```

- [ ] **Step 2: Run them**

Run: `npx vitest run src/main/store.test.ts`
Expected: FAIL, `./store` cannot be found.

- [ ] **Step 3: Implement `Store`** on `DatabaseSync` (`{ timeout: 2000 }`, so a second copy of meicode waits instead of failing). Foreign keys are on by default. Schema:

```sql
CREATE TABLE IF NOT EXISTS repos (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE COLLATE NOCASE,
  origin TEXT
);
-- AUTOINCREMENT: a deleted note's id must never reach a new note, or a stale tab would save over it.
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('todo', 'note')),
  repo_id INTEGER REFERENCES repos (id),
  text TEXT NOT NULL CHECK (text <> ''),
  done INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL DEFAULT '',
  rev INTEGER NOT NULL DEFAULT 0
);
```

`add` and `setText` trim. `stamp` is `String(rev)`; each write does `rev = rev + 1`. `clearDone` compares with `repo_id IS ?` and `kind = 'todo'`. `repoId`: match by path (updating `origin` when one is given); else the newest row with the same origin whose folder is gone (`existsSync`), whose path becomes the new one; else insert. If opening fails after the file handle is created, close it before rethrowing.

- [ ] **Step 4: Run them again**

Run: `npx vitest run src/main/store.test.ts && npm run typecheck`
Expected: PASS, clean.

- [ ] **Step 5: Commit** — `git commit -m "feat: notes and TODO database"`

---

### Task 2: Which repo a window is, and the IPC

**Files:**
- Create: `src/main/notes.ts`
- Modify: `src/main/git.ts`, `src/main/git.test.ts`, `src/main/ipc.ts`, `src/shared/api.ts`, `src/preload/index.ts`, `e2e/fixtures.ts`
- Test: `e2e/notes.spec.ts`

**Interfaces:**
- Consumes: `Store` (Task 1); `handle`, `gitOf` in `ipc.ts` (export both); `allWindows`, `send`, `createWindow`.
- Produces:

```ts
// git.ts
export function originId(url: string): string | null   // '' → null
identity(): Promise<{ root: string; originId: string | null }>   // method of Git
// notes.ts
export function registerNotesIpc(): void                // called by registerIpc
// api.ts, MeicodeApi
notes: {
  list(): Promise<NotesList>
  add(kind: Item['kind'], text: string): Promise<number>   // under the window's repo
  setText(id: number, text: string): Promise<void>
  setDone(id: number, done: boolean): Promise<void>
  move(id: number, repoId: number | null): Promise<void>
  remove(id: number): Promise<void>
  clearDone(repoId: number | null): Promise<void>
  read(id: number): Promise<FileContent>
  write(id: number, text: string, expectedStamp?: string): Promise<WriteResult>
  openRepo(repoId: number): Promise<void>
  onChange(cb: () => void): Unsubscribe   // any window changed anything
}
// e2e/fixtures.ts
launch(folder?: string, profile?: string)   // a given profile is reused instead of a new one
```

- [ ] **Step 1: Write the failing unit tests** in `git.test.ts`

```ts
test('an origin is compared without sign-in details, protocol or case', () => {
  for (const url of [
    'https://github.com/Me/App.git', 'https://user:to@ken@github.com/me/app', 'git@github.com:me/app.git',
    'ssh://git@github.com/me/app/'
  ]) expect(originId(url)).toBe('github.com/me/app')
  expect(originId('')).toBe(null)
})

test('identity is the top of the repo, or the folder itself', async () => {
  const dir = tempRepo({ 'sub/a.txt': 'x' })
  const top = realpathSync.native(dir)
  expect(await open(join(dir, 'sub')).identity()).toEqual({ root: top, originId: null })
  gitIn(dir, 'remote', 'add', 'origin', 'https://token@github.com/me/app.git')
  expect(await open(dir).identity()).toEqual({ root: top, originId: 'github.com/me/app' })
  const plain = tempFolder()
  expect(await open(plain).identity()).toEqual({ root: realpathSync.native(plain), originId: null })
})
```

Run: `npx vitest run src/main/git.test.ts` — Expected: FAIL, `originId` is not exported.

- [ ] **Step 2: Implement `originId` and `Git.identity`.** `identity` reads `rev-parse --show-toplevel` (falls back to `this.root`) and `config --get remote.origin.url`, and passes the root through `realpathSync.native`. `originId`, in order: trim, lowercase, drop `scheme://`, drop everything up to the last `@` before the first `/`, turn the first `:` into `/`, drop a trailing `/` and `.git`.

Run: `npx vitest run src/main/git.test.ts` — Expected: PASS.

- [ ] **Step 3: Write the failing e2e test** in `e2e/notes.spec.ts`

```ts
test('items belong to the repo they were added in, and every window sees them', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const dir = tempRepo({ 'sub/a.txt': 'x' })
  const first = await launch(join(dir, 'sub'), profile)
  const id = await first.page.evaluate(() => window.meicode.notes.add('todo', 'from a subfolder'))
  await first.app.close()

  const { app, page } = await launch(dir, profile)
  const list = () => page.evaluate(() => window.meicode.notes.list())
  const { current, repos, items } = await list()
  expect(repos).toHaveLength(1)
  expect(items).toEqual([{ id, kind: 'todo', repoId: current, text: 'from a subfolder', done: false }])

  // Opening the repo a window already shows does not make another window.
  await page.evaluate((repo) => window.meicode.notes.openRepo(repo!), current)
  expect(app.windows()).toHaveLength(1)

  const [other] = await Promise.all([app.waitForEvent('window'), page.evaluate(() => window.meicode.workspace.newWindow())])
  await other.waitForFunction(() => 'meicode' in window)
  const told = page.evaluate(() => new Promise<void>((done) => window.meicode.notes.onChange(done)))
  await other.evaluate(() => window.meicode.notes.add('note', 'no folder here'))
  await told
  expect((await list()).items[1]).toMatchObject({ text: 'no folder here', repoId: null })
  await app.close()
})
```

Run: `npx electron-vite build && npx playwright test e2e/notes.spec.ts` — Expected: FAIL, `window.meicode.notes` is undefined.

- [ ] **Step 4: Implement `registerNotesIpc`.**
  - The `Store` is opened on first use at `join(app.getPath('userData'), 'meicode.db')`, kept only if opening worked, and closed on `app.on('will-quit')`.
  - `repoOf(ctx): Promise<number | null>` is cached per window and root like `gits` in `ipc.ts`; a failure is not cached. `null` without a folder.
  - `notes:list` awaits `repoOf` first and reads the list after, so a reply never carries a list older than the reply before it.
  - Every mutating handler sends `notes:change` to `allWindows()` when it succeeds.
  - `notes:read` returns `{ kind: 'text', text, eol: '\n', bom: false, stamp }`.
  - `notes:openRepo` focuses the window whose `repoOf` equals the id; else throws `Folder not found: <path>` unless the path is a directory; else `createWindow(path)`.

- [ ] **Step 5: Run everything**

Run: `npm run typecheck && npm test && npx electron-vite build && npx playwright test e2e/notes.spec.ts`
Expected: all PASS.

- [ ] **Step 6: Commit** — `git commit -m "feat: notes IPC, one list for every window"`

---

### Task 3: The right side bar and the TODO tab

**Files:**
- Create: `src/renderer/notes/notes.ts`, `src/renderer/notes/notes.test.ts`, `src/renderer/notes/RightBar.tsx`, `src/renderer/notes/ItemList.tsx`, `src/renderer/ui/NameInput.tsx`
- Modify: `src/renderer/store.ts`, `src/renderer/App.tsx`, `src/renderer/layout/Workbench.tsx`, `src/renderer/layout/ActivityBar.tsx`, `src/renderer/defaultCommands.ts`, `src/renderer/explorer/Explorer.tsx`, `src/renderer/ui/Icon.tsx`, `src/renderer/styles.css`
- Test: `e2e/notes.spec.ts`

**Interfaces:**
- Consumes: `MeicodeApi.notes` (Task 2); `pick` (Palette); `ContextMenu`; `errorText`; `AnimatedCheckbox` from `zjkm-ui/animated-checkbox`.
- Produces:

```ts
// store.ts, State
notes: NotesList | null; notesError: string | null
rightOpen: boolean           // true at start
rightTab: 'notes' | 'todo'   // 'todo' at start
toggleRight(): void; setRightOpen(open: boolean): void; showRight(tab: 'notes' | 'todo'): void
// notes.ts
export interface Section { repoId: number | null; name: string; path: string | null; items: Item[] }
export function sections(list: NotesList, kind: Item['kind']): Section[]
export async function refreshNotes(): Promise<void>      // on connect, on notes.onChange, and on window focus (folder or not)
// ui/NameInput.tsx
export function NameInput(p: { initial: string; wholeName?: boolean; onDone: (name: string) => void }): JSX.Element
// ItemList.tsx
export function ItemList(p: { kind: Item['kind'] }): JSX.Element
```

`NameInput` is Explorer's, moved unchanged except `wholeName`, which selects everything instead of the part before the dot.

- [ ] **Step 1: Write the failing unit test**

```ts
test('sections: the open repo first, then by name, General last, no empty ones', () => {
  const repo = (id: number, name: string) => ({ id, name, path: `E:\\${name}` })
  const todo = (id: number, repoId: number | null) => ({ id, kind: 'todo' as const, repoId, text: 't', done: false })
  const list = {
    repos: [repo(1, 'zebra'), repo(2, 'Beta'), repo(3, 'alpha'), repo(4, 'empty')],
    current: 1,
    items: [todo(1, null), todo(2, 2), todo(3, 3), todo(4, 1), todo(5, 2), { ...todo(6, 4), kind: 'note' as const }]
  }
  expect(sections(list, 'todo').map((s) => [s.name, s.items.map((i) => i.id)])).toEqual([
    ['zebra', [4]], ['alpha', [3]], ['Beta', [2, 5]], ['General', [1]]
  ])
})
```

Run: `npx vitest run src/renderer/notes` — Expected: FAIL, `./notes` cannot be found.

- [ ] **Step 2: Implement `sections` and `refreshNotes`.** A failed `list()` sets `notesError` (through `errorText`) and leaves `notes` as it was.

Run: `npx vitest run src/renderer/notes` — Expected: PASS.

- [ ] **Step 3: Write the failing e2e tests**

```ts
const bar = (page: Page) => page.getByRole('complementary', { name: 'Notes and TODO' })
const menu = async (page: Page, row: string, item: string) => {
  await bar(page).getByText(row, { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: item }).click()
}
const addTodo = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'New TODO' }).fill(text)
  await page.keyboard.press('Enter')
  await expect(bar(page).getByText(text, { exact: true })).toBeVisible()
}

test('TODO: add, tick, rename, clear done, delete', async () => {
  const dir = tempRepo({ 'a.txt': 'x' })
  const { app, page } = await launch(dir)
  await addTodo(page, 'write tests')
  await addTodo(page, 'ship v1.2 today')
  const head = bar(page).locator('summary')
  await expect(head).toContainText(`${basename(dir)} 2`)
  await bar(page).getByRole('checkbox', { name: 'write tests' }).check()
  await expect(bar(page).getByText('write tests')).toHaveCSS('text-decoration-line', 'line-through')

  await menu(page, 'ship v1.2 today', 'Rename')
  const input = bar(page).getByRole('textbox', { name: 'Name' })
  await expect(input).toBeFocused()
  await page.keyboard.type('ship it') // the whole text is selected
  await page.keyboard.press('Enter')
  await expect(bar(page).getByText('ship it', { exact: true })).toBeVisible()

  await menu(page, 'ship it', 'Rename')
  await page.keyboard.type('no')
  await page.keyboard.press('Escape')
  await expect(bar(page).getByText('ship it', { exact: true })).toBeVisible()

  await bar(page).getByRole('button', { name: 'Clear done' }).click()
  await expect(bar(page).getByText('write tests')).toBeHidden()
  await expect(bar(page).getByRole('button', { name: 'Clear done' })).toBeHidden()
  await menu(page, 'ship it', 'Delete')
  await expect(head).toHaveCount(0)
  await app.close()
})

test('TODO: move to General and back, open another repository', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const [one, two] = [tempRepo({ 'a.txt': 'x' }), tempRepo({ 'b.txt': 'x' })]
  const first = await launch(one, profile)
  await addTodo(first.page, 'mine')
  await first.app.close()
  const { app, page } = await launch(two, profile)
  await addTodo(page, 'roaming')
  await menu(page, 'roaming', 'Move to repository…')
  await page.getByRole('option', { name: 'General' }).click()
  await expect(bar(page).locator('summary').last()).toContainText('General 1')
  await menu(page, 'roaming', 'Move to repository…')
  await page.getByRole('option', { name: basename(one) }).click()
  await expect(bar(page).locator('summary')).toContainText([`${basename(one)} 2`])
  const opened = app.waitForEvent('window')
  await menu(page, 'mine', 'Open repository')
  await expect((await opened).getByRole('treeitem', { name: 'a.txt' })).toBeVisible()
  await app.close()
})

test('the right bar toggles', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await expect(bar(page)).toBeVisible()
  await page.keyboard.press('Control+Alt+b')
  await expect(bar(page)).toBeHidden()
  await page.getByRole('button', { name: 'Notes and TODO' }).click()
  await expect(bar(page)).toBeVisible()
  await app.close()
})

test('a damaged database is reported, left alone, and does not stop the editor', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const db = join(profile, 'meicode.db')
  const text = 'not a database '.repeat(100)
  writeFileSync(db, text)
  const { app, page } = await launch(tempRepo({ 'a.txt': 'hello\n' }), profile)
  await expect(bar(page)).toContainText('file is not a database')
  await page.getByRole('treeitem', { name: 'a.txt' }).click()
  await expect(page.locator('.view-lines')).toContainText('hello')
  await app.close()
  expect(readFileSync(db, 'utf8')).toBe(text)
})
```

Run: `npx electron-vite build && npx playwright test e2e/notes.spec.ts` — Expected: the new tests FAIL (no right bar).

- [ ] **Step 4: Build it.**
  - `Workbench`: a third collapsible `Panel` (id `right`, default 280px, min 200px, `preserve-pixel-size`) after `center`, wired like `bottom` (`useCollapse(rightOpen)`, `onResize` → `setRightOpen`). Change the columns layout id to `columns-2`: a saved two-panel layout does not fit three panels.
  - `RightBar`: `<aside aria-label="Notes and TODO">` with a `tablist` of Notes and TODO, styled like the bottom panel's. Both lists stay mounted; the other one is `hidden`. Works without a folder.
  - `ItemList`: a form with an input labelled `New TODO` / `New note` and placeholder `Add to <open repo's name or General>`; Enter adds and clears it, a failure keeps the text and toasts. Sections are `<details open>` with `<summary title={path}>name <kbd>count</kbd></summary>`. A TODO row is an `AnimatedCheckbox color="var(--accent)"` with the text as its children; done text is struck through and muted. The tick is drawn in `var(--on-accent)`, because the component's white fails contrast on this pink. "Clear done" sits in the section, after its items. `notesError` shows as an `.empty` paragraph. With no items, the text is `No TODOs yet.` / `No notes yet.`
  - The menu is `ContextMenu` with the four items in the spec's order. "Open repository" is left out for General items. "Move to repository…" uses `pick` with `General` and, per repo, the label `name (path)`: labels are the palette's keys, and two repos can share a name. Every call's failure toasts through `errorText`.
  - `ActivityBar`: a button at the bottom (`margin-top: auto`), label `Notes and TODO`, `aria-pressed={rightOpen}`, with a Hugeicons check-list icon added to `Icon.tsx` as `todo`.
  - Commands: `View: Toggle Notes & TODO` (Ctrl+Alt+B), `View: Show Notes`, `View: Show TODO`.

- [ ] **Step 5: Run everything.** The editor area is narrower now, so the whole M1 suite must run here.

Run: `npm run typecheck && npm test && npm run test:e2e`
Expected: all PASS. Look at `test-results/look.png`: the bar does not cover the editor.

- [ ] **Step 6: Commit** — `git commit -m "feat: right side bar with the TODO list"`

---

### Task 4: Notes in editor tabs

**Files:**
- Modify: `src/renderer/editor/tabs.ts`, `tabs.test.ts`, `models.ts`, `models.test.ts`, `actions.ts`, `TabBar.tsx`, `EditorGroup.tsx`, `src/renderer/App.tsx`, `src/renderer/scm/useScmDecorations.ts`, `src/renderer/notes/notes.ts`, `src/renderer/notes/ItemList.tsx`
- Test: `e2e/notes.spec.ts`

**Interfaces:**
- Consumes: `MeicodeApi.notes.read/write/onChange`, `ItemList`, `refreshNotes`.
- Produces:

```ts
// tabs.ts
export type Tab = ... | { kind: 'note'; id: number }
export const noteDoc = (id: number) => `:note/${id}`
export function noteId(doc: string): number | null        // null for any other document
// tabKey of a note tab is `note:${id}`; its docKey is noteDoc(id)
// actions.ts
export function closeTabs(isGone: (t: Tab) => boolean): void   // pathRemoved's loop, which now calls it
export const docName = (doc: string): string              // a note's title from the store, or 'Note' once it is gone
export function reconcile(events: FsEvent[]): void        // moved here from App.tsx; uses docName
```

- [ ] **Step 1: Write the failing unit tests**

```ts
// tabs.test.ts
test('a note tab has its own document', () => {
  const tab = { kind: 'note', id: 3 } as const
  expect([tabKey(tab), docKey(tab)]).toEqual(['note:3', ':note/3'])
  expect([noteId(':note/3'), noteId(':settings'), noteId('note/3')]).toEqual([3, null, null])
})

// models.test.ts — add to window.meicode: notes: { read: async (id) => disk[`:note/${id}`] ?? reject, write: noteWrite }
test('a note loads as Markdown, saves with its stamp, and keeps unsaved edits when another window saves it', async () => {
  disk[':note/3'] = { kind: 'text', text: '# hi\n', eol: '\n', bom: false, stamp: '0' }
  const model = await openText(':note/3')
  expect(model.getLanguageId()).toBe('markdown')
  type(model, 'x')
  expect(await m.save(':note/3')).toBe('saved')
  expect(noteWrite).toHaveBeenLastCalledWith(3, 'x# hi\n', '0')
  expect(m.isDirty(':note/3')).toBe(false)

  disk[':note/3'] = { kind: 'text', text: 'theirs\n', eol: '\n', bom: false, stamp: '8' }
  expect(await m.diskChanged(':note/3')).toBe('reload')
  expect(model.getValue()).toBe('theirs\n')

  type(model, 'mine ')
  disk[':note/3'] = { kind: 'text', text: 'theirs again\n', eol: '\n', bom: false, stamp: '9' }
  expect(await m.diskChanged(':note/3')).toBe('keep-and-warn')
  expect(await m.save(':note/3')).toBe('conflict')
  expect(await m.save(':note/3', true)).toBe('saved')
  expect(noteWrite).toHaveBeenLastCalledWith(3, 'mine theirs\n', undefined)
})
```

(`noteWrite` stores into `disk` and returns a new stamp, like `write`; the note's doc is added to the `release` list in `beforeEach`.)

Run: `npx vitest run src/renderer/editor` — Expected: FAIL, `noteId` is not exported.

- [ ] **Step 2: Implement.** `models.ts`: `read`, `language` and the write in `save` branch on `noteId(key)`. `actions.ts`: as in Interfaces. `useScmDecorations` skips every document starting with `:`. `TabBar` titles a note with `docName`; subscribe to `s.notes` so a rename shows. `EditorGroup` passes `docKey(tab)!` to `CodeView`.

Run: `npx vitest run src/renderer/editor && npm run typecheck` — Expected: PASS, clean.

- [ ] **Step 3: Write the failing e2e tests.** Add a helper `addNote(page, title)`: click the Notes tab, fill `New note`, press Enter, expect the editor tab `title` to be selected.

```ts
test('a note: create, write, rename, reopen', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'meicode-profile-'))
  const dir = tempRepo({ 'a.txt': 'x' })
  const first = await launch(dir, profile)
  await addNote(first.page, 'Ideas')
  await first.page.locator('.monaco-editor').first().click()
  await first.page.keyboard.type('remember the milk')
  await expect(first.page.getByRole('button', { name: 'Close Ideas (unsaved)' })).toBeVisible()
  await first.page.keyboard.press('Control+s')
  await expect(first.page.getByRole('button', { name: 'Close Ideas', exact: true })).toBeVisible()
  await menu(first.page, 'Ideas', 'Rename')
  await first.page.keyboard.type('Plans')
  await first.page.keyboard.press('Enter')
  await expect(first.page.getByRole('tab', { name: 'Plans' })).toBeVisible()
  expect(execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' })).toBe('')
  await first.app.close()

  const { app, page } = await launch(dir, profile)
  await page.getByRole('tab', { name: 'Notes', exact: true }).click()
  await bar(page).getByRole('button', { name: 'Plans' }).click()
  await expect(page.locator('.view-lines')).toContainText('remember the milk')
  await app.close()
})

test('deleting a note closes its clean tabs; unsaved edits in another window stay and say why they cannot save', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await addNote(page, 'Doomed')
  const [other] = await Promise.all([app.waitForEvent('window'), page.evaluate(() => window.meicode.workspace.newWindow())])
  await other.getByRole('tab', { name: 'Notes', exact: true }).click()
  await bar(other).getByRole('button', { name: 'Doomed' }).click()
  await other.locator('.monaco-editor').first().click()
  await other.keyboard.type('precious')
  await menu(page, 'Doomed', 'Delete')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Doomed' })).toBeHidden()
  await expect(bar(other).getByRole('button', { name: 'Doomed' })).toBeHidden()
  await expect(other.locator('.view-lines')).toContainText('precious')
  await other.keyboard.press('Control+s')
  await expect(other.getByText('This note was deleted.')).toBeVisible()
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0)) // close anyway
  await app.close()
})
```

Run: `npx electron-vite build && npx playwright test e2e/notes.spec.ts` — Expected: the two new tests FAIL.

- [ ] **Step 4: Implement the list side.** A note row is a button that opens `{ kind: 'note', id }`; adding a note opens it. Rename sets its title. Delete asks with `AlertDialog` (title `Delete "<title>"?`, description `It cannot be restored.`, plus `It has unsaved changes, which will be lost.` when dirty), then `closeTabs` for that note. `refreshNotes`, after a successful list, closes clean tabs of notes that are gone and calls `diskChanged` for the open ones through `reconcile([{ type: 'change', path: noteDoc(id) }])`. Dirty tabs of deleted notes stay.

- [ ] **Step 5: Run everything**

Run: `npm run typecheck && npm test && npm run test:e2e`
Expected: all PASS.

- [ ] **Step 6: Commit** — `git commit -m "feat: notes open in editor tabs"`

---

### Task 5: Markdown preview

**Files:**
- Create: `src/renderer/notes/markdown.ts`, `src/renderer/notes/markdown.test.ts`, `src/renderer/notes/NotePreview.tsx`
- Modify: `package.json`, `src/renderer/editor/tabs.ts`, `tabs.test.ts`, `TabBar.tsx`, `EditorGroup.tsx`, `CodeView.tsx`, `src/renderer/defaultCommands.ts`, `src/renderer/ui/Icon.tsx`, `src/renderer/styles.css`, `src/main/windows.ts`
- Test: `e2e/notes.spec.ts`

**Interfaces:**
- Consumes: `getModel`, `docKey`, the `note` tab (Task 4).
- Produces:

```ts
// markdown.ts
export function renderMarkdown(text: string): string   // safe HTML
// tabs.ts
export interface Group { ...; preview?: boolean }       // notes in this group show as Markdown
export function togglePreview(s: EditorState): EditorState   // the active group
// CodeView gains the prop `hidden: boolean`
```

- [ ] **Step 1: Add the libraries:** `npm i -D marked@14.0.0 dompurify@3.4.17`

Run: `npm ls marked dompurify` — Expected: one copy of each, `deduped` under monaco-editor.

- [ ] **Step 2: Write the failing unit tests**

```ts
// markdown.test.ts — // @vitest-environment jsdom
test('Markdown, with tables and task lists', () => {
  expect(renderMarkdown('# Hi\n\n- [x] done')).toMatch(/<h1>Hi<\/h1>[\s\S]*<input[^>]*checkbox/)
  expect(renderMarkdown('|a|\n|-|\n|b|')).toContain('<td>b</td>')
})

test('pasted HTML cannot run, restyle the app or pose as it', () => {
  const html = renderMarkdown(
    '<script>x()</script><img src=x onerror="x()"><style>body{display:none}</style>' +
      '<form action="https://e.vil"><button>ok</button></form>' +
      '<div style="position:fixed" class="palette-overlay" id="root">t</div><iframe src="//e.vil"></iframe>' +
      '<table background="//e.vil/a"></table><video poster="//e.vil/b"></video>\n\n![pic](//e.vil/c.png) [l](javascript:x())'
  )
  expect(html).not.toMatch(/script|onerror|<style|style=|class=|id=|<form|<iframe|javascript:|e\.vil/i)
  expect(html).toContain('alt="pic"')
})

// tabs.test.ts
test('preview is toggled per group', () => {
  const s = splitRight(openTab(empty, 'g1', { kind: 'note', id: 1 }), 'g1')
  expect(togglePreview(s).groups.map((g) => !!g.preview)).toEqual([false, true])
  expect(togglePreview(togglePreview(s)).groups.map((g) => !!g.preview)).toEqual([false, false])
})
```

Run: `npx vitest run src/renderer/notes src/renderer/editor/tabs.test.ts` — Expected: FAIL, `./markdown` and `togglePreview` are missing.

- [ ] **Step 3: Implement.** `renderMarkdown` is `marked.parse(text, { async: false })` through `DOMPurify.sanitize` with `USE_PROFILES: { html: true }`, `FORBID_TAGS: ['style', 'form', 'button', 'select', 'textarea']` and `FORBID_ATTR: ['style', 'class', 'id', 'name', 'src', 'srcset', 'background', 'poster']`.

Run: `npx vitest run src/renderer/notes src/renderer/editor/tabs.test.ts` — Expected: PASS.

- [ ] **Step 4: Write the failing e2e test**

```ts
test('a note previews as Markdown; its links open in the browser', async () => {
  const { app, page } = await launch(tempRepo({ 'a.txt': 'x' }))
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => void ((globalThis as { opened?: string }).opened = url)
  })
  await addNote(page, 'Links')
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.type('# Title\n\n[site](https://example.com/x) and [local](file:///C:/x)')
  await page.getByRole('button', { name: 'Toggle Markdown preview' }).click()
  const preview = page.locator('.note-preview')
  await expect(preview.getByRole('heading', { name: 'Title' })).toBeVisible()
  await expect(page.locator('.monaco-editor').first()).toBeHidden()
  await preview.getByRole('link', { name: 'site' }).click()
  const opened = () => app.evaluate(() => (globalThis as { opened?: string }).opened)
  await expect.poll(opened).toBe('https://example.com/x')
  // The sanitizer drops file links, and the main process refuses them too.
  await expect(preview.getByRole('link', { name: 'local' })).toHaveCount(0)
  await page.evaluate(() => void window.open('file:///C:/x'))
  expect(await opened()).toBe('https://example.com/x')
  expect(await page.title()).toContain('meicode')

  // Beside its text, the preview follows the typing.
  await page.getByRole('button', { name: 'Toggle Markdown preview' }).click()
  await page.getByRole('button', { name: 'Split editor right' }).click()
  await page.getByRole('button', { name: 'Toggle Markdown preview' }).last().click()
  await page.locator('.monaco-editor').first().click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('# New heading\n\n')
  await expect(preview.getByRole('heading', { name: 'New heading' })).toBeVisible()
  await app.evaluate(({ dialog }) => void (dialog.showMessageBoxSync = () => 0))
  await app.close()
})
```

Run: `npx electron-vite build && npx playwright test e2e/notes.spec.ts` — Expected: the new test FAILS (no preview button).

- [ ] **Step 5: Implement.**
  - `TabBar`: when the group's active tab is a note, a button `Toggle Markdown preview` (`aria-pressed`, a Hugeicons view icon added as `preview`) before the split button. Command `View: Toggle Markdown Preview`, with no key: Ctrl+Shift+V would take plain paste away from code.
  - `EditorGroup`: with `preview` on and a note active, `NotePreview` shows and `CodeView` stays mounted with `hidden`, so cursors and scroll positions survive. A hidden `CodeView` does not take focus.
  - `NotePreview`: reads the model through `getModel`, re-renders 150 ms after `onDidChangeContent`, scrolls in a `ThinScrollbar`, and shows `Could not open this note. <error>` on failure. A click on a link is prevented and passed to `window.open(a.href)`.
  - `windows.ts`: `setWindowOpenHandler` calls `shell.openExternal(url)` only for `http:` and `https:`, and always returns `deny`.
  - `styles.css`: `.note-preview` with readable headings, code, tables and quotes, using the existing tokens; long code scrolls inside its block.

- [ ] **Step 6: Run everything, then the packaged app**

Run: `npm run typecheck && npm test && npm run test:e2e && npm run dist`, then `npx playwright test` with `MEICODE_EXE` set to `dist/win-unpacked/meicode.exe`.
Expected: all PASS in both.

- [ ] **Step 7: Commit** — `git commit -m "feat: Markdown preview for notes"`
