import type { ProviderId } from './ai'
import type { ReviewFile } from './diff'
import type { Issue, NewPull, Pull, PullDraft, RepoName, RepoRef, Run } from './github'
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
  'files.autoSave': boolean      // default false
  'layout.density': 'comfortable' | 'compact' // default 'comfortable'
  'updates.checkAtStart': boolean // default true
  // Of an installed extension, as 'publisher.name/Label'; null = meicode's own
  'editor.colorTheme': string | null
  'explorer.iconTheme': string | null
  keybindings: Record<string, string | null>  // by command id; null = no shortcut
  snippets: Record<string, Snippet>           // by name
}
export interface Snippet { prefix: string; body: string; language?: string } // language: missing = all
export interface SearchOptions { regex: boolean; caseSensitive: boolean }
export interface SearchMatch { path: string; line: number; column: number; preview: string } // 1-based
export type StatusCode = '.' | 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | '?'
export interface GitFileStatus { path: string; index: StatusCode; worktree: StatusCode; origPath?: string }
export interface GitStatus { head: string | null; branch: string | null; upstream: string | null; ahead: number; behind: number; files: GitFileStatus[] }
export interface BlameLine { line: number; sha: string; author: string; authorTime: number; summary: string } // line 1-based
export interface Commit { sha: string; author: string; time: number; subject: string; body: string } // time: seconds
export type GitResult =
  | { ok: true; output: string; warnings?: string[]; url?: string } // url: the pull request that was opened
  | { ok: false; code: 'noUpstream' | 'failed' | 'cancelled'; output: string }
/** Where an item was written. `name` is the folder's name. */
export interface Repo { id: number; name: string; path: string; hidden: boolean } // hidden: not among the TODOs
export interface Item { id: number; kind: 'todo' | 'note'; repoId: number | null; text: string; done: boolean } // text: a note's title
export interface NotesList { repos: Repo[]; current: number | null; items: Item[] } // current: the window's repo

/** path: workspace-relative, or null outside the folder. */
export interface SavedAs { path: string | null; file: string }
/** latest: null when nothing was published yet. */
export interface UpdateInfo { current: string; latest: string | null; newer: boolean; url: string }

/** What meicode uses of an installed extension. Paths are relative to its folder. */
export interface Extension {
  id: string // publisher.name, lower case
  name: string; version: string; description: string
  icon: string | null // path of its logo
  themes: { label: string; path: string; light: boolean }[]
  iconThemes: { label: string; path: string }[]
  snippets: { language: string; path: string }[]
  grammars: { language: string | null; scopeName: string; path: string; injectTo: string[] }[]
  languages: { id: string; extensions: string[]; filenames: string[]; configuration: string | null }[]
  ignored: boolean // it has more, such as a program, which meicode does not run
}
export interface FoundExtension { id: string; name: string; publisher: string; version: string; description: string; downloads: number; icon: string | null } // icon: the address of its logo

export type DebuggerId = 'js' | 'python'
export interface DebuggerInfo { id: DebuggerId; name: string; detail: string; version: string; bytes: number; installed: boolean }
/** Lines from 1, by workspace-relative path. */
export type Breakpoints = Record<string, number[]>
/** path: workspace-relative, or null if the file is not in the folder. `label`: a note between frames, no place to go to. */
export interface StackFrame { id: number; name: string; path: string | null; source: string; line: number; column: number; label: boolean }
/** ref: asks for what is inside; 0 = nothing. */
export interface Variable { name: string; value: string; ref: number }
export type DebugStep = 'continue' | 'next' | 'stepIn' | 'stepOut' | 'pause'
export type DebugEvent =
  | { type: 'stopped'; session: number; thread: number; reason: string; text: string }
  | { type: 'continued'; session: number }
  | { type: 'output'; text: string; error: boolean }
  | { type: 'ended' }

/** A version of a file. before: as it was on disk before meicode wrote it. auto: by Autosave. */
export interface Version { id: number; time: number; size: number; source: 'before' | 'save' | 'auto' | 'agent' | 'restore' }

