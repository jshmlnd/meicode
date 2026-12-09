import type { ProviderId } from './ai'
import type { ReviewFile } from './diff'
import type { Adapter, Launch } from './launch'
import type { Issue, NewPull, Pull, PullDraft, RepoName, RepoRef, Run } from './github'
import type { Manifest } from './manifest'
import type { ServerId } from './servers'
import type { Flow } from './workflow'

export type Unsubscribe = () => void
export type Eol = '\n' | '\r\n'
export type FileContent =
  | { kind: 'text'; text: string; eol: Eol; bom: boolean; stamp: string } // text is LF-normalized
  | { kind: 'binary' }
  | { kind: 'tooLarge'; size: number }
export interface DirEntry { name: string; path: string; isDir: boolean }      // path: workspace-relative, '/'
/** `stamp` changes whenever the file on disk does. */
export type WriteResult = { stamp: string } | { conflict: true }
/** A 'change' of path '' means events were lost: anything may have changed. */
export interface FsEvent { type: 'change' | 'add' | 'unlink'; path: string }
export interface Settings {
  'editor.fontSize': number      // default 14
  'editor.tabSize': number       // default 4
  'editor.wordWrap': 'off' | 'on' // default 'off'
  'git.blame.inline': boolean    // default true
  'terminal.shell': string | null // null = pwsh.exe if on PATH, else powershell.exe
  'editor.formatOnSave': boolean // default false
  'ai.ollama.url': string        // default 'http://localhost:11434'
  // Names from extensions; null = meicode's own.
  'workbench.colorTheme': string | null
  'workbench.iconTheme': string | null
  'github.clientId': string | null // of the owner's OAuth App; not a secret
  'debug.jsDebugPath': string | null // js-debug's src/dapDebugServer.js
  'liveshare.server': string | null  // the owner's signaling Worker: wss://…
  'liveshare.name': string | null    // shown to others; null = the Windows user name
}
export interface SearchMatch { path: string; line: number; column: number; preview: string } // 1-based
export type StatusCode = '.' | 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | '?'
export interface GitFileStatus { path: string; index: StatusCode; worktree: StatusCode; origPath?: string }
export interface GitStatus { head: string | null; branch: string | null; upstream: string | null; ahead: number; behind: number; files: GitFileStatus[] }
export interface BlameLine { line: number; sha: string; author: string; authorTime: number; summary: string } // line 1-based
export type GitResult =
  | { ok: true; output: string; warnings?: string[]; url?: string } // url: the pull request that was opened
  | { ok: false; code: 'noUpstream' | 'failed' | 'cancelled'; output: string }
/** Where an item was written. `name` is the folder's name. */
export interface Repo { id: number; name: string; path: string }
export interface Item { id: number; kind: 'todo' | 'note'; repoId: number | null; text: string; done: boolean } // text: a note's title
export interface NotesList { repos: Repo[]; current: number | null; items: Item[] } // current: the window's repo

/** A version of a file. before: as it was on disk before meicode wrote it. */
export interface Version { id: number; time: number; size: number; source: 'before' | 'save' | 'agent' | 'restore' }
export type ReviewScope = { kind: 'working' } | { kind: 'branch'; branch: string; base: string }
/** base, head: commits. Without a head: the files on disk. */
export interface ReviewDiff { base: string; head: string | null; files: ReviewFile[] }
/** path: workspace-relative */
export interface Change { path: string; status: 'added' | 'modified' | 'deleted' }
export interface Skill { name: string; description: string; source: 'bundled' | 'user' | 'repo'; alwaysOn: boolean }
export type Installed = Manifest & { enabled: boolean }
/** An extension on Open VSX. */
export interface Found { id: string; name: string; description: string; version: string; downloads: number }
export interface AiRequest {
  id: string // chosen by the page, so it can listen before it asks
  provider: ProviderId
  url: string
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
}

