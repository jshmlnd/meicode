# M8 — Local History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every save keeps a version of the file, which can be browsed in a timeline, compared with the file now, and restored.

**Architecture:** The main process keeps it (`history.ts`): contents as files named by their SHA-256 in `userData/history/`, what they are versions of in `meicode.db`. It is called where meicode itself writes files (the editor's save, the agent's tools, a restore). The renderer shows the active file's versions in a tab of the right bar and compares one in the existing diff view.

**Tech Stack:** nothing new is installed. `node:sqlite`, `node:crypto` and Monaco are there.

**Spec:** `docs/superpowers/specs/2026-11-24-meicode-editor-design.md` (sections 3, 4, 5 and M8)

## Global Constraints

- Every save stores a snapshot of the file under `userData/history/`, with metadata in the database. Identical content is stored only once.
- Browse a file's versions in a timeline, diff any version against the current file, and restore.
- Retention: 30 days, or 1 GB in total, whichever comes first.
- Agent checkpoints do not depend on Local History.
- Nothing is written into the repo.
- The renderer stays sandboxed behind one typed preload API. The content rules (CSP) do not change. No process is started.
- Tests run headless. Work on branch `m8-local-history`, cut from `master`, in the worktree `.superpowers/m8`.

**Calls this plan makes (correct any of them):**
- **A save also keeps what was on disk before it,** when that is not the newest version already. So the state before your first edit, and changes made by other programs, can be brought back too.
- **Also kept:** what the agent's tools write or delete, a per-file revert of the agent's changes, and a file before it goes to the Recycle Bin. Changes made by commands, git or other programs show up as "Before" at the next save.
- **Files over 10 MB get no history,** and the timeline says so. Notes and settings.json have none.
- **Files git ignores are included,** `.env` too, in plain text in your profile folder, as they are in the repo. `Local History: Clear All…` and Delete History of a file remove them.
- **Renaming in meicode takes the history along,** for folders too. Renaming elsewhere starts a new one.
- **The timeline is a tab "History" of the right bar,** for the active file. Clicking a version opens a diff against the file as it is in the editor, which stays editable.
- **Restore writes the exact bytes back** (line endings and BOM included). It first keeps the present state, so it can be undone. A file with unsaved edits is refused: save or undo them first.
- **A deleted file comes back** by `Local History: Restore Deleted File…`, which lists files of this folder that have a history and are gone.
- **A history that fails never stops a save.** What went wrong goes to Output, once per session and reason.
- **Two meicode programs share it.** Contents are written and removed inside an SQLite write transaction (proved: 0 versions without content under load; 200,000 versions answer in 1 ms, the total in 20 ms).

**Not built (named so nobody builds them):** naming versions, comparing two versions with each other, coalescing quick saves, search in old versions, git commits in the timeline, history of unsaved edits, export, sync, compression, settings for the limits, following renames made elsewhere.

## Review Focus

1. **The save itself:** the disk is full, the database is damaged or locked, the history folder is read-only or gone, the file is huge. The file is saved, quickly, and the problem is told once. *Tests: Task 1, 2.*
2. **Which file it is:** other spelling or case, a subfolder window, a link or junction, a name with `%` or `_`, two files whose names begin alike (`src`, `src2`), a rename onto an old name. No version of one file shows for another. *Tests: Task 1.*
3. **Cleaning up:** old and too much, content shared by several versions, contents without a version after a crash, a version without content, a clock that was set back. Nothing that is still listed is removed. *Tests: Task 1.*
4. **Restoring while things change:** unsaved edits, the file changed on disk meanwhile, deleted, now a folder, open in two windows or a split, binary, a version that was cleaned up since the list was read. Nothing typed is lost. *Tests: Task 2, 3.*
5. **What exists stays:** saves as fast as before within 20 ms for a 1 MB file, conflicts still detected, agent checkpoints and reverts unchanged, diffs unchanged. *Tests: Tasks 2, 4.*

---

## File Structure

```
src/main/history.ts             versions: keep, list, read, rename, clean up; IPC
src/main/store.ts               + table history, transaction()
src/renderer/history/           History.tsx (the tab), history.ts (actions)
src/renderer/editor/tabs.ts     diff tab of a version
e2e/history.spec.ts
```

---

### Task 1: Keeping versions (main)

**Files:** Create `src/main/history.ts`, `src/main/history.test.ts`. Modify `store.ts` + test, `paths.ts` + test.

**Interfaces — Produces:**

```ts
// paths.ts
export function realPath(abs: string): string          // as the disk spells it; for a file that is gone, its nearest existing folder's
// store.ts: table history(id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL COLLATE NOCASE, time INTEGER NOT NULL, hash TEXT NOT NULL,
//   size INTEGER NOT NULL, source TEXT NOT NULL); indexes (path, id), (hash, size), (time)
transaction<T>(run: () => T): T                        // BEGIN IMMEDIATE; rolls back on a throw
// history.ts
export type Source = 'before' | 'save' | 'agent' | 'restore'
export interface Version { id: number; time: number; size: number; source: Source }
export class History {
  constructor(o: { dir: string; store: Store; now?: () => number; days?: number; bytes?: number })
  keep(abs: string, source: Source): Promise<void>     // the file as it is on disk now; nothing for a folder, no file, over 10 MB, or the newest version's content
  list(abs: string): Version[]                         // newest first, 500 at most
  read(abs: string, id: number): Buffer                // throws 'This version is gone.'
  rename(from: string, to: string): void               // a file, or a folder with all in it
  gone(root: string): { path: string; time: number }[] // absolute paths under root with a history and no file, newest first, 200 at most
  forget(abs: string): void; clear(): void
  clean(): void }                                      // 30 days, 1 GB, contents nobody names
```

