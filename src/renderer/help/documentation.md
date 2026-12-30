# Documentation

Every command is in **Help > Show All Commands** (Ctrl+Shift+P). Ctrl+P opens a file by name.

## Files

- **New Text File** starts without a name. You choose one when you save it.
- **Autosave** saves files and notes a second after you stop typing. It leaves new text files, `settings.json` and files that changed on disk to you.
- **Save as** can write anywhere, but Meicode only opens files in the open folder.

- The **path** above the editor opens the files beside this one. The name of the folder above the file tree goes to a recent folder. Right-click one to open it in a new window, copy its path, or remove it from the list. Nothing on the disk is deleted by that.
- **Preview**, above the editor or with a right-click in the file tree, shows Markdown, JSON, CSV, TSV and SVG files the way they are meant to look. JSON files over 500 KB are not previewed, and of a table the first 1,000 rows are shown.
- Rest on an image or a video in the file tree to have a look at it without opening it.
- **Images** (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO) open as pictures. Pull the **Zoom** slider to look closer, up to 8 times. Click a picture to fill the window, and again to zoom in there. Drag to move, `Escape` to go back.
- **Videos** (MP4, M4V, MOV, WebM, MKV) open in a player. `Space` plays and pauses, the arrows jump 5 seconds, `M` is for sound and `F` for the full screen. Point at the speed (`1×`) for a slider from 0.1× to 3×; click it to go back to 1×. A file with a codec that Chromium does not know, such as some MKV files, cannot be played.

## Languages

Meicode helps with JavaScript, TypeScript, Python, HTML, CSS and JSON, and with ESLint and Tailwind CSS where a folder uses them. HTML, CSS, JSON and ESLint work at once. The others need a program each. When one is missing, Meicode says once how to install it.

- The first time in a folder it asks if you trust it, because these programs run code from the folder, such as ESLint plugins. **Languages on/off** at the bottom of the window changes your answer.
- Suggestions come as you type. F12 goes to a definition, Shift+F12 lists where a name is used, F2 renames it everywhere, and `Ctrl+.` offers fixes.
- **Problems** in the panel lists errors and warnings, and the bottom of the window counts them. Click one to go there.
- **Outline** in the right side bar lists what is in the open file.
- Shift+Alt+F formats the file, with Prettier or Ruff if the folder uses them. **Format on save** in **Settings > Preferences** does it each time you save. Autosave does not format.

## Local history

Every save keeps a version of the file, in Meicode's own data on this computer. **History** in the right side bar lists those of the open file, with or without git.

- Click a version to see what changed since then. **Open in Editor** shows the two side by side, and **Restore** puts it back. What was there before is a version too, so you can undo that.
- What the AI writes, **Replace**, renaming and deleting count as well. Of Autosave, only the last text of every five minutes is kept.
- **Local History: Restore Deleted File** in the command palette brings back a file that is gone.
- Versions are kept for 30 days, up to 1 GB in all, of files up to 10 MB. **Delete History** forgets one file, and **Local History: Clear All** everything.

## Search and replace

Find in Files looks through the open folder, except files that git ignores. Turn on **Replace** below the search box to change every match. With **Regex** on, `$1` stands for the first group. Save your edits first: files with unsaved edits are not changed.

## Source Control

**Commit history**, beside the branch, lists the commits of the branch with their whole message. It shows them, it does not change them.

### Review with AI

The button beside the branch asks the model of the AI panel to look for problems in your uncommitted changes, or in a branch compared with another. What it finds is listed below the changes, and shown under the lines it is about.

- **Fix** hands a finding to the agent, which you can undo like any other run. **Dismiss** takes it off the list.
- The changed lines and some around them go to the provider of that model, also those of new files that git does not ignore. Lock files, minified and binary files are left out and named. Meicode asks before a large review.

## GitHub

**GitHub** in the activity bar shows the pull requests, issues and Actions runs of the repository that `origin` belongs to, and opens them in your browser.

- **Sign In** opens your browser, where you allow Meicode to use your repositories. The sign-in is kept encrypted on this computer. **Sign Out** forgets it here. To take the access back, remove Meicode on GitHub under **Settings > Applications**.
- **Create Pull Request** pushes your branch, with the push steps of the workflow, and opens a pull request of it. **Workflow: Finish** offers that too.
- A new branch is made on GitHub too, when `origin` is there: from the branch list, from **Workflow: Start Branch**, and from **Add Branch** in the workflow, once you press Enter or save. What you committed on the branch before goes along, after the push steps. Without a connection the branch is only made here, and **Publish Branch** puts it on GitHub later. Removing a branch from the workflow deletes nothing.
- **Clone Repository**, shown while no folder is open, or **Git: Clone** in the command palette, takes one of your repositories, `owner/name`, or an https or ssh address.

