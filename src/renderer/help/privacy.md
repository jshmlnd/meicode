# Privacy Policy

Meicode has no telemetry and no advertising. It works without an account. Its makers receive nothing from it, unless you sign in to GitHub.

## What stays on this computer

Your settings, recent folders, notes, TODOs, breakpoints, allowed commands, extensions, debuggers, AI keys, GitHub sign-in, how many AI tokens you used and the versions of Local History are kept in Meicode's folder in your Windows profile. AI keys and the GitHub sign-in are encrypted with Windows' own protection. Checkpoints of the agent's work are kept in the repository's hidden `.git` folder. In a folder without git they are only in memory.

AI chats are not saved. They are gone when the window closes.

## What leaves it, and when

- **The AI agent:** what you write, the files it reads, the changes it makes and the output of its commands go to the AI provider you chose, with your key. That provider's own privacy policy applies. With Ollama they go to the address in your settings, by default this computer.
- **Inline completions**, if you turn them on: the text around the cursor goes to the provider of the model you chose, while you type. Notes and `.env` files are never sent.
- **GitHub Copilot**, if you sign in to it: Meicode comes with GitHub's own program for it, which is not started before. What you chat goes to GitHub with your Copilot account. If Copilot completes while you type, GitHub gets text from your open files, but never notes and `.env` files. If another editor on this computer is signed in to Copilot, its sign-in is used. The program keeps the sign-in in your Windows profile, not in Meicode's folder. Meicode turns its telemetry off as far as it allows. GitHub's privacy statement applies.
- **AI review**, when you start one: the changed lines and some around them go to the provider of the model you chose.
- **Updates:** Meicode asks GitHub for the newest release when it opens, and when you choose **Check for Updates**. GitHub sees your IP address and Meicode's version. To stop the check at start, turn off **Check at start** in **Settings > Updates**.
- **Extensions:** what you search for goes to open-vsx.org, which also sees your IP address and what you install. Nothing is sent until you search.
- **Debuggers:** installing one downloads it from GitHub (JavaScript and TypeScript) or PyPI (Python), after you agree.
- **Signing in to GitHub** goes through Meicode's project on Supabase. It keeps your GitHub name, picture, email address and when you signed in, and Meicode's makers can see that. GitHub's key to your repositories passes through it to your computer. Signing out does not remove what it keeps. To have it removed, [open an issue](https://github.com/jshmlnd/meicode/issues/new).
- **GitHub**, once you are signed in: Meicode asks GitHub for the pull requests, issues and Actions runs of the open repository, and sends the pull requests you create.
- **Git:** pull, push and clone talk to your repository's server.
- **Dev containers**, when you start one: Docker and the Dev Containers CLI download what the folder's `devcontainer.json` asks for.
- **Terminals, tasks, workflow steps and debugging** run programs, which may use the network themselves.

Links open in your browser.