A content lies in `dir/<first two digits>/<hash>`, written to a temp name and renamed, only if it is not there. `keep` reads and hashes outside the transaction; inside it makes sure of the content and adds the row. `clean` removes rows older than 30 days, then the oldest rows until the distinct contents are under 1 GB, then contents without a row that are older than an hour; contents are removed inside the transaction that found no row for them. It runs 10 seconds after the start, and after 50 MB or 200 versions more. A time in the future counts as now.

- [ ] **Step 1: Failing tests** on temp folders. `keep`: content and row; the same content twice is one version and one file; A, B, A is three versions and two files; a folder, a missing file, 10 MB and 10 MB + 1, an empty file, binary, a file that another program holds open; a path in other case, through a junction and through `..` is the same file. `list`: newest first, only its own (`a%b`, `a_b`, `src/a` and `src2/a`, `a` and `a.b`). `read`: exact bytes; another file's id, a removed content, an id that is none → the error. `rename`: file, folder, folder whose name begins alike, only the case, onto a name that has a history (both are listed, by time). `gone`: not the files that exist, not outside the root, not `rootX`. `clean`: 29 and 31 days; total over the limit takes the oldest first and keeps shared contents; contents without rows older than an hour go, newer stay; a clock set back; nothing else in the folder is touched; a content that cannot be removed does not stop the rest. `forget`, `clear`. A dir that cannot be made, a damaged content and a full disk (a file in place of the folder) throw, and the next call works. Two instances on one database and folder, `keep` and `clean` against each other: every listed version can be read. 20,000 versions: `list` under 20 ms.
- [ ] **Step 2:** `npx vitest run src/main/history.test.ts` → FAIL. **Step 3: Implement.** **Step 4:** → PASS. **Step 5: Commit** `feat: versions of files`

### Task 2: Every save, and the API

**Files:** Modify `ipc.ts`, `agent.ts`, `api.ts`, preload, `history.ts` (IPC), `e2e/history.spec.ts` (new).

**Interfaces — Produces:**

```ts
// MeicodeApi.history
list(path: string): Promise<{ versions: Version[]; tooLarge: boolean }>
content(path: string, id: number): Promise<FileContent>
restore(path: string, id: number): Promise<void>       // throws if the path is a folder now
forget(path: string): Promise<void>; clear(): Promise<void>
gone(): Promise<{ path: string; time: number }[]>      // workspace-relative
onChange(cb: () => void): Unsubscribe
// history.ts
export async function noteBefore(ctx, abs): Promise<void>; export async function noteAfter(ctx, abs, source): Promise<void>   // never throw
```

Called in `fs:write` (before, then `save`), `agent:write`, `agent:edit` (before, then `agent`), `agent:remove`, `agent:revert` (before, then `restore`), `fs:trash` (before), `fs:rename`. Paths go through the same checks as the file API: inside the workspace only. A restore makes missing folders.

- [ ] **Step 1: Failing e2e.** Typing and saving twice gives Before, Saved, Saved; a file changed by another program in between is there as Before; the agent's edit (fake model) and its revert; trash; rename of a file and of its folder takes it along; a subfolder window and the repo's own window see the same; notes and settings have none; a path outside (`../x`, `C:/x`, another drive) is refused by every call; another window hears of a change. With a file in place of `userData/history`, and with a damaged database, saving works and Output says why once. A conflict on save is still found. Saving 1 MB takes at most 20 ms longer than before (10 saves, median, against the same build with the calls stubbed).
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** **Step 4:** → PASS, with all M1 and M4 tests of saving and agent files. **Step 5: Commit** `feat: every save keeps a version`

### Task 3: The timeline, diff and restore

**Files:** Create `src/renderer/history/{History.tsx,history.ts}`. Modify `store.ts` (`RightTab` + `'history'`), `RightBar.tsx`, `tabs.ts` + test (`diff` gains `version?: { id: number; time: number }`), `TabBar.tsx` (title `a.ts (25 Nov, 14:05)`), `DiffView.tsx`, `EditorGroup.tsx`, `defaultCommands.ts` (`View: Show History`, `Local History: Restore Deleted File…`, `Local History: Clear All…`), `Explorer.tsx` (menu `Show History`), `styles.css`.

- [ ] **Step 1: Failing tests.** Tabs: key, title, document. e2e: the tab follows the active file and lists its versions by time with what they are (Saved, Before, Agent, Restored) and size; updates after a save; no file, a note, settings and a file over 10 MB say so. A click opens a diff whose right side is the live file: typing in it and saving works, and the list grows. Restore (asks) brings back the exact bytes, CRLF and BOM included, the open editor shows it, and it can be undone by restoring the version before; unsaved edits are refused; a file deleted on disk is created again with its folder; a folder in its place says so; a binary version says it cannot be shown and can be restored; a version that was cleaned up since says so and the list refreshes. Two windows and a split agree. Restore Deleted File lists only gone files of this folder and brings the newest version back. Delete History of a file and Clear All ask. Keyboard reaches every action; light theme is readable.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** **Step 4:** → PASS. **Step 5: Commit** `feat: the History tab`

### Task 4: Packaged check

- [ ] **Step 1:** Start-up time as on `master`. `npm run dist` (real `npm ci`, check both `*-win32-x64` packages first), then the whole unit and e2e suites, e2e against the packaged app → PASS.
- [ ] **Step 2:** Update the spec's M8 section with this plan's decisions. **Commit** `docs: M8 decisions`