## Notes and TODO

**Open the board**, beside the TODO box, shows the TODOs of every repository, a column for each. Drag one to another column to move it. Click cards to pick them, then tick, move or delete all of them at once. With the keyboard, Space picks a card up and the arrow keys move it.

## Terminal

- **Split Terminal** puts a second one beside it. **New Terminal Window** opens a window of its own.
- Right-click the tab of a terminal to **Rename** or **Close** it. A new terminal gets the first number that is free: once Terminal 1 has another name, the next one is Terminal 1 again.
- **Close panel** (Ctrl+J) only hides the terminals; they keep running. Closing the tab of a terminal ends it. Meicode asks first when a program or workflow steps still run in it, and always in a dev container, where it cannot see that. It does not notice what the shell does itself, such as `Start-Sleep`, and does not ask when you close the whole window.
- **Run Task** lists the scripts in `package.json` and the tasks in `.vscode/tasks.json`. **Run Build Task** starts the default build task, or the `build` script. Tasks that only depend on other tasks are not listed.
- **Run Active File** saves the file and runs it with the program for its type, such as `node` or `python`, which has to be installed.
- **Run Selected Text** sends the selection, or the line of the cursor, to the open terminal.

## Debugging

- **Run > Start Debugging** (F5) runs the open JavaScript, TypeScript or Python file, or a configuration of the type `node`, `python` or `debugpy` from `.vscode/launch.json`. The first time, Meicode asks before it downloads the debugger. Node.js or Python has to be installed. For Python, a `.venv` or `venv` in the folder is used.
- Click left of a line number, or press F9, to set a breakpoint. F10 steps over, F11 into and Shift+F11 out. F6 pauses, Shift+F5 stops.
- While the program is paused, **Run and Debug** shows its variables and call stack, and the **Debug Console** evaluates what you type.
- The program cannot ask for input there. Use **Run without Debugging** for that. A `preLaunchTask` is not run.

## Dev containers

A folder with a `.devcontainer/devcontainer.json` can be worked on inside its container: choose **Reopen in Container** in the status bar.

- It needs Docker Desktop, running, Node.js, and the Dev Containers CLI: `npm install -g @devcontainers/cli`. The first start can take minutes, because the container is built. Its progress is in the panel, under **Output**.
- The first time, Meicode asks whether you trust the folder, because a `devcontainer.json` can also run commands on this computer.
- Terminals, tasks, workflow steps, language tools, formatters and the agent's commands then run in the container, and have to be installed there. Files, search and git stay on this computer.
- Python is debugged in the container too, once `debugpy` is installed there: `python3 -m pip install debugpy`. JavaScript and TypeScript cannot be debugged in a container yet.
- To go back, click **Dev Container** in the status bar and choose **Reopen Locally**. Meicode never stops the container. Do that in Docker Desktop.

## Extensions

**Extensions** in the activity bar, below GitHub, and **Settings > Extensions** find, install and remove themes, file icons, snippets and languages from Open VSX. Choose the theme and the icons at the top. A theme changes the editor, not the rest of Meicode. An extension's own program is never kept or run, so extensions that are programs cannot be installed. Languages that Meicode already colors keep their colors, and icons that are a font are not shown.

## AI

Add a key in **Settings > AI Keys**, or use GitHub Copilot, then choose a model in the AI panel. The agent asks before it runs a command, and before it changes a file that can make your tools run something, such as `package.json`. Commands you always allow are listed in **Settings > Permissions**.

- Type `@` to name a file or folder. The agent then reads it itself.
- **GitHub Copilot** needs no key and nothing to install: sign in with the account that has Copilot in the AI settings, the button at the top right of the panel. The free plan works too. Then pick a Copilot model for chat, for completions, or for both. In chat it works with Meicode's tools, questions and checkpoints, like every other model. It can read images, but no PDF files. How much you may use it depends on your plan; **Usage** shows what is left. **Sign Out** there does not sign out other editors.
- **Usage**, at the top of the panel, shows what is left of your Copilot plan, and how many tokens you used by day and by model, for every provider. Meicode counts tokens on this computer and keeps 30 days. Copilot does not report tokens for completions, and nobody does for an answer you stopped.
- **Ask again** and **Edit** start over from that message. They leave files as they are. To take back what a run did, use **Checkpoints** at the top of the panel.
- When a run ends while you look at something else, the bell in the title bar says so. It also says when there is a new version of Meicode, which is looked for each time Meicode opens. Turn that off in **Settings > Updates**. The bell keeps the notices of this window until it closes.

## Settings

Everything is stored in `settings.json`, which you can also edit by hand: **File > Preferences > Settings (JSON)**.

A snippet's text can hold places to jump to with Tab: `$1`, `$2`, and `$0` for the last one. `${1:name}` starts with a suggestion.