export interface MeicodeApi {
  workspace: { root(): Promise<string | null>; openFolder(): Promise<void>; newWindow(): Promise<void>; recent(): Promise<string[]>; open(path: string): Promise<void>
    reveal(rel: string): Promise<void>
    ask(message: string, buttons: string[]): Promise<number> } // index of the button; the last one is Cancel
  settings: { get(): Promise<Settings>; readRaw(): Promise<string>; writeRaw(text: string): Promise<void>
    set(key: keyof Settings, value: unknown): Promise<void>; onChange(cb: (s: Settings) => void): Unsubscribe }
  fs: {
    read(rel: string): Promise<FileContent>
    /** With `expectedStamp`, refuses to overwrite a file that changed since. */
    write(rel: string, text: string, eol: Eol, bom: boolean, expectedStamp?: string): Promise<WriteResult>
    readDir(rel: string): Promise<DirEntry[]>
    // These return the path as the disk spells it, whatever was typed.
    createFile(rel: string): Promise<string>; createDir(rel: string): Promise<string>
    rename(from: string, to: string): Promise<string>; trash(rel: string): Promise<void>
    onEvent(cb: (e: FsEvent[]) => void): Unsubscribe
  }
  search: { text(query: string, opts: { regex: boolean; caseSensitive: boolean }): Promise<SearchMatch[]>; files(): Promise<string[]> }
  git: {
    status(): Promise<GitStatus | null>            // null = folder is not a git repo
    show(ref: 'HEAD' | 'INDEX', rel: string): Promise<string | null> // LF-normalized; null if absent
    stage(paths: string[]): Promise<void>; unstage(paths: string[]): Promise<void>
    writeIndex(rel: string, expected: string, text: string): Promise<void>
    commit(message: string): Promise<GitResult>
    cancel(): Promise<void> // stops a running pull or push, and workflow steps
    branches(): Promise<{ name: string; current: boolean }[]>
    checkout(name: string, create: boolean): Promise<GitResult>
    pull(): Promise<GitResult>; push(setUpstream: boolean): Promise<GitResult>
    stash(action: 'push' | 'pop'): Promise<GitResult>
    blame(rel: string): Promise<BlameLine[]>
  }
  notes: {
    list(): Promise<NotesList>
    add(kind: Item['kind'], text: string): Promise<number> // under the window's repo
    setText(id: number, text: string): Promise<void>
    setDone(id: number, done: boolean): Promise<void>
    move(id: number, repoId: number | null): Promise<void>
    remove(id: number): Promise<void>
    clearDone(repoId: number | null): Promise<void>
    read(id: number): Promise<FileContent>
    write(id: number, text: string, expectedStamp?: string): Promise<WriteResult>
    openRepo(repoId: number): Promise<void>
    onChange(cb: () => void): Unsubscribe // any window changed anything
  }
  workflow: {
    /** flow: null without a file or with a broken one, which `problem` describes. editable: the window shows the repo's top folder. */
    load(): Promise<{ flow: Flow | null; problem: string | null; editable: boolean }>
    start(branch: string, base: string): Promise<GitResult>
    finish(target: string): Promise<GitResult>
    onRun(cb: (id: number) => void): Unsubscribe // steps started; they show in terminal `id`
  }
  ai: {
    providers(): Promise<{ id: ProviderId; ready: boolean }[]> // ready: it has a key, or needs none
    setKey(id: ProviderId, key: string | null): Promise<void>  // nothing ever returns a key
    fetch(req: AiRequest): Promise<{ status: number; headers: Record<string, string> }>
    abort(id: string): void
    onChunk(cb: (id: string, chunk: Uint8Array | null, error?: string) => void): Unsubscribe // null ends the body
    onKeysChange(cb: () => void): Unsubscribe
  }
  agent: {
    begin(): Promise<string> // saves a checkpoint and returns its id
    checkpoints(): Promise<{ id: string; time: number }[]> // newest first
    changes(id: string): Promise<Change[]>
    original(id: string, path: string): Promise<FileContent | null> // null: it did not exist
    revert(id: string, path: string): Promise<void>
    restore(id: string): Promise<string[]> // what could not be restored
    read(path: string): Promise<FileContent>
    // These return the path as the disk spells it.
    resolve(path: string): Promise<string>
    write(id: string, path: string, text: string): Promise<string>
    edit(id: string, path: string, find: string, replace: string): Promise<string>
    remove(id: string, path: string): Promise<string>
    command(command: string): Promise<'allowed' | 'ask'>
    allow(command: string): Promise<void>; allowed(): Promise<string[]>; forget(command: string): Promise<void>
    run(command: string, ms: number): Promise<{ code: number | null; output: string }> // null: it was ended
    stop(): void
  }
  skills: {
    list(): Promise<Skill[]>
    setAlwaysOn(name: string, on: boolean): Promise<void>
    load(name: string): Promise<{ text: string; dir: string; files: string[] }> // files: the other files of the skill
    file(name: string, path: string): Promise<string>
  }
  lsp: {
    root(): Promise<string> // the folder's real path, as servers spell it
    /** Whether the repo's code may run. Null: not asked yet. */
    trusted(): Promise<boolean | null>; trust(on: boolean): Promise<void>; onTrust(cb: (on: boolean) => void): Unsubscribe
    start(id: ServerId): Promise<'running' | 'missing' | 'untrusted' | 'unneeded'>
    send(id: ServerId, message: unknown): void; stop(id: ServerId): Promise<void>
    onMessage(cb: (id: ServerId, message: unknown) => void): Unsubscribe
    onExit(cb: (id: ServerId, code: number | null) => void): Unsubscribe // not for one that was stopped
  }
  format: {
    /** By a program of the repo or the computer. `serverCan`: a language server formats it. Null: no program is for it here. */
    with(path: string, text: string, serverCan: boolean): Promise<{ text: string } | { missing: string } | null>
  }
  extensions: {
    list(): Promise<Installed[]>
    search(text: string): Promise<Found[]>
    detail(id: string): Promise<{ found: Found; manifest: Manifest }>
    install(id: string): Promise<void>; installFile(): Promise<void>; uninstall(id: string): Promise<void>
    setEnabled(id: string, on: boolean): Promise<void>
    updates(): Promise<Record<string, string>> // id: newer version
    file(id: string, path: string): Promise<string>
    picture(id: string, path: string): Promise<string> // a data: URL
    onChange(cb: () => void): Unsubscribe
  }
  github: {
    state(): Promise<{ signedIn: boolean; repo: RepoName | null; configured: boolean }> // nothing ever returns the token
    signIn(): Promise<{ code: string; url: string }>; cancelSignIn(): void; signOut(): Promise<void>
    onChange(cb: (error: string | null) => void): Unsubscribe // signed in or out, or why a sign-in of this window failed
    overview(): Promise<{ login: string; pulls: Pull[]; issues: Issue[]; runs: Run[] }>
    repos(): Promise<RepoRef[]>
    draftPull(): Promise<PullDraft>
    createPull(p: NewPull): Promise<GitResult>
    clone(typed: string): Promise<GitResult>; cancelClone(): void // asks for the folder
  }
  review: {
    choices(): Promise<{ branch: string | null; base: string | null; branches: string[] }>
    diff(scope: ReviewScope): Promise<ReviewDiff>
    show(commit: string, path: string): Promise<string | null>
  }
  history: {
    /** tooLarge: the file gets no versions. */
    list(path: string): Promise<{ versions: Version[]; tooLarge: boolean }>
    content(path: string, id: number): Promise<FileContent>
    restore(path: string, id: number): Promise<void>
    forget(path: string): Promise<void>; clear(): Promise<void>
    gone(): Promise<{ path: string; time: number }[]> // files with versions that are not there
    onChange(cb: () => void): Unsubscribe
  }
  debug: {
    resolve(launch: Launch, file: string | null): Promise<Record<string, unknown>> // with its variables replaced
    start(adapter: Adapter, python?: string): Promise<{ run: number; session: number } | { missing: string } | 'untrusted'>
    connect(run: number): Promise<number> // a further session of the same adapter
    send(session: number, message: unknown): void
    stop(run: number): Promise<void>
    terminal(run: number, args: string[], cwd: string, env: Record<string, string | null>): Promise<number> // a terminal id
    onMessage(cb: (session: number, message: unknown) => void): Unsubscribe
    onEnd(cb: (run: number, why: string) => void): Unsubscribe // the adapter ended by itself
    onLog(cb: (run: number, text: string) => void): Unsubscribe
  }
  container: {
    /** config: the name, when the folder has a devcontainer.json and the window is not inside; inside: the name, when it is. */
    state(): Promise<{ config: string | null; inside: string | null; busy: boolean }>
    reopen(): Promise<void>       // starts the container, then reloads the window inside it; rejects with the reason
    reopenLocal(): Promise<void>
  }
  liveshare: {
    state(): Promise<{ server: string | null; name: string; join: string | null }> // join: the code this window was opened to join
    share(): Promise<string>                      // the code; rejects with the reason
    open(code: string): Promise<void>             // this window as a guest
    join(code: string): Promise<void>             // a new window for it
    send(message: unknown): void                  // to the signaling room
    stop(): Promise<void>
    check(path: string): Promise<void>            // rejects when the path leads out of the folder or into .git
    onMessage(cb: (message: unknown) => void): Unsubscribe // from the room, plus {type:'closed'} when the connection was lost
  }
  pty: { create(cols: number, rows: number): Promise<number>; write(id: number, data: string): void; resize(id: number, cols: number, rows: number): void; kill(id: number): void
         onData(cb: (id: number, data: string) => void): Unsubscribe; onExit(cb: (id: number, code: number) => void): Unsubscribe }
  output: { onAppend(cb: (channel: string, text: string) => void): Unsubscribe }
}
declare global { interface Window { meicode: MeicodeApi } }
