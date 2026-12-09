# M11 — Dev Containers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A folder with a `devcontainer.json` can be reopened in its container: the window's terminals, language servers, formatters, debug adapter, agent commands and workflow steps all run inside it, while files, git, search and watching stay on Windows.

**Architecture:** One value, `Inside` (`{cli, root, workspace, name}`), lives on the window (`WindowContext.container`). `src/main/spawn.ts` already starts every process; each entry point learns to take an `Inside` and, when given one, runs `devcontainer exec …` instead of the program (command, working folder and environment travel as separate arguments, never as text a shell reads). Paths are translated where they cross: the renderer's language-server addresses and debug source paths are built from a root, so in a container window **the root it is given is the container's workspace path**; nothing else in the renderer changes. Pure functions for paths and command lines are in `src/shared/container.ts`; the lifecycle (find the CLI, `devcontainer up`, reopen, reopen locally) is in `src/main/container.ts`.

**Tech Stack:** The owner's `devcontainer` CLI (`@devcontainers/cli`) against Docker Desktop. No new dependency. Tests use a fake `devcontainer` program, so they need neither Docker nor a network.

**Spec:** `docs/superpowers/specs/2026-11-24-meicode-editor-design.md` (sections 2, 3 and M11)

## Global Constraints

- "If a repo has `.devcontainer/devcontainer.json`, meicode offers 'Reopen in Container'. It uses the official Dev Containers CLI (`@devcontainers/cli`: `devcontainer up`, then `devcontainer exec`) against the owner's Docker Desktop."
- "In a container window, the spawn function runs every process inside the container. Paths are translated between the Windows path and the container's workspace path (for example `/workspaces/<name>`), including file URIs that language servers and debug adapters send."
- "Language servers, formatters and debug adapters must be installed inside the container (via the devcontainer's features or Dockerfile). meicode does not install them."
- "Out of scope: Docker Compose multi-container setups beyond what the CLI handles, and running meicode's own UI inside the container." File access, git, ripgrep and watching always run on Windows (the container mounts the repo from the host disk). WSL and SSH remotes are out of scope.
- Every child process is started in `src/main/spawn.ts`. One folder per window. The renderer stays sandboxed behind the typed preload API; the content rules (CSP) do not change.
- Tests run headless, with no Docker and no network. Work on branch `m11-devcontainers`, cut from `master`, in the worktree `.superpowers/m11` (run `npm ci` there first).

