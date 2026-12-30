# Release Notes

## 0.2.0 Beta 5

- Right-click the tab of a terminal to rename or close it. A new terminal takes the first free number.
- Closing a terminal asks first while a program or workflow steps still run in it.
- A language that needs a program says so once. It said it again each time many files changed.
- The installer shows the logo with its name on every page.

## 0.2.0 Beta 4

- The lines of a workflow show where work goes, and stay clear of the branches and of each other.
- New icons for branches and for the AI review.

## 0.2.0 Beta 3

GitHub, GitHub Copilot and language features are built in.

- Language features for JavaScript, TypeScript, Python, HTML, CSS and JSON: suggestions, go to definition, find references, rename, quick fixes, problems, an outline and formatting. HTML, CSS and JSON work with nothing to install.
- Local history: every save keeps a version of the file, which you can compare and restore, also after the file was deleted.
- GitHub: sign in to see pull requests, issues and Actions runs, open pull requests, and clone repositories. You sign in in your browser.
- A new branch is made on GitHub too. A branch you add to the workflow is made there when you press Enter or save.
- **Workflow: Start Branch** works when the branches it leads to do not exist yet: it starts where those would.
- Extensions have their own tab in the activity bar, and show their logos.
- AI review of your changes or a branch, with comments under the lines and a Fix button that hands them to the agent.
- GitHub Copilot is built in: sign in with your account in the AI settings, for completions while you type and for chat, agent work and reviews in the AI panel.
- Usage in the AI panel: what is left of your Copilot plan, and the tokens used by day and by model.
- A calmer chat: answers say which model wrote them, tool calls take one line each and reads in a row share one, the model is picked in the message box, and a ring shows how full the model's context is and how much of it skills take.
- Skills have a tab of their own in the activity bar. It shows what each one costs and sorts them by pack, and its store finds more on skills.sh: read a skill and its safety checks, then install it.
- Removing a recent folder also takes its column off the TODO board. Its TODOs come back when you open the folder again.
- Dev containers: a folder with a `devcontainer.json` can be reopened in its container. Terminals, tasks, language tools, formatters, the agent's commands and Python debugging then run in there. You need Docker and the Dev Containers CLI for it.
- A push stops when one of its steps switched the branch, so nothing else is published by mistake.
- The agent asks before it changes a file that can make your tools run something, such as `package.json`.

## 0.2.0 Beta 2

Makes the AI agent safer. Please use this instead of Beta 1.

- The agent can no longer change scripts that git runs on its own, such as those in a `.husky` folder.
- The agent does not change files that git ignores, such as `.env`, because that could not be undone.
- A long command starts at its first line, and can only be allowed once you have scrolled to its end.
- Answers of the AI cannot make Meicode open files on your computer or network.
- A folder can no longer pass itself off as a repository you already trust.
- Checkpoints work with worktrees, linked folders and git filters.

## 0.2.0 Beta 1

A first look at the next version. Some things may still change or break.

- Meicode is open source now, under the MIT license.
- A logo: a plum blossom that holds an asterisk. It is on the program, its installer, the title bar and the empty editor.
- Menus for File, Edit, View, Run, Terminal and Help, and buttons in the title bar that show or hide the side bars and the panel.
- A Settings page: preferences, layout density, keyboard shortcuts, snippets, AI keys, permissions and extensions.
- Extensions from Open VSX: themes, file icons, snippets and languages.
- A debugger for JavaScript, TypeScript and Python.
- New text files, Save as, and Autosave.
- Replace in Files.
- Split terminals, a window just for terminals, and tasks from `package.json` and `.vscode/tasks.json`.
- A new look, made with MeiUI. The parts of the window glide when they open, unless Windows is set to show fewer animations.
- A photo viewer and a video player for image and video files, and a look at them when you rest on one in the file tree.
- A **Preview** button for Markdown, JSON, CSV, TSV and SVG files, also with a right-click in the file tree, a board for TODOs, and the commit history.
- In the AI panel: `@` for files, saved prompts, ask again, edit a message, a list of checkpoints.
- Meicode looks for a new version when it opens, and the bell says if there is one. Turn it off in **Settings > Updates**.
- A path above the editor, a menu of recent folders, a list of past notices, and a tour (**Help: Take the Tour**).

## 0.1.0

- Explorer, editor tabs and groups, search, terminals, and Source Control with diffs and blame.
- Notes and TODO for each repository.
- Branch workflows with steps that run on commit, push and merge.
- The AI agent, with checkpoints, and inline completions.