export type ReviewScope = { kind: 'working' } | { kind: 'branch'; branch: string; base: string }
/** base, head: commits. Without a head: the files on disk. */
export interface ReviewDiff { base: string; head: string | null; files: ReviewFile[] }
/** path: workspace-relative */
export interface Change { path: string; status: 'added' | 'modified' | 'deleted' }
/** tokens: about how many it takes. byDefault: always on unless the user says otherwise. from: its id in the store. */
export interface Skill { name: string; description: string; source: 'bundled' | 'user' | 'repo'; alwaysOn: boolean; tokens: number; byDefault: boolean; from: string | null }
/** id: owner/repo/name, source: owner/repo */
export interface FoundSkill { id: string; name: string; source: string; installs: number }
/** All of a skill in the store. hash: names exactly this content. */
export interface SkillPreview {
  id: string; name: string; source: string; description: string; text: string; tokens: number
  files: string[] // without SKILL.md
  audits: { by: string; risk: 'safe' | 'low' | 'medium' | 'high' | 'critical' }[]
  hash: string
}
export interface AiRequest {
  id: string // chosen by the page, so it can listen before it asks
  provider: ProviderId
  url: string
  method: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
}

export interface MeicodeApi {
  window: { minimize(): Promise<void>; toggleMaximize(): Promise<void>; close(): Promise<void>; isMaximized(): Promise<boolean>
    toggleFullScreen(): Promise<void>; toggleDevTools(): Promise<void>
    onMaximized(cb: (maximized: boolean) => void): Unsubscribe
    /** Does it to whatever has the keyboard, like the keys do. */
    edit(action: 'undo' | 'redo' | 'cut' | 'copy' | 'paste'): Promise<void>
    checkForUpdates(): Promise<UpdateInfo>
    /** Asks once, however many windows and folders are opened. */
    updatesAtStart(): Promise<UpdateInfo>
    quit(): Promise<void> } // every window
  workspace: { root(): Promise<string | null>; openFolder(): Promise<void>; newWindow(): Promise<void>; newTerminalWindow(): Promise<void>; recent(): Promise<string[]>; open(path: string, newWindow?: boolean): Promise<void>
    /** Takes a folder off the recent list. */
    forget(path: string): Promise<number> // also hides its TODOs; how many of them were open
    reveal(rel: string): Promise<void>
    ask(message: string, buttons: string[]): Promise<number> } // index of the button; the last one is Cancel
  settings: { get(): Promise<Settings>; readRaw(): Promise<string>; writeRaw(text: string): Promise<void>
    set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>; onChange(cb: (s: Settings) => void): Unsubscribe }
  fs: {
    read(rel: string): Promise<FileContent>
    /** An address for <img> and <video>, which is another one once the file has changed. */
    mediaUrl(rel: string): Promise<string>
    /** With `expectedStamp`, refuses to overwrite a file that changed since. */
    write(rel: string, text: string, eol: Eol, bom: boolean, expectedStamp?: string, auto?: boolean): Promise<WriteResult>
    /** Asks where to; null if that was cancelled. */
    saveAs(name: string, text: string, eol: Eol, bom: boolean): Promise<SavedAs | null>
    readDir(rel: string): Promise<DirEntry[]>
    // These return the path as the disk spells it, whatever was typed.
    createFile(rel: string): Promise<string>; createDir(rel: string): Promise<string>
    rename(from: string, to: string): Promise<string>; trash(rel: string): Promise<void>
    onEvent(cb: (e: FsEvent[]) => void): Unsubscribe
  }
  search: { text(query: string, opts: SearchOptions): Promise<SearchMatch[]>; files(): Promise<string[]>
    /** Returns the files it changed, and those it left alone because they changed meanwhile. */
    replace(query: string, replacement: string, opts: SearchOptions): Promise<{ changed: string[]; skipped: string[] }> }
  git: {
    status(): Promise<GitStatus | null>            // null = folder is not a git repo
    show(ref: 'HEAD' | 'INDEX', rel: string): Promise<string | null> // LF-normalized; null if absent
    stage(paths: string[]): Promise<void>; unstage(paths: string[]): Promise<void>
    writeIndex(rel: string, expected: string, text: string): Promise<void>
    commit(message: string): Promise<GitResult>
    cancel(): Promise<void> // stops a running pull or push, and workflow steps
    branches(): Promise<{ name: string; current: boolean }[]>
    checkout(name: string, create: boolean): Promise<GitResult> // a new one goes to GitHub too
    pull(): Promise<GitResult>; push(setUpstream: boolean): Promise<GitResult>
    stash(action: 'push' | 'pop'): Promise<GitResult>
    blame(rel: string): Promise<BlameLine[]>
    log(count: number): Promise<Commit[]> // of the current branch, newest first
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
    start(branch: string, base: string): Promise<GitResult> // on GitHub too, when origin is there
    addBranches(names: string[]): Promise<GitResult> // those of the saved workflow, on GitHub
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
    reset(): Promise<void> // always on: only what is so by default
    search(query: string): Promise<FoundSkill[]>
    look(id: string): Promise<SkillPreview>
    install(id: string, hash: string): Promise<void>
    remove(name: string): Promise<void>
    logo(owner: string): Promise<string | null>
    load(name: string): Promise<{ text: string; dir: string; files: string[] }> // files: the other files of the skill
    file(name: string, path: string): Promise<string>
  }
  extensions: {
    list(): Promise<Extension[]>
    search(query: string, category: string): Promise<FoundExtension[]>
    install(id: string): Promise<Extension>; remove(id: string): Promise<void>
    read(id: string, path: string): Promise<string>
    images(id: string, paths: string[]): Promise<Record<string, string | null>> // data addresses
    icon(url: string): Promise<string | null> // a logo on Open VSX, as a data address
    onChange(cb: () => void): Unsubscribe
  }
  debug: {
    list(): Promise<DebuggerInfo[]>
    install(id: DebuggerId): Promise<void>
    /** `config`: as in launch.json, with full paths. */
    start(id: DebuggerId, config: Record<string, unknown>, breakpoints: Breakpoints): Promise<void>
    stop(): Promise<void>
    setBreakpoints(path: string, lines: number[]): Promise<void>
    step(step: DebugStep, session?: number, thread?: number): Promise<void>
    stack(session: number, thread: number): Promise<StackFrame[]>
    scopes(session: number, frame: number): Promise<Variable[]>
    variables(session: number, ref: number): Promise<Variable[]>
    evaluate(session: number, expression: string, frame?: number): Promise<Variable>
    onEvent(cb: (e: DebugEvent) => void): Unsubscribe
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
  /** GitHub's own program for Copilot. The page speaks its protocol. */
  copilot: {
    start(): Promise<void>
    send(message: unknown): void
    onMessage(cb: (message: unknown) => void): Unsubscribe
    onExit(cb: () => void): Unsubscribe
  }
  format: {
    /** By a program of the repo or the computer. `serverCan`: a language server formats it. Null: no program is for it here. */
    with(path: string, text: string, serverCan: boolean): Promise<{ text: string } | { missing: string } | null>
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
  github: {
    state(): Promise<{ signedIn: boolean; repo: RepoName | null }> // nothing ever returns the token
    signIn(): Promise<void>; cancelSignIn(): void; signOut(): Promise<void> // goes on in the browser; onChange says how it ended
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
  container: {
    /** config: the name, when the folder has a devcontainer.json and the window is not inside; inside: the name, when it is. */
    state(): Promise<{ config: string | null; inside: string | null; busy: boolean }>
    reopen(): Promise<'untrusted' | void>         // starts the container, then reloads the window inside it; rejects with the reason
    reopenLocal(): Promise<void>
  }
  pty: { create(cols: number, rows: number): Promise<number>; write(id: number, data: string): void; resize(id: number, cols: number, rows: number): void; kill(id: number): void
         busy(id: number): Promise<boolean> // closing it would stop something
         onData(cb: (id: number, data: string) => void): Unsubscribe; onExit(cb: (id: number, code: number) => void): Unsubscribe }
  output: { onAppend(cb: (channel: string, text: string) => void): Unsubscribe }
}
declare global { interface Window { meicode: MeicodeApi } }