**Calls this plan makes (correct any of them):**
- **The CLI is not bundled.** meicode finds `devcontainer` on the PATH. If it is missing, "Reopen in Container" says: `Install the Dev Containers CLI: npm install -g @devcontainers/cli`. Nothing is downloaded by meicode.
- **Which config:** `.devcontainer/devcontainer.json`, else `.devcontainer.json`, in the window's folder (the CLI's own default search). The window title and status bar use the config's `name`, else the folder's name.
- **Reopen runs `devcontainer up --workspace-folder <folder>` once**, shows its output in an Output channel `Dev Container`, then reloads the window. It does not run again on a plain reload; if the container was stopped since, processes fail with the CLI's message and "Reopen in Container" starts it again. A failed `up` (Docker not running, a build error, no JSON back) leaves the window exactly as it was and shows the last lines of the CLI's error.
- **Offer:** when a window loads a folder that has a config and is not in a container, one notification with a **Reopen in Container** button (once per load), and the palette commands `Dev Containers: Reopen in Container` and `Dev Containers: Reopen Locally`.
- **How a command runs:** `devcontainer exec --workspace-folder <root> [--remote-env K=V …] -- sh -c 'cd "$0" && exec "$@"' <cwd> <program> <args…>`. The values are positional parameters, so spaces, quotes, `$`, backticks and `%` in them are never read by a shell. A variable set to `null` is left out (it cannot be removed inside).
- **Programs are looked up inside the container**, by one `sh` script: the repo's `node_modules/.bin`, `.venv/bin`, `venv/bin` under the workspace path first, then the container's `PATH` (`command -v`). The Windows lookup (`.exe`, `.cmd`) is not used there.
- **Terminal shell** in a container: `bash` if the container has it, else `sh`. **Agent commands and workflow steps** run as `sh -c <command>` there (not PowerShell or cmd).
- **Debugging in a container: Python only** (`python -m debugpy.adapter` over standard input and output, which must be installed in the container). JavaScript/TypeScript debugging says "JavaScript debugging is not available in a Dev Container yet." (its adapter talks over a Windows pipe and the debuggee's port is inside the container). Debug source paths and `${workspaceFolder}` become container paths; `${env:…}` still reads Windows' environment.
- **Ending:** closing, reloading or reopening a window ends the `devcontainer exec` processes on Windows. **What they started inside the container may keep running** (the CLI cannot be asked to kill it): servers usually exit when their input closes; terminals end with their pty. The container itself is left running. meicode does not stop containers.

**Not built (named so nobody builds them):** installing the CLI, Docker, language servers or adapters; creating or editing a `devcontainer.json`; Compose beyond the CLI; rebuild/"Reopen and Rebuild", container picker or stop button; port forwarding, features UI; JavaScript debugging in a container; WSL or SSH; killing leftover processes inside the container; running `up` again on reload.

## Review Focus

1. **Paths that look like the workspace but are not:** `E:\proj2` against root `E:\proj`, a different case, forward or back slashes, a trailing slash, `..` segments, UNC `\\host\share\proj`; a container path outside `/workspaces/<name>`. Only a real path inside the root is translated; everything else comes back `null`, never a made-up path. *Tests: Task 1.*
2. **Hostile text in a command:** a program, argument, folder or variable containing spaces, quotes, `$(…)`, backticks, `%`, `&`, a newline or a leading `-`. Each reaches the container as one separate argument, and the `sh` script is one fixed string. *Tests: Tasks 1, 3.*
3. **The CLI or Docker failing:** `devcontainer` missing, Docker not running, `up` exiting non-zero, printing text that is not JSON, or JSON with `"outcome":"error"`. The window stays local and says why (last 20 lines of stderr, no file paths of ours); no half state, no second `up` at once. *Tests: Tasks 1, 2, 5.*
4. **The container going away or a program missing inside it:** `exec` exits non-zero, or the program is not found. A language server is "missing" (with its install hint), a formatter shows the program's own error, a terminal prints what the CLI said; nothing waits forever. *Tests: Tasks 3, 5.*
5. **Ending:** closing or reloading the window, stopping a debug run, killing a terminal. No `devcontainer` process stays on Windows (the whole tree is ended), and the plan's own note about leftovers inside the container is true and shown in the ledger. *Tests: Tasks 3, 5.*

---

## File Structure

```
src/shared/container.ts (+ test)       Inside, toInside/toHostPath, execCommand, parseUp, dapSource/fromDapSource
src/main/container.ts (+ test)         configFor, findCli, up, findInside, registerContainerIpc
src/main/spawn.ts                      each entry point takes an Inside; the wrap happens here only
src/main/{lsp,formatters,agent,pty,steps,debug,windows,ipc}.ts   pass ctx.container along; lsp:root and the title
src/shared/api.ts, src/preload/index.ts   window.meicode.container
src/renderer/container/state.ts, actions.ts   store, offer, commands, status
src/renderer/debug/session.ts          debug source paths in the root's own style
e2e/fakeDevcontainer.mjs, e2e/container.spec.ts   a fake CLI and the check with the real app
```

### Task 1: Paths and commands (pure)

**Files:** Create `src/shared/container.ts`, `src/shared/container.test.ts`.

**Interfaces — Produces:**

```ts
export interface Inside { cli: string; root: string; workspace: string; name: string }   // root: Windows folder; workspace: e.g. /workspaces/proj
export const toInside = (i: Pick<Inside, 'root' | 'workspace'>, hostPath: string): string | null   // Windows path → container path
export const toHostPath = (i: Pick<Inside, 'root' | 'workspace'>, containerPath: string): string | null
export function execCommand(i: Inside, program: string, args: string[], o?: { cwd?: string; env?: Record<string, string | null> }): { file: string; args: string[] }
export const WRAP: string                // 'cd "$0" && exec "$@"'
export const FIND: string                // the lookup script; $0 is the workspace path, the rest are program names
export function parseUp(stdout: string): { workspace: string } | { error: string }
export const dapSource = (root: string, path: string): string          // a workspace path (a/b.py) → root's own style: C:\r\a\b.py or /workspaces/r/a/b.py
export const fromDapSource = (root: string, p: string | undefined): string | null   // → workspace path, null outside
```

- [ ] **Step 1: Failing tests.** `toInside`: `E:\GitHub\proj\src\a.ts` and `e:/github/PROJ/src/a.ts` → `/workspaces/proj/src/a.ts`; the root itself → the workspace; `E:\GitHub\proj2\a`, `E:\GitHub\proj\..\x`, `E:\other`, a relative path, `\\host\share\proj\a` (root `\\host\share\proj` works, a sibling share does not) → `null`; a trailing slash on either side changes nothing. `toHostPath` is its inverse for the same inputs and refuses `/workspaces/proj2/a`, `/workspaces/proj/../etc`, `/etc/passwd` → `null`, and returns Windows spelling (`E:\GitHub\proj\src\a.ts`) for a valid one. `execCommand`: `file` is `i.cli`; `args` begin `['exec','--workspace-folder', i.root]`, then one `--remote-env`, `K=V` pair per non-null variable, then `'--','sh','-c', WRAP, cwd ?? i.workspace, program, ...args`; for program `a b`, arg `x"; $(rm) \`y\` %PATH% & -n\n`, cwd with a space and an env value with `=` and a newline, every one is exactly one element of `args` and `WRAP` is unchanged. `parseUp`: a stdout of log lines followed by `{"outcome":"success","containerId":"c1","remoteWorkspaceFolder":"/workspaces/proj"}` → `{workspace}` (the last JSON line wins); `{"outcome":"error","message":"boom","description":"d"}` → `{error:'boom'}`; empty, plain text, JSON without `remoteWorkspaceFolder`, a workspace not starting with `/` → `{error}`. `dapSource`/`fromDapSource`: both styles round-trip (`C:\r` and `/workspaces/r`), case-insensitive for the Windows style only, `fromDapSource` returns `null` for `undefined`, another root, `..`, a path of the other style.
- [ ] **Step 2:** `npx vitest run src/shared/container.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** with no imports. `FIND` loops over the names in `"$@"`: for each, the three folders under `$0` (`node_modules/.bin`, `.venv/bin`, `venv/bin`) with `[ -x ]`, then `command -v`; prints the first hit and exits 0, exits 1 if none.
- [ ] **Step 4:** → PASS. **Step 5: Commit** `feat: dev container paths and commands`

### Task 2: The container's life in the main process

**Files:** Create `src/main/container.ts`, `src/main/container.test.ts`. Modify `src/main/windows.ts` (`WindowContext.container?: Inside`; the title adds ` [Dev Container: <name>]`), `src/main/ipc.ts` (register), `src/main/lsp.ts` (`lsp:root` returns `ctx.container?.workspace` when set), `src/shared/api.ts`, `src/preload/index.ts`.

**Interfaces — Consumes:** Task 1's `Inside`, `parseUp`; `findProgram` (`lsp.ts`), `execHost`, `killTree` (`spawn.ts`), `parseJsonc` (`shared/jsonc.ts`), `log` (`output.ts`). **Produces:**

```ts
export const configFor = (root: string): { name: string } | null                     // the two places above; name from the file, else the folder's
export const findCli = (path: string): string | null                                 // findProgram(null, ['devcontainer'], path)
export function up(cli: string, root: string, onLog: (line: string) => void, run?: Runner): Promise<Inside>   // rejects with a message fit for the user
type Runner = (file: string, args: string[], cwd: string, onStderr: (text: string) => void) => Promise<{ code: number; stdout: string }>
// window.meicode.container
state(): Promise<{ config: string | null; inside: string | null; busy: boolean }>     // config: the name if the folder has one and the window is not inside
reopen(): Promise<void>                                                                // up, then reload the window inside; rejects with the reason
reopenLocal(): Promise<void>
```

- [ ] **Step 1: Failing tests** (inject `run`): `configFor` finds each location, prefers `.devcontainer/`, reads a name with comments and a trailing comma, falls back to the folder name for a file that does not parse, returns `null` with no config; `up` calls `run` with `['up','--workspace-folder',root]`, sends each stderr line to `onLog`, and resolves with `{cli, root, workspace, name}` from the JSON; it rejects with the last 20 stderr lines for a non-zero code, with `parseUp`'s message for bad output, and with "Docker does not seem to be running" when the text mentions `docker` and `daemon`/`pipe`; a second `reopen` while one runs is refused ("Already starting."); `reopen` with no CLI rejects with the install line; `reopen` with no config rejects "This folder has no devcontainer.json."; after a failed `up` `ctx.container` is still unset and `state().busy` is false; `reopenLocal` clears it.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** The real `Runner` is `execHost` with `onStart` collecting stderr (CLI progress goes to stderr, the JSON result to stdout); a 30-minute limit ends the tree with `killTree` ("It took too long."). `reopen` sets `busy`, logs to channel `Dev Container`, sets `ctx.container`, then `ctx.win.webContents.reload()` (the same reload `setRoot` does; the window's other services stop through their disposers). Handlers via `handle('container:…')`; `lsp:root` change as above.
- [ ] **Step 4:** → PASS; `npm run typecheck`. **Step 5: Commit** `feat: reopen a folder in its dev container`

### Task 3: Every process goes through the container

**Files:** Modify `src/main/spawn.ts`, `src/main/lsp.ts`, `src/main/formatters.ts`, `src/main/agent.ts`, `src/main/pty.ts`, `src/main/steps.ts`; extend `src/main/container.ts` (+ test).

**Interfaces — Consumes:** Task 1's `execCommand`, `FIND`; Task 2's `ctx.container`. **Produces:**

```ts
// spawn.ts — a trailing optional Inside on each; absent means exactly what they do today
execProgram(program, args, cwd, opts?: { input?; onStart?; inside?: Inside })
spawnServer(program, args, cwd, inside?: Inside): ChildProcess
runShell(cwd, command, signal, inside?: Inside)          // inside: sh -c <command>, cwd = workspace
spawnPty(ctx, opts)                                      // uses ctx.container; inside, shell 'bash'-else-'sh'; cwd defaults to the workspace
// container.ts
export function findInside(i: Inside, names: string[]): Promise<string | null>     // runs FIND through exec; the container path or null
```

- [ ] **Step 1: Failing tests.** `spawn`: with an `Inside` whose `cli` is a small `.cmd` in a temp folder that writes its arguments (one per line) to a file and exits 0, `execProgram('prettier', ['--stdin-filepath','/workspaces/p/a b.ts'], root, {inside})` leaves exactly `execCommand`'s arguments; without `inside` nothing changes (existing tests stay green). `spawnServer` with `inside` starts the CLI and keeps standard input/output as pipes. `findInside` with a fake CLI that prints a path → that path; exit 1 → `null`; and the names are passed as separate arguments after `FIND`. `lsp`: a `ServerHost` built with an `inside` whose lookup finds nothing answers `missing` (same install hint as today); one that finds `/usr/bin/tsc` starts it through the CLI; the TypeScript version check runs `--version` inside too. `formatters`: `format(root, path, text, searched, ms, inside)` runs `findInside` instead of `findProgram`, passes the container path of the file (`toInside`) as `--stdin-filepath`, and a non-zero exit reports the program's own text. `agent`: `runShell` with `inside` runs `sh -c` with the command as its own argument. `killTree` is still what ends a `devcontainer exec` child (assert it is called on the spawned child when a formatter times out).
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** The wrap is the only place that builds the `devcontainer exec` line (`execCommand`); `spawnServer`/`execProgram` send it through the existing `.cmd` launcher. `lsp.ts`: `ServerHost` takes `inside?` (from `ctx.container`), `launch` uses `findInside` and `execProgram` with it; the `needs` check stays on the Windows folder. `formatters.ts`, `agent.ts`, `pty.ts`, `steps.ts` pass `ctx.container`; in a container `pty.ts` ignores the shell setting and `steps.ts` runs `sh -c <command>` (it prints `> <command>` itself, as it does today for cmd).
- [ ] **Step 4:** → PASS, plus the whole unit suite. **Step 5: Commit** `feat: run language tools, terminals and commands inside the container`

### Task 4: Debugging in a container

**Files:** Modify `src/main/debug.ts` (+ test), `src/renderer/debug/session.ts` (+ `session.test.ts`).

**Interfaces — Consumes:** Task 1's `dapSource`, `fromDapSource`; Task 3's `findInside`, `spawnServer(…, inside)`, `spawnPty`.

- [ ] **Step 1: Failing tests.** Renderer: with root `/workspaces/r`, `setBreakpoints` sends `source.path` `/workspaces/r/src/a.py`, and a stack frame whose `source.path` is `/workspaces/r/src/a.py` maps to the workspace path `src/a.py`; one outside the root maps to `null` (it still shows by name); with a Windows root everything is as before (existing tests stay). Main: `debug:resolve` substitutes `${workspaceFolder}` with the container's workspace path in a container window; `startAdapter` with `inside` and adapter `python` looks up `python3`/`python` with `findInside` ("Install Python in the container." when none), checks `import debugpy` through the container (`Run: <python> -m pip install debugpy` when it fails), and starts `-m debugpy.adapter` through `spawnServer(…, inside)`; with adapter `node` it returns `{ missing: 'JavaScript debugging is not available in a Dev Container yet.' }` without starting anything; `debug:terminal` (runInTerminal) starts its command inside with the DAP's `cwd` unchanged.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** `session.ts` lines that build and read `source.path` (the `\\`-joins and the `startsWith(root\\)` test) use `dapSource`/`fromDapSource`; `StartOptions` gains `inside?`.
- [ ] **Step 4:** → PASS, plus the whole unit suite. **Step 5: Commit** `feat: debug Python inside the dev container`

### Task 5: The offer, the status, and the check with the real app

**Files:** Create `src/renderer/container/{state.ts,actions.ts}`, `e2e/fakeDevcontainer.mjs`, `e2e/container.spec.ts`. Modify `src/renderer/App.tsx` (connect), `src/renderer/defaultCommands.ts`, `src/renderer/layout/StatusBar.tsx`, `e2e/fixtures.ts` (a helper that puts a folder with a `devcontainer.cmd` for the fake first on the PATH), `e2e/fakeServer.mjs` (`MEICODE_FAKE_ROOT`: write addresses under that root).

**The fake CLI** is a Node script behind `devcontainer.cmd`. `up --workspace-folder R`: log lines on stderr, then `{"outcome":"success","containerId":"fake","remoteWorkspaceFolder":"/workspaces/<basename R>"}`; with `FAKE_DC_FAIL` set, log a line, print `{"outcome":"error","message":"fake failure"}` and exit 1; `FAKE_DC_MISSING_DOCKER` prints a docker-daemon error. `exec --workspace-folder R [--remote-env K=V]… -- sh -c <WRAP> <cwd> <program> <args…>`: replaces the `/workspaces/<name>` prefix by `R` in the cwd, program and arguments (the mount), runs the program there with `MEICODE_IN_CONTAINER=1` and the remote env added, standard input/output passed through, exits with its code; the program name `sh` runs `FAKE_DC_SH` (the e2e sets `cmd.exe`) and `sh -c <FIND script> <workspace> <names…>` answers from `FAKE_DC_PROGRAMS` (a JSON object name → Windows path) or exits 1. Every call is appended to `FAKE_DC_LOG`.

- [ ] **Step 1: Failing e2e** (`launch(folder, profile, env)` with the fake on the PATH; no Docker): (a) a folder with a config shows the notification with **Reopen in Container**; a folder without one does not, and the palette command says "This folder has no devcontainer.json."; (b) the button runs `up`, the window reloads, the title and status bar say `Dev Container: <name>`, the Output channel `Dev Container` has the CLI's lines, and the explorer still shows the Windows files; (c) in that window a terminal runs `echo %MEICODE_IN_CONTAINER%` and prints `1`, and in a normal window it does not; (d) the TypeScript language server (the fake server, started through the fake CLI) receives addresses under `file:///workspaces/<name>/…` and its diagnostics for such an address appear in Problems on the Windows file; (e) formatting a file runs the formatter through `exec` with the container path in `FAKE_DC_LOG`; (f) a failing `up` (`FAKE_DC_FAIL`) leaves a normal window with an error that contains `fake failure`; a missing CLI shows the install line; (g) **Reopen Locally** returns to a normal window (no status item, terminals run on Windows); (h) closing the window leaves no `devcontainer`/`node` process started by it (compare process lists by the test's own pid tree); (i) an agent command through `runShell` (use the existing fake model turn that runs a command) is logged as `sh -c <command>` in a container window.
- [ ] **Step 2:** → FAIL. **Step 3: Implement.** `state.ts`: `useContainer` (`config`, `inside`, `busy`, `error`), filled from `container.state()` on load; `actions.ts`: `reopenInContainer()` (sets busy, calls `container.reopen()`, a toast with the reason on failure), `reopenLocally()`, `connectContainer()` (the one-time notification with the button, through the existing toast API's action option or a toast plus button as the other notices in the app do); commands `container.reopen` and `container.local`; the status bar shows `Dev Container: <name>` (click: Reopen Locally), or `Starting dev container…` while busy.
- [ ] **Step 4:** → PASS. **Step 5: Commit** `feat: dev container offer, status and end-to-end check`

### Task 6: Packaged check and what only the owner can do

- [ ] **Step 1:** `npm run dist` (real `npm ci`, check both `*-win32-x64` packages first), then the whole unit and e2e suites, the container e2e against the packaged app (`MEICODE_EXE`), start-up time as on `master`.
- [ ] **Step 2:** Update the spec's M11 section with this plan's decisions (CLI from the PATH, Python-only debugging, the leftover-processes note). **Commit** `docs: M11 decisions`
- [ ] **Step 3:** By the owner, once, with Docker Desktop running: `npm install -g @devcontainers/cli`; open a folder that has a `devcontainer.json` whose image has Node or Python; **Reopen in Container**; check the terminal is inside (`cat /etc/os-release`), a language server and Prettier/ruff you installed in the container work, a Python breakpoint stops, and Reopen Locally returns. Pulling and building the image downloads data and needs the owner's Docker, so this plan does not do it. Report all of it, and that no real container was tried here, as unchecked until they do.
