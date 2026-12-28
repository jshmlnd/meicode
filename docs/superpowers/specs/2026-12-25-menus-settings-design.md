# Menus, Settings, extensions and debugger

Approved by the owner on 2026-12-25. Built in three steps, each tested before the next.

## Why
Everything meicode can do should be reachable from the menus and changeable in one Settings page.

## Step 1: menus and Settings
- **Menus:** File, Edit, View, Run, Terminal, Help, with the items the owner listed. What was there before stays.
- **Layout toggles:** three buttons at the end of the title bar, and in View.
- **Settings tab:** Preferences, Layout, Keyboard Shortcuts, Snippets, AI Keys, Permissions, Updates, Extensions.
  Everything is stored in `settings.json`, which can still be edited by hand (Preferences > Settings (JSON)).
- **Permissions** are the commands the AI may run without asking in this folder.
- **Autosave** saves files and notes a second after typing stops. Never `settings.json`, untitled text, or a file that changed on disk.
- **Save as** goes through the Windows dialog. Meicode opens files in its folder only, so a file saved elsewhere is a copy.
- **Replace in Files** asks first, and refuses files with unsaved edits.
- **Tasks** come from `package.json` scripts and `.vscode/tasks.json`. They are typed into a new terminal.
- **Check for Updates** asks GitHub for the newest release and links to it. Since 2026-12-28 it also asks once at each start (`updates.checkAtStart`, on by default), and the bell says so. It installs nothing.
- **Help pages** are Markdown inside the app. There is no license until the owner picks one, and the page says so.

## Step 2: extensions (M6)
Search, install and remove from Open VSX. Only themes, icon themes, snippets, grammars and languages load, never an extension's code.
Their packages are checked against Open VSX's checksum, and only readable files are unpacked.

## Step 3: debugger (M9)
Breakpoints, stepping, call stack, variables and the Debug Console, for JavaScript/TypeScript (js-debug) and Python (debugpy) first.
Install Additional Debuggers downloads the one the owner picks. The versions and their checksums are fixed in `src/main/debuggers.ts`.
Left out: input to the program, conditional breakpoints, watches, preLaunchTask, browsers, and programs that a Python program starts.

## Approaches
- All at once, menus last: nothing to try for a long time. Debugger first: the largest part, and it needs the menus.
- **Picked:** menus and Settings first, then extensions, then the debugger.

## Rules
MeiUI components only, never Gooey (since 2026-12-27). Shortcuts are recorded with Keyboard Shortcuts.
